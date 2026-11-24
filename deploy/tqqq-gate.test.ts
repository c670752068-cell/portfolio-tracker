import { describe, expect, it } from 'vitest';
import {
  TQQQ_GATE_CONFIG, TQQQ_STEPS, TQQQ_TIERS, evaluateTqqqGate, rawTierFor, tqqqGateEvents, tqqqGateNote, tqqqHoldings, tqqqStepFor,
} from './tqqq-gate.mjs';
import { FALLBACK_TQQQ_STEPS } from '../src/tqqqGate';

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

  it('2026-11-20 那种读数（SPY -11.5%、VIX 收盘 35.89）→ 第 2 档；台阶还在 −10%，TQQQ 这一步还不开', () => {
    const gate = gateFor([at(-6), at(-9), at(-11.5)], [25, 30, 35.89]);
    expect(gate.state).toBe('open');
    expect(gate.tier).toBe(2);
    expect(gate.tierName).toBe('恐慌');
    expect(gate.tierCapPct).toBe(15);
    expect(gate.allowedWeightPct).toBe(0);
    expect(gate.step).toMatchObject({ at: 10, total: 10, qqqm: 10, tqqq: 0, options: 0, table: 'bull' });
    expect(gate.batchesUnlocked).toBe(1);
    expect(gate.targetTier).toBe(3);
    // 离第 3 档：SPY 要 ≤ -15%、VIX 要 ≥ 36，都还没到
    expect(gate.conditions.map((c: { met: boolean }) => c.met)).toEqual([false, false, true]);
    expect(tqqqGateNote(gate)).toBe('TQQQ 分档：第 2 档（恐慌） · TQQQ 这一步还不开（SPY 跌到 −12.5% 才开 7.5%）');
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

  it('第 2 档跌到 −13%：台阶 −12.5%，TQQQ 7.5%', () => {
    const gate = gateFor([at(-6), at(-13)], [25, 33]);
    expect(gate.tier).toBe(2);
    expect(gate.allowedWeightPct).toBe(7.5);
    expect(tqqqGateNote(gate)).toBe('TQQQ 分档：第 2 档（恐慌） · TQQQ 上限 7.5%');
  });

  it('200 日线在走下坡：降一档（第 3 档的读数只给第 2 档）', () => {
    const fall = Array.from({ length: 320 }, (_, index) => 130 - (40 * index) / 319); // 跌约 -31%
    const gate = evaluateTqqqGate({ spy: toSeries(fall), vix: toSeries(vixWith(fall.length, [40])) });
    expect(gate.rawTier).toBe(3);
    expect(gate.marketTier).toBe(2);
    expect(gate.conditions[2].met).toBe(false);
    // 走下坡改用熊市表：第 2 档 −15% 以后也只给 QQQM 15%，TQQQ 不开
    expect(gate.step).toMatchObject({ table: 'bear', tier: 2, at: 15, total: 15, qqqm: 15, tqqq: 0 });
    expect(gate.allowedWeightPct).toBe(0);
  });

  it('盘中已到更高档只给预览，档位按收盘不变', () => {
    const gate = gateFor([at(-6), at(-9)], [25, 28], { vix: 38, spy: at(-12) });
    expect(gate.tier).toBe(1);
    expect(gate.preview.tier).toBe(2);
    expect(gate.preview.wouldOpen).toBe(true);
  });
});

describe('档内台阶（muse 报告方案 C）', () => {
  it('每一行 QQQM + TQQQ + 期权 = 合计；同一档里越跌越多；TQQQ 不超过这一档上限', () => {
    for (const table of ['bull', 'bear'] as const) {
      const rows = TQQQ_STEPS[table] as Array<{ tier: number; at: number; total: number; qqqm: number; tqqq: number; options: number }>;
      for (const row of rows) {
        expect(row.qqqm + row.tqqq + row.options).toBeCloseTo(row.total, 9);
        expect(row.tqqq).toBeLessThanOrEqual(TQQQ_TIERS[row.tier].tqqqCapPct);
      }
      for (let i = 1; i < rows.length; i += 1) {
        if (rows[i].tier === rows[i - 1].tier) expect(rows[i].total).toBeGreaterThanOrEqual(rows[i - 1].total);
      }
    }
    expect(TQQQ_GATE_CONFIG.steps).toBe(TQQQ_STEPS);
    // 网页侧的备用表和服务器一样
    expect(JSON.parse(JSON.stringify(TQQQ_STEPS))).toEqual(FALLBACK_TQQQ_STEPS);
  });

  it('回调档 −5% 观望、−7.5% 5%、−10% 10%（全 QQQM）；熊市表回调档全是 0', () => {
    expect([-6, -7.5, -9.9, -10, -13].map((d) => tqqqStepFor(1, d)?.total)).toEqual([0, 5, 5, 10, 10]);
    expect(tqqqStepFor(1, -7.3)?.first).toBe('观望');
    expect(tqqqStepFor(1, -9, 'bear')?.total).toBe(0);
  });

  it('深档：第 3 档 −17.5% 35%、−20% 40%；第 4 档 −22.5% 45%（TQQQ 25%）、−25% 才 50%（TQQQ 30%）', () => {
    expect(tqqqStepFor(3, -18)).toMatchObject({ total: 35, tqqq: 17.5, options: 3.75 });
    expect(tqqqStepFor(3, -21)).toMatchObject({ total: 40, tqqq: 20, options: 5 });
    expect(tqqqStepFor(4, -23)).toMatchObject({ total: 45, tqqq: 25 });
    expect(tqqqStepFor(4, -30)).toMatchObject({ total: 50, tqqq: 30, next: null });
    expect(tqqqStepFor(4, -30, 'bear')).toMatchObject({ total: 25, tqqq: 12.5, options: 2.5 });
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
  const tier2deep = gateFor([at(-6), at(-13)], [25, 33]);
  const tier3 = gateFor([...Array(6).fill(at(-16))], Array(6).fill(40));

  it('只数 TQQQ：正股股数和市值、期权张数，算正股占总资产', () => {
    const holdings = tqqqHoldings([
      { symbol: 'TQQQ', asset_type: 'etf', qty: 100, market_value: 5000 },
      { symbol: 'US.TQQQ', asset_type: 'etf', qty: 50, market_value: 2500 },
      { symbol: 'TQQQ', asset_type: 'option', qty: 2, market_value: 300 },
      { symbol: 'QQQ', asset_type: 'etf', qty: 10, market_value: 6000 },
    ], 100_000);
    expect(holdings).toMatchObject({ shares: 150, sharesValue: 7500, optionContracts: 2, nav: 100_000, weightPct: 7.5 });
  });

  it('本金口径：TQQQ 亏了 30%，占比按成本 ÷（总资产 + 浮亏）算，不会因为跌了显得变少', () => {
    // 2026-11-23 的真实读数：TQQQ 成本 $24,421、市值 $16,881；全部持仓浮亏 $18,112；总资产 $167,635
    const holdings = tqqqHoldings([
      { symbol: 'TQQQ', asset_type: 'etf', qty: 365, cost_basis: 24_420.94, market_value: 16_881.25 },
      { symbol: 'QQQM', asset_type: 'stock', qty: 90, cost_basis: 25_260.45, market_value: 23_658.31 },
      { symbol: 'NVDA', asset_type: 'stock', qty: 110, cost_basis: 21_177.73, market_value: 12_207.73 },
    ], 167_635);
    expect(holdings.marketNav).toBe(167_635);
    expect(holdings.nav).toBeCloseTo(167_635 + (24_420.94 - 16_881.25) + (25_260.45 - 23_658.31) + (21_177.73 - 12_207.73), 4);
    expect(holdings.committedValue).toBeCloseTo(24_420.94, 4);
    expect(holdings.weightPct).toBeCloseTo((24_420.94 / holdings.nav!) * 100, 6);
    expect(holdings.weightPct).toBeGreaterThan((16_881.25 / 167_635) * 100);
  });

  it('第一次运行（含从旧闸门升级过来）只记状态不推送', () => {
    const result = tqqqGateEvents({ gate: tier2, holdings: tqqqHoldings([], 100_000), state: { lastState: 'closed' }, day: 'd1' });
    expect(result.events).toEqual([]);
    expect(result.state.lastTier).toBe(2);
  });

  it('1 → 2 档推「进入第 2 档」，写这一步的额度和下一步', () => {
    const { events, state } = tqqqGateEvents({
      gate: tier2deep, holdings: tqqqHoldings([], 100_000), state: { lastTier: 1, shares: 0, optionContracts: 0 }, day: 'd2',
    });
    expect(events.map((e: { kind: string }) => e.kind)).toEqual(['open']);
    expect(events[0].text).toBe('🟢 [收盘确认] 进入第 2 档（恐慌）· 这一步（SPY −12.5%）QQQM+TQQQ+期权 ≤ 20% · TQQQ ≤ 7.5%，约 $7,500 · 跌到 −15% 再到 30%');
    expect(state.lastTier).toBe(2);
    expect(state.lastStepAt).toBe(12.5);
  });

  it('刚进第 2 档但还在 −10% 这一步：写「TQQQ 还不开」', () => {
    const { events } = tqqqGateEvents({ gate: tier2, state: { lastTier: 1 }, day: 'd2' });
    expect(events[0].text).toContain('TQQQ 还不开 · 跌到 −12.5% 再到 20%');
  });

  it('同一档里跌到下一个台阶：推一条「跌到 −12.5% 这一步」；第一次运行只记状态', () => {
    const { events } = tqqqGateEvents({ gate: tier2deep, state: { lastTier: 2, lastStepAt: 10, lastStepTotal: 10 }, day: 'd2' });
    expect(events.map((e: { kind: string }) => e.kind)).toEqual(['step']);
    expect(events[0].text).toBe('📶 [收盘确认] 第 2 档（恐慌）跌到 −12.5% 这一步：QQQM 11.25% · TQQQ 7.5% · 期权 1.25%（合计 ≤ 20%）');
    expect(tqqqGateEvents({ gate: tier2deep, state: { lastTier: 2 }, day: 'd2' }).events).toEqual([]);
  });

  it('2 → 3 档推「升档」，3 → 2 推「降档」，2 → 1 推「停止加 TQQQ」', () => {
    expect(tqqqGateEvents({ gate: tier3, state: { lastTier: 2 }, day: 'd3' }).events[0].kind).toBe('batch');
    const down = tqqqGateEvents({ gate: tier2deep, state: { lastTier: 3 }, day: 'd4' }).events[0];
    expect(down.kind).toBe('tier_down');
    expect(down.text).toContain('7.5%');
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

  it('超过这一步的 TQQQ 上限只在刚超出时提醒一次', () => {
    const holdings = tqqqHoldings([{ symbol: 'TQQQ', asset_type: 'etf', qty: 200, market_value: 8_000 }], 100_000);
    const first = tqqqGateEvents({ gate: tier2deep, holdings, state: { lastTier: 2, lastStepAt: 12.5, shares: 200, optionContracts: 0 }, day: 'd8' });
    expect(first.events.map((e: { kind: string }) => e.kind)).toEqual(['over_cap']);
    expect(first.events[0].text).toContain('超过第 2 档这一步上限 7.5%');
    expect(tqqqGateEvents({ gate: tier2deep, holdings, state: first.state, day: 'd9' }).events).toEqual([]);
  });

  it('第 2 档但这一步 TQQQ 还不开，却加了正股 → 警告', () => {
    const holdings = tqqqHoldings([{ symbol: 'TQQQ', asset_type: 'etf', qty: 120, market_value: 5_000 }], 100_000);
    const { events } = tqqqGateEvents({ gate: tier2, holdings, state: { lastTier: 2, shares: 100, optionContracts: 0 }, day: 'd10' });
    expect(events.map((e: { kind: string }) => e.kind)).toEqual(['violation']);
    expect(events[0].text).toContain('第 2 档这一步不开 TQQQ');
  });
});
