import { describe, expect, it } from 'vitest';
import { applyChannelEntryGate, isFundSymbol, isLeveragedFund, qqqChannelNote, stockLadderStep, tqqqChannelCap } from './channelEntryGate';
import type { DecisionAction } from './decisionAction';
import type { Holding, QuantChannelAlert } from './types';

// 全部是假数据

const buy: DecisionAction = { kind: 'buy', label: '可按计划买入', reason: '回撤到位', next: '按原计划', detail: '原裁决' };
const alert = (z: number | null, lower = 90, close = 100): QuantChannelAlert => ({
  available: z !== null, state: 'neutral', signal: 'neutral', label: '', as_of: z === null ? null : '2026-12-04',
  close, lower_band: lower, z_score: z ?? undefined, complete_close: true, decision_use: false, buy_veto: false, reason: '',
});

describe('个股建仓锁：收盘击穿通道下沿才允许买', () => {
  it('没击穿：原规则说能买也要等', () => {
    const out = applyChannelEntryGate(buy, { symbol: 'FAKE', held: false, fund: false, alert: alert(-1.2) });
    expect(out.kind).toBe('wait');
    expect(out.label).toBe('没击穿下沿 · 不建仓');
    expect(out.next).toContain('$90.00');
  });
  it('击穿了：首笔 5%', () => {
    const out = applyChannelEntryGate(buy, { symbol: 'FAKE', held: false, fund: false, alert: alert(-1.6) });
    expect(out.kind).toBe('buy');
    expect(out.label).toBe('已击穿下沿 · 可建仓 5%');
    expect(out.next).toContain('首笔只买正股 5%，不加杠杆；');
  });
  it('已经持有也一样：没击穿不加仓', () => {
    expect(applyChannelEntryGate(buy, { symbol: 'FAKE', held: true, fund: false, alert: alert(-1.0) }).label).toBe('没击穿下沿 · 不加仓');
  });
  it('没建仓时，跌得再深也先从正股 5% 开始', () => {
    const out = applyChannelEntryGate(buy, { symbol: 'FAKE', held: false, fund: false, alert: alert(-3, 100, 75), vix: 40 });
    expect(out.label).toBe('已击穿下沿 · 可建仓 5%');
    expect(out.next).toContain('比下沿低 25%');
  });
});

describe('个股加仓分档：比下沿低 0 / 10 / 20 / 30%，第 3 档起要 VIX ≥ 30', () => {
  const held = (close: number, vix: number | null) => applyChannelEntryGate(buy, { symbol: 'FAKE', held: true, fund: false, alert: alert(-2, 100, close), vix });
  it('分档', () => {
    expect(stockLadderStep(99, 100, 20)).toEqual({ tier: 1, belowPct: expect.closeTo(1), leverBlocked: false });
    expect(stockLadderStep(90, 100, 20).tier).toBe(2);
    expect(stockLadderStep(80, 100, 30).tier).toBe(3);
    expect(stockLadderStep(70, 100, 35).tier).toBe(4);
    // 价格够深但 VIX 不到 30：按第 2 档，不开杠杆
    expect(stockLadderStep(70, 100, 25)).toMatchObject({ tier: 2, leverBlocked: true });
    expect(stockLadderStep(70, 100, null)).toMatchObject({ tier: 2, leverBlocked: true });
  });
  it('每档写清能加什么', () => {
    expect(held(95, 20).label).toBe('已击穿下沿 · 第 1 档：正股 5%');
    expect(held(95, 20).next).toContain('$90.00');
    expect(held(88, 20).label).toBe('比下沿低 12% · 第 2 档：再加正股 5%');
    expect(held(78, 25).label).toBe('比下沿低 22% · 第 2 档：再加正股 5%');
    expect(held(78, 25).next).toContain('VIX 25.0 不到 30，杠杆不开');
    expect(held(78, 32).label).toBe('比下沿低 22% · 第 3 档：可加 2 倍杠杆 5%');
    expect(held(65, 40).label).toBe('比下沿低 35% · 第 4 档：可加期权，最多 2%');
  });
  it('读不到通道按不能买处理', () => {
    expect(applyChannelEntryGate(buy, { symbol: 'FAKE', held: false, fund: false, alert: alert(null) }).kind).toBe('wait');
    expect(applyChannelEntryGate(buy, { symbol: 'FAKE', held: false, fund: false }).kind).toBe('wait');
  });
  it('原规则不让买的，击穿了也不会变成买；基金不走这把锁', () => {
    const wait: DecisionAction = { ...buy, kind: 'wait', label: '等待机会' };
    expect(applyChannelEntryGate(wait, { symbol: 'FAKE', held: false, fund: false, alert: alert(-2) })).toBe(wait);
    expect(applyChannelEntryGate(buy, { symbol: 'QQQ', held: false, fund: true, alert: alert(-1) })).toBe(buy);
  });
});

describe('总仓位上限：到上限后个股不提示加仓', () => {
  const opts = (positionPct: number, capPct: number | null) => ({ symbol: 'FAKE', held: true, fund: false, alert: alert(-2, 100, 78), vix: 25, position: { positionPct, capPct } });
  it('超上限：档位到了也改成不加，并说明档位', () => {
    const out = applyChannelEntryGate(buy, opts(60, 30));
    expect(out.kind).toBe('wait');
    expect(out.label).toBe('总仓位超上限 · 不加仓');
    expect(out.reason).toContain('第 2 档');
    expect(out.reason).toContain('总仓位 60.0% 已到上限 30%');
    expect(out.next).toContain('降到 30% 以下');
  });
  it('正好等于上限也不加；没建仓的写不建仓', () => {
    expect(applyChannelEntryGate(buy, opts(30, 30)).kind).toBe('wait');
    expect(applyChannelEntryGate(buy, { ...opts(40, 30), held: false }).label).toBe('总仓位超上限 · 不建仓');
  });
  it('没到上限、上限读不到、没传仓位：照档位走', () => {
    expect(applyChannelEntryGate(buy, opts(20, 30)).label).toBe('比下沿低 22% · 第 2 档：再加正股 5%');
    expect(applyChannelEntryGate(buy, opts(60, null)).kind).toBe('buy');
    expect(applyChannelEntryGate(buy, { ...opts(60, 30), position: null }).kind).toBe('buy');
  });
  it('没击穿的还是写没击穿；基金不走这把锁', () => {
    expect(applyChannelEntryGate(buy, { ...opts(60, 30), alert: alert(-1) }).label).toBe('没击穿下沿 · 不加仓');
    expect(applyChannelEntryGate(buy, { ...opts(60, 30), fund: true })).toBe(buy);
  });
});

describe('债券报警（押加息 ≥ 75bp）：个股不准买；恐慌期也只准买指数', () => {
  const noBuy = { noBuy: true, noLever: true, text: '债券还押加息 92bp（≥ 75bp，聪明钱报警）：不准买入，等回落到 50bp 以下', short: '债券报警' };
  const panic = { noBuy: false, noLever: true, text: '恐慌期只准小额买指数', short: '债券报警 · 恐慌期只买指数' };
  it('报警：击穿了也不买，说明档位', () => {
    const out = applyChannelEntryGate(buy, { symbol: 'FAKE', held: true, fund: false, alert: alert(-2, 100, 78), vix: 25, fedBlock: noBuy });
    expect(out.kind).toBe('wait');
    expect(out.label).toBe('债券报警 · 不加仓');
    expect(out.reason).toContain('第 2 档');
    expect(applyChannelEntryGate(buy, { symbol: 'FAKE', held: false, fund: false, alert: alert(-2), fedBlock: noBuy }).label).toBe('债券报警 · 不建仓');
  });
  it('恐慌期：个股也不买，先买指数；指数（基金）照常', () => {
    const out = applyChannelEntryGate(buy, { symbol: 'FAKE', held: true, fund: false, alert: alert(-3, 100, 65), vix: 40, fedBlock: panic });
    expect(out.kind).toBe('wait');
    expect(out.label).toBe('债券报警 · 恐慌期只买指数');
    expect(out.reason).toContain('第 4 档');
    expect(out.next).toContain('QQQM / VOO');
    expect(applyChannelEntryGate(buy, { symbol: 'QQQM', held: true, fund: true, alert: alert(-2), fedBlock: panic })).toBe(buy);
    expect(applyChannelEntryGate(buy, { symbol: 'TQQQ', held: true, fund: true, leveraged: true, fedBlock: panic }).label).toBe('债券报警 · 不加杠杆');
  });
  it('不是恐慌期：指数也不买', () => {
    expect(applyChannelEntryGate(buy, { symbol: 'VOO', held: true, fund: true, fedBlock: noBuy }).label).toBe('债券报警 · 不买指数');
    expect(isLeveragedFund('tqqq')).toBe(true);
    expect(isLeveragedFund('QQQM')).toBe(false);
  });
  it('没击穿还是写没击穿；基金不走这把锁', () => {
    expect(applyChannelEntryGate(buy, { symbol: 'FAKE', held: true, fund: false, alert: alert(-1), fedBlock: noBuy }).label).toBe('没击穿下沿 · 不加仓');
    expect(applyChannelEntryGate(buy, { symbol: 'QQQ', held: true, fund: true, alert: alert(-2) })).toBe(buy);
  });
});

describe('哪些算基金', () => {
  it('常见指数 / ETF / 杠杆 ETF，或持仓里标成基金的', () => {
    expect(isFundSymbol('qqq')).toBe(true);
    expect(isFundSymbol('TQQQ')).toBe(true);
    expect(isFundSymbol('FAKE')).toBe(false);
    // SPCX 在网站上是 SpaceX 个股，不是基金
    expect(isFundSymbol('SPCX')).toBe(false);
    const holdings = [
      { symbol: 'FAKEETF', assetType: 'etf' },
      { symbol: 'FAKE', assetType: 'option' },
    ] as Holding[];
    expect(isFundSymbol('FAKEETF', holdings)).toBe(true);
    // 期权的代码是正股代码，不能因此把正股当基金
    expect(isFundSymbol('FAKE', holdings)).toBe(false);
  });
});

describe('QQQ 下沿参考线', () => {
  it('收盘离下沿还差多少', () => {
    const note = qqqChannelNote(alert(-0.6, 600, 654));
    expect(note?.gapPct).toBeCloseTo(9);
    expect(qqqChannelNote(alert(-1.7, 600, 590))?.gapPct).toBeLessThan(0);
    expect(qqqChannelNote(null)).toBeNull();
  });
});

describe('TQQQ 的 QQQ 通道上限：QQQ 击穿 + 标普确认 → 10%；再低 5% 且 SPY 跌 10% 或击穿 → 20%', () => {
  const qqq = (close: number) => alert(-1.8, 600, close);
  it('QQQ 没击穿：不开', () => {
    const out = tqqqChannelCap({ qqq: alert(-1.4, 600, 610), spy: alert(-2), spyDrawdownPct: -12, vix: 35 });
    expect(out).toMatchObject({ capPct: 0, step: 0, short: '等 QQQ 击穿下沿' });
  });
  it('QQQ 击穿，但标普只跌 5%、也没击穿：不开', () => {
    const out = tqqqChannelCap({ qqq: qqq(595), spy: alert(-1.0), spyDrawdownPct: -5, vix: 25 });
    expect(out).toMatchObject({ capPct: 0, short: '等标普确认' });
  });
  it('SPY 跌 10% 但 VIX 不到 30、也没击穿：第一笔也不开', () => {
    expect(tqqqChannelCap({ qqq: qqq(595), spy: alert(-1.2), spyDrawdownPct: -10.5, vix: 26 }).capPct).toBe(0);
  });
  it('标普确认（SPY 击穿 或 跌 10% 且 VIX ≥30）：最多 10%，期权不开', () => {
    expect(tqqqChannelCap({ qqq: qqq(595), spy: alert(-1.6), spyDrawdownPct: -7, vix: 22 })).toMatchObject({ capPct: 10, step: 1, optionsOk: false });
    expect(tqqqChannelCap({ qqq: qqq(595), spy: alert(-1.2), spyDrawdownPct: -11, vix: 31 }).capPct).toBe(10);
  });
  it('QQQ 比下沿再低 5%（$570）且 SPY 跌 10%：最多 20%，可以加期权', () => {
    expect(tqqqChannelCap({ qqq: qqq(570), spy: alert(-1.2), spyDrawdownPct: -11, vix: 31 })).toMatchObject({ capPct: 20, step: 2, optionsOk: true });
  });
  it('QQQ 再低 5%，但 SPY 只跌 7%、没击穿：到不了 20%（第一笔也要标普确认）', () => {
    expect(tqqqChannelCap({ qqq: qqq(570), spy: alert(-1.2), spyDrawdownPct: -7, vix: 40 }).capPct).toBe(0);
  });
  it('读不到 QQQ 通道：不开', () => {
    expect(tqqqChannelCap({ qqq: null, spy: null, spyDrawdownPct: null, vix: null }).capPct).toBe(0);
  });
});
