import { describe, expect, it } from 'vitest';
import {
  TQQQ_GATE_CONFIG, TQQQ_TIERS, evaluateTqqqGate, rawTierFor, tqqqGateEvents, tqqqGateNote, tqqqHoldings,
} from './tqqq-gate.mjs';

// 虚构行情：日期按自然日递增即可，规则只看先后顺序
const dateOf = (index: number) => new Date(Date.UTC(2020, 0, 1) + index * 86_400_000).toISOString().slice(0, 10);
const toSeries = (closes: number[]) => closes.map((close, index) => ({ date: dateOf(index), close }));

/** 300 天从 100 慢涨到 130（牛市，200 日线向上），然后用 drop 里的价格接着走。高点 = 130。 */
function bullThenDrop(drop: number[]) {
  const rise = Array.from({ length: 300 }, (_, index) => 100 + (30 * index) / 299);
  return [...rise, ...drop];
}
function vixWith(length: number, tail: number[]) {
  return [...Array.from({ length: length - tail.length }, () => 15), ...tail];
}
/** SPY 回撤 pct%（相对 130）的价格 */
const at = (pct: number) => 130 * (1 + pct / 100);
function gateFor(spyTail: number[], vixTail: number[], live: { vix: number; spy: number } | null = null) {
  const spy = bullThenDrop(spyTail);
  return evaluateTqqqGate({ spy: toSeries(spy), vix: toSeries(vixWith(spy.length, vixTail)), live });
}

describe('分档：只看 SPY 回撤和 VIX 收盘', () => {
  it('五档的门槛和上限：15% / 20% / 30%，硬顶 30%', () => {
    expect(TQQQ_TIERS.map((t: { tqqqCapPct: number }) => t.tqqqCapPct)).toEqual([0, 0, 15, 20, 30]);
    expect(TQQQ_GATE_CONFIG.maxWeightPct).toBe(30);
    expect(rawTierFor(-3, 50)).toBe(0);
    expect(rawTierFor(-7, 50)).toBe(1);
    expect(rawTierFor(-11.5, 29.9)).toBe(1); // 跌够了但 VIX 不到 30
    expect(rawTierFor(-11.5, 35.89)).toBe(2); // 2026-11-20 的读数
    expect(rawTierFor(-18.9, 52.33)).toBe(3); // 2025-04-08：VIX 很高但 SPY 没到 -20%
    expect(rawTierFor(-25.4, 36.45)).toBe(3); // 2022 慢熊：VIX 不够 45
    expect(rawTierFor(-33.9, 82.69)).toBe(4); // 2020-03
  });

  it('数据不够一年加 200 日线时，按未知处理', () => {
    const gate = evaluateTqqqGate({ spy: toSeries([100, 101, 102]), vix: toSeries([20, 21, 22]) });
    expect(gate.state).toBe('unknown');
    expect(tqqqGateNote(gate)).toContain('按不开处理');
  });

  it('2026-11-20 那种读数（SPY -11.5%、VIX 收盘 35.89）→ 第 2 档，TQQQ 上限 15%，不再被 0.11 卡死', () => {
    const gate = gateFor([at(-6), at(-9), at(-11.5)], [25, 30, 35.89]);
    expect(gate.state).toBe('open');
    expect(gate.tier).toBe(2);
    expect(gate.tierName).toBe('恐慌');
    expect(gate.allowedWeightPct).toBe(15);
    expect(gate.batchesUnlocked).toBe(1);
    expect(gate.targetTier).toBe(3);
    // 离第 3 档：SPY 要 ≤ -15%、VIX 要 ≥ 36，都还没到
    expect(gate.conditions.map((c: { met: boolean }) => c.met)).toEqual([false, false, true]);
    expect(tqqqGateNote(gate)).toBe('TQQQ 分档：第 2 档（恐慌） · TQQQ 上限 15%');
  });

  it('SPY 只跌 7%（QQQ 跌得多那种），VIX 再高也只到第 1 档：QQQM 只做定投，不开 TQQQ', () => {
    const gate = gateFor([at(-4), at(-7)], [35, 45]);
    expect(gate.state).toBe('closed');
    expect(gate.tier).toBe(1);
    expect(gate.qqqm).toBe('只做定投');
    expect(gate.allowedWeightPct).toBe(0);
    expect(gate.targetTier).toBe(2);
    expect(tqqqGateNote(gate)).toBe('TQQQ 分档：第 1 档（回调） · QQQM 只做定投，不开 TQQQ');
  });

  it('卖出档：第 0 档，QQQM 只做定投', () => {
    const gate = gateFor([at(-2)], [18]);
    expect(gate.tier).toBe(0);
    expect(gate.qqqm).toBe('只做定投');
    expect(gate.state).toBe('closed');
  });

  it('200 日线在走下坡：降一档（第 3 档的读数只给第 2 档）', () => {
    const fall = Array.from({ length: 320 }, (_, index) => 130 - (40 * index) / 319); // 跌约 -31%
    const gate = evaluateTqqqGate({ spy: toSeries(fall), vix: toSeries(vixWith(fall.length, [40])) });
    expect(gate.rawTier).toBe(3);
    expect(gate.marketTier).toBe(2);
    expect(gate.conditions[2].met).toBe(false);
  });

  it('盘中已到更高档只给预览，档位按收盘不变', () => {
    const gate = gateFor([at(-6), at(-9)], [25, 28], { vix: 38, spy: at(-12) });
    expect(gate.tier).toBe(1);
    expect(gate.preview.tier).toBe(2);
    expect(gate.preview.wouldOpen).toBe(true);
  });
});

describe('一档一批：两次升档至少隔 5 个交易日', () => {
  it('一天之内直接跌到第 4 档，也只放开第 2 档；之后每 5 个交易日升一档', () => {
    const crash = (days: number) => gateFor(Array(days).fill(at(-25)), Array(days).fill(60));
    expect(crash(1).tier).toBe(2);
    expect(crash(1).marketTier).toBe(4);
    expect(crash(1).nextBatchInSessions).toBe(5);
    expect(crash(5).tier).toBe(2);
    expect(crash(5).nextBatchInSessions).toBe(1);
    expect(crash(6).tier).toBe(3);
    expect(crash(6).allowedWeightPct).toBe(20);
    expect(crash(11).tier).toBe(4);
    expect(crash(11).allowedWeightPct).toBe(30);
    expect(crash(11).nextBatchInSessions).toBeNull();
  });

  it('反弹回第 1 档：TQQQ 上限变 0（已持有的不强制卖，只是不能加）', () => {
    const gate = gateFor([at(-12), at(-12), at(-8)], [35, 35, 25]);
    expect(gate.tier).toBe(1);
    expect(gate.state).toBe('closed');
    expect(gate.allowedWeightPct).toBe(0);
  });

  it('不在 TQQQ 档位超过 60 个交易日，再进来算新的一轮，从第 2 档重新升', () => {
    const tail = [at(-25), ...Array(70).fill(at(-3)), at(-25)];
    const gate = gateFor(tail, [60, ...Array(70).fill(15), 60]);
    expect(gate.tier).toBe(2);
    expect(gate.marketTier).toBe(4);
  });
});

describe('持仓与推送事件', () => {
  const tier1 = gateFor([at(-4), at(-7)], [25, 28]);
  const tier2 = gateFor([at(-6), at(-11.5)], [25, 35.89]);
  const tier3 = gateFor([...Array(6).fill(at(-16))], Array(6).fill(40));

  it('只数 TQQQ：正股股数和市值、期权张数，算正股占总资产', () => {
    const holdings = tqqqHoldings([
      { symbol: 'TQQQ', asset_type: 'etf', qty: 100, market_value: 5000 },
      { symbol: 'US.TQQQ', asset_type: 'etf', qty: 50, market_value: 2500 },
      { symbol: 'TQQQ', asset_type: 'option', qty: 2, market_value: 300 },
      { symbol: 'QQQ', asset_type: 'etf', qty: 10, market_value: 6000 },
    ], 100_000);
    expect(holdings).toEqual({ shares: 150, sharesValue: 7500, optionContracts: 2, nav: 100_000, weightPct: 7.5 });
  });

  it('第一次运行（含从旧闸门升级过来）只记状态不推送', () => {
    const result = tqqqGateEvents({ gate: tier2, holdings: tqqqHoldings([], 100_000), state: { lastState: 'closed' }, day: 'd1' });
    expect(result.events).toEqual([]);
    expect(result.state.lastTier).toBe(2);
  });

  it('1 → 2 档推「进入第 2 档」，写明上限金额', () => {
    const { events, state } = tqqqGateEvents({
      gate: tier2, holdings: tqqqHoldings([], 100_000), state: { lastTier: 1, shares: 0, optionContracts: 0 }, day: 'd2',
    });
    expect(events.map((e: { kind: string }) => e.kind)).toEqual(['open']);
    expect(events[0].text).toContain('进入第 2 档');
    expect(events[0].text).toContain('15%');
    expect(events[0].text).toContain('$15,000');
    expect(state.lastTier).toBe(2);
  });

  it('2 → 3 档推「升档」，3 → 2 推「降档」，2 → 1 推「停止加 TQQQ」', () => {
    expect(tqqqGateEvents({ gate: tier3, state: { lastTier: 2 }, day: 'd3' }).events[0].kind).toBe('batch');
    const down = tqqqGateEvents({ gate: tier2, state: { lastTier: 3 }, day: 'd4' }).events[0];
    expect(down.kind).toBe('tier_down');
    expect(down.text).toContain('15%');
    const close = tqqqGateEvents({ gate: tier1, state: { lastTier: 2 }, day: 'd5' }).events[0];
    expect(close.kind).toBe('close');
    expect(close.text).toContain('停止加 TQQQ');
  });

  it('盘中到更高档但没收盘：同一天只提醒一次「等收盘」', () => {
    const preview = gateFor([at(-6), at(-9)], [25, 28], { vix: 38, spy: at(-12) });
    const first = tqqqGateEvents({ gate: preview, state: { lastTier: 1 }, session: 'regular', day: 'd6' });
    expect(first.events.map((e: { kind: string }) => e.kind)).toEqual(['near']);
    expect(first.events[0].text).toContain('现在不要买');
    expect(tqqqGateEvents({ gate: preview, state: first.state, session: 'regular', day: 'd6' }).events).toEqual([]);
  });

  it('第 1 档却加仓 TQQQ（正股或期权）→ 警告', () => {
    const { events } = tqqqGateEvents({
      gate: tier1,
      holdings: tqqqHoldings([{ symbol: 'TQQQ', asset_type: 'option', qty: 3, market_value: 900 }], 100_000),
      state: { lastTier: 1, shares: 0, optionContracts: 1 },
      day: 'd7',
    });
    expect(events.map((e: { kind: string }) => e.kind)).toEqual(['violation']);
    expect(events[0].text).toContain('期权 1 → 3 张');
  });

  it('第 2 档超过 15% 只在刚超出时提醒一次', () => {
    const holdings = tqqqHoldings([{ symbol: 'TQQQ', asset_type: 'etf', qty: 200, market_value: 16_000 }], 100_000);
    const first = tqqqGateEvents({ gate: tier2, holdings, state: { lastTier: 2, shares: 200, optionContracts: 0 }, day: 'd8' });
    expect(first.events.map((e: { kind: string }) => e.kind)).toEqual(['over_cap']);
    expect(first.events[0].text).toContain('超过第 2 档上限 15%');
    expect(tqqqGateEvents({ gate: tier2, holdings, state: first.state, day: 'd9' }).events).toEqual([]);
  });
});
