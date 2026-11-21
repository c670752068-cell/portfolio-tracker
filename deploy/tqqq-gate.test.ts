import { describe, expect, it } from 'vitest';
import {
  TQQQ_GATE_CONFIG, evaluateTqqqGate, tqqqGateEvents, tqqqGateNote, tqqqHoldings,
} from './tqqq-gate.mjs';

// 虚构行情：日期按自然日递增即可，闸门只看先后顺序
const dateOf = (index: number) => new Date(Date.UTC(2020, 0, 1) + index * 86_400_000).toISOString().slice(0, 10);
const toSeries = (closes: number[]) => closes.map((close, index) => ({ date: dateOf(index), close }));

/** 300 天从 100 慢涨到 130（牛市，200 日线向上），然后用 drop 里的价格接着走。 */
function bullThenDrop(drop: number[]) {
  const rise = Array.from({ length: 300 }, (_, index) => 100 + (30 * index) / 299);
  return [...rise, ...drop];
}
function vixWith(length: number, tail: number[]) {
  return [...Array.from({ length: length - tail.length }, () => 15), ...tail];
}

describe('TQQQ 开仓闸门：三个条件', () => {
  it('数据不够一年加 200 日线时，按未知处理', () => {
    const gate = evaluateTqqqGate({ spy: toSeries([100, 101, 102]), vix: toSeries([20, 21, 22]) });
    expect(gate.state).toBe('unknown');
    expect(tqqqGateNote(gate)).toContain('按关闭处理');
  });

  it('VIX 收盘 ≥ 36、SPY 回撤 ≥ 10%、200 日线没下行 → 打开，放开第 1 批', () => {
    const spy = bullThenDrop([125, 122, 118, 116]);
    const gate = evaluateTqqqGate({ spy: toSeries(spy), vix: toSeries(vixWith(spy.length, [37])) });
    expect(gate.state).toBe('open');
    expect(gate.conditions.map((item: { met: boolean }) => item.met)).toEqual([true, true, true]);
    expect(gate.batchesUnlocked).toBe(1);
    expect(gate.allowedWeightPct).toBeCloseTo(TQQQ_GATE_CONFIG.maxWeightPct / 3);
    expect(gate.spy.drawdownPct).toBeCloseTo((116 / 130 - 1) * 100);
  });

  it('VIX 收盘 35.89 差一点也不开（盘中冲高不算）', () => {
    const spy = bullThenDrop([125, 122, 118, 116]);
    const gate = evaluateTqqqGate({ spy: toSeries(spy), vix: toSeries(vixWith(spy.length, [35.89])) });
    expect(gate.state).toBe('closed');
    expect(gate.conditions[0].met).toBe(false);
    expect(tqqqGateNote(gate)).toBe('TQQQ 闸门：关（VIX 收盘未到）· 不开仓');
  });

  it('只看 QQQ 那种情况：SPY 只回撤 3%，VIX 再高也不开', () => {
    const spy = bullThenDrop([128, 127, 126]);
    const gate = evaluateTqqqGate({ spy: toSeries(spy), vix: toSeries(vixWith(spy.length, [40])) });
    expect(gate.state).toBe('closed');
    expect(gate.conditions[1].met).toBe(false);
  });

  it('慢熊（200 日线向下）不开：2001 / 2008 那种', () => {
    const fall = Array.from({ length: 320 }, (_, index) => 130 - (40 * index) / 319);
    const gate = evaluateTqqqGate({ spy: toSeries(fall), vix: toSeries(vixWith(fall.length, [45])) });
    expect(gate.conditions[0].met).toBe(true);
    expect(gate.conditions[1].met).toBe(true);
    expect(gate.conditions[2].met).toBe(false);
    expect(gate.state).toBe('closed');
  });

  it('盘中已经满足只给预览，闸门仍然关着', () => {
    const spy = bullThenDrop([125, 122, 118, 116]);
    const gate = evaluateTqqqGate({
      spy: toSeries(spy), vix: toSeries(vixWith(spy.length, [30])), live: { vix: 38, spy: 115 },
    });
    expect(gate.state).toBe('closed');
    expect(gate.preview.wouldOpen).toBe(true);
  });
});

describe('分三批', () => {
  // 第一次打开后，闸门持续开着 n 天（VIX 一直 40，SPY 一直在 -12% 附近）
  function openFor(days: number) {
    const spy = bullThenDrop(Array.from({ length: days }, () => 114));
    return evaluateTqqqGate({ spy: toSeries(spy), vix: toSeries(vixWith(spy.length, Array(days).fill(40))) });
  }

  it('满 10 个交易日放开第 2 批，满 20 个放开第 3 批，最多 3 批', () => {
    expect(openFor(1).batchesUnlocked).toBe(1);
    expect(openFor(10).batchesUnlocked).toBe(1);
    expect(openFor(10).nextBatchInSessions).toBe(1);
    expect(openFor(11).batchesUnlocked).toBe(2);
    expect(openFor(21).batchesUnlocked).toBe(3);
    expect(openFor(40).batchesUnlocked).toBe(3);
    expect(openFor(40).allowedWeightPct).toBeCloseTo(TQQQ_GATE_CONFIG.maxWeightPct);
  });

  it('中间关过几天又打开，仍算同一轮；关着的时候不能加仓（上限 0）', () => {
    const drop = Array.from({ length: 15 }, () => 114);
    const spy = bullThenDrop(drop);
    const vix = vixWith(spy.length, [40, 40, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 40]);
    const gate = evaluateTqqqGate({ spy: toSeries(spy), vix: toSeries(vix) });
    expect(gate.state).toBe('open');
    expect(gate.batchesUnlocked).toBe(2);
    const closedDay = evaluateTqqqGate({ spy: toSeries(spy.slice(0, -1)), vix: toSeries(vix.slice(0, -1)) });
    expect(closedDay.state).toBe('closed');
    expect(closedDay.allowedWeightPct).toBe(0);
  });

  it('关闸超过 60 个交易日再打开，算新的一轮，从第 1 批开始', () => {
    const drop = Array.from({ length: 80 }, () => 114);
    const spy = bullThenDrop(drop);
    const vix = vixWith(spy.length, [40, ...Array(78).fill(30), 40]);
    expect(evaluateTqqqGate({ spy: toSeries(spy), vix: toSeries(vix) }).batchesUnlocked).toBe(1);
  });
});

describe('持仓与推送事件', () => {
  const spy = bullThenDrop([125, 122, 118, 116]);
  const closed = evaluateTqqqGate({ spy: toSeries(spy), vix: toSeries(vixWith(spy.length, [30])) });
  const open = evaluateTqqqGate({ spy: toSeries(spy), vix: toSeries(vixWith(spy.length, [37])) });

  it('只数 TQQQ：正股股数和市值、期权张数，算正股占总资产', () => {
    const holdings = tqqqHoldings([
      { symbol: 'TQQQ', asset_type: 'etf', qty: 100, market_value: 5000 },
      { symbol: 'US.TQQQ', asset_type: 'etf', qty: 50, market_value: 2500 },
      { symbol: 'TQQQ', asset_type: 'option', qty: 2, market_value: 300 },
      { symbol: 'QQQ', asset_type: 'etf', qty: 10, market_value: 6000 },
    ], 100_000);
    expect(holdings).toEqual({ shares: 150, sharesValue: 7500, optionContracts: 2, nav: 100_000, weightPct: 7.5 });
  });

  it('第一次运行只记状态不推送', () => {
    const result = tqqqGateEvents({ gate: closed, holdings: tqqqHoldings([], 100_000), state: {}, day: 'd1' });
    expect(result.events).toEqual([]);
    expect(result.state.lastState).toBe('closed');
  });

  it('关 → 开推一条重要提醒，写明这一批的上限金额', () => {
    const { events, state } = tqqqGateEvents({
      gate: open, holdings: tqqqHoldings([], 90_000), state: { lastState: 'closed', shares: 0, optionContracts: 0 }, day: 'd2',
    });
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe('open');
    expect(events[0].level).toBe('important');
    expect(events[0].text).toContain('6.7%');
    expect(events[0].text).toContain('$6,000');
    expect(state.lastState).toBe('open');
  });

  it('开 → 关推一条', () => {
    const { events } = tqqqGateEvents({ gate: closed, state: { lastState: 'open', lastUnlocked: 1 }, day: 'd3' });
    expect(events.map((item: { kind: string }) => item.kind)).toEqual(['close']);
  });

  it('盘中满足但没收盘：同一天只提醒一次「等收盘」', () => {
    const preview = evaluateTqqqGate({
      spy: toSeries(spy), vix: toSeries(vixWith(spy.length, [30])), live: { vix: 38, spy: 115 },
    });
    const first = tqqqGateEvents({ gate: preview, state: { lastState: 'closed' }, session: 'regular', day: 'd4' });
    expect(first.events.map((item: { kind: string }) => item.kind)).toEqual(['near']);
    expect(first.events[0].text).toContain('现在不要买');
    const again = tqqqGateEvents({ gate: preview, state: first.state, session: 'regular', day: 'd4' });
    expect(again.events).toEqual([]);
  });

  it('闸门关着却加仓 TQQQ（正股或期权）→ 警告', () => {
    const { events } = tqqqGateEvents({
      gate: closed,
      holdings: tqqqHoldings([{ symbol: 'TQQQ', asset_type: 'option', qty: 3, market_value: 900 }], 100_000),
      state: { lastState: 'closed', shares: 0, optionContracts: 1 },
      day: 'd5',
    });
    expect(events.map((item: { kind: string }) => item.kind)).toEqual(['violation']);
    expect(events[0].text).toContain('期权 1 → 3 张');
  });

  it('闸门开着时按批次上限算，超了只在刚超出时提醒一次', () => {
    const holdings = tqqqHoldings([{ symbol: 'TQQQ', asset_type: 'etf', qty: 200, market_value: 10_000 }], 100_000);
    const first = tqqqGateEvents({
      gate: open, holdings, state: { lastState: 'open', lastUnlocked: 1, shares: 200, optionContracts: 0 }, day: 'd6',
    });
    expect(first.events.map((item: { kind: string }) => item.kind)).toEqual(['over_cap']);
    expect(first.events[0].text).toContain('10.0%');
    const again = tqqqGateEvents({ gate: open, holdings, state: first.state, day: 'd7' });
    expect(again.events).toEqual([]);
  });
});
