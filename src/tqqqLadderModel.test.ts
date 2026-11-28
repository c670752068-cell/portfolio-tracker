import { describe, expect, it } from 'vitest';
import type { PortfolioBeta } from './portfolioBeta';
import type { PositionGuard } from './positionGuard';
import { OPEN } from './tqqqGate.fixtures';
import { buildLadderModel, tierDetail } from './tqqqLadderModel';
import type { TqqqLimits } from './tqqqLimits';
import type { PortfolioMetrics } from './types';

const NAV = 160_564;
const metrics = {
  totalValue: NAV,
  holdingsMetrics: [
    { holding: { symbol: 'TQQQ' }, marketValue: 14_748.75 },
    { holding: { symbol: 'QQQM' }, marketValue: 20_398.51 },
    { holding: { symbol: 'TQQQ 280121C100', assetType: 'option', option: { underlying: 'TQQQ' } }, marketValue: 2_810.22 },
  ],
} as unknown as PortfolioMetrics;
const optionLine = (value: number) => ({ value, costValue: value, marketValue: 0, costMissing: 0, weight: value / NAV, cap: 0.05, limitValue: NAV * 0.05, remainingValue: Math.max(0, NAV * 0.05 - value), overByValue: Math.max(0, value - NAV * 0.05), overLimit: value > NAV * 0.05 });
const guard = (positionPct: number, optionCost = 8_910.06): PositionGuard => ({
  positionPct, capPct: 50, overPct: positionPct > 50 ? positionPct - 50 : null, overValue: positionPct > 50 ? ((positionPct - 50) / 100) * NAV : null,
  signals: { panicOpen: true, cnn: 9.7, vix: 35.89 }, tqqqBlocked: false, tqqqShares: 14_748.75, tqqqOptions: 0,
  options: { total: optionLine(optionCost), tqqq: optionLine(4_644.42) },
} as unknown as PositionGuard);
const beta = (value: number): PortfolioBeta => ({ beta: value, cap: 1.43, over: Math.max(0, value - 1.43), contributions: [], missing: [], asOf: null });
const limits = (room: number, binding: TqqqLimits['binding'] = 'total'): TqqqLimits => ({
  room, binding, pending: false,
  lines: [{ kind: 'ladder', label: '分档', room: 9_335.83, text: '' }, { kind: 'total', label: '总仓位', room: 0, text: '' }, { kind: 'beta', label: 'Beta', room: 0, text: '' }],
});
// OPEN：第 2 档、SPY 收盘 6900 / 高点 7800（回撤 -11.5%）、VIX 35.89
const gate = { ...OPEN, spy: { ...OPEN.spy!, close: 689.81, high: 779.09, highDate: '2026-10-06', drawdownPct: -11.46 } };

describe('TQQQ 分档与仓位：2026-11-20 的样子', () => {
  const model = buildLadderModel({ gate, metrics, guard: guard(61.9), beta: beta(1.43), limits: limits(0), tqqqBeta: 3.8 });

  it('总仓位超了：三样都不能买，写「总仓位已超」/「期权预算已超」，提示暂停加仓', () => {
    expect(model.blocked).toBe('总仓位已超');
    expect(model.decisions.map((d) => [d.key, d.allowed, d.detail])).toEqual([
      ['TQQQ', false, '总仓位已超'],
      ['QQQM', false, '总仓位已超'],
      ['期权', false, '期权预算已超'],
    ]);
    expect(model.pauseNote).toBe(true);
  });

  it('当前总仓位 61.9% / 50%，超 11.9 个点 ≈ $19,107；TQQQ 9.2%、QQQM 12.7%、期权成本 5.5% / 5%', () => {
    const p = model.position!;
    expect(p.over).toBe(true);
    expect(p.deltaPts).toBeCloseTo(11.9, 6);
    expect(p.overValue).toBeCloseTo(0.119 * NAV, 2);
    expect(p.tqqqPct).toBeCloseTo(9.19, 2);
    expect(p.qqqmPct).toBeCloseTo(12.7, 1);
    expect(p.optionCostPct).toBeCloseTo(5.55, 2);
    expect(p.optionOver).toBe(true);
    expect(model.beta).toEqual({ value: 1.43, cap: 1.43, atCap: true });
  });

  it('市场位置：SPY 刻度尺带各档价格，指针在 -11.5% 处；默认展开下一档（第 3 档）', () => {
    const m = model.market!;
    expect(m.spyTicks.map((t) => t.price)).toEqual(['$779.09', '$740.14', '$701.18', '$662.23', '$623.27', undefined]);
    expect(m.spyMarker).toBeCloseTo((11.46 / 25) * 100, 3);
    expect(m.vixMarker).toBeCloseTo(((35.89 - 15) / 35) * 100, 3);
    expect(model.defaultTier).toBe(3);
  });

  it('距第 3 档：SPY 再跌 4.0%（≤ $662.23），VIX 差 0.11（≥ 36），TQQQ 可买 $0（总仓位已超）', () => {
    const d = tierDetail(model, 3)!;
    expect(d.role).toBe('next');
    expect(d.spyGap).toBe('再跌 4.0%');
    expect(d.spyTarget).toBe('≤ $662.23');
    expect(d.vixGap).toBe('差 0.11');
    expect(d.vixTarget).toBe('≥ 36');
    expect(d.tqqqRoom).toBe(0);
    expect(d.tqqqNote).toBe('分档上限 20% · 总仓位已超');
  });

  it('当前第 2 档：写「分档余 $9,335.83 · 总仓位已超」；第 1 档要 SPY 回升', () => {
    const d2 = tierDetail(model, 2)!;
    expect(d2.role).toBe('current');
    expect(d2.spyGap).toBe('已达到');
    expect(d2.tqqqNote).toBe('分档余 $9,335.83 · 总仓位已超');
    const d1 = tierDetail(model, 1)!;
    expect(d1.spyGap).toBe('回升 1.6%');
    expect(d1.spyTarget).toBe('$701.18 ～ $740.14');
    expect(d1.vixGap).toBe('无门槛');
    expect(d1.tqqqNote).toBe('本档不开仓');
  });
});

it('2026-11-20：第 2 档、SPY −11.5% → 这一步是 −10%（QQQM 10%，TQQQ、期权 0）', () => {
  const model = buildLadderModel({ gate, metrics, guard: guard(61.9), beta: beta(1.43), limits: limits(0), tqqqBeta: 3.8 });
  expect(model.step).toMatchObject({ tier: 2, at: 10, total: 10, qqqm: 10, tqqq: 0, options: 0 });
  expect(model.stepTable).toBe('bull');
});

describe('仓位、Beta 都有余量时（第 2 档跌到 −15.5%：这一步 QQQM 12.5% · TQQQ 15% · 期权 2.5%）', () => {
  const deep = { ...gate, spy: { ...gate.spy!, close: 658.33, drawdownPct: -15.5 } };
  const model = buildLadderModel({
    gate: deep, metrics, guard: guard(40, 3_000), beta: beta(1.2),
    limits: { ...limits(9_000, 'beta'), lines: [{ kind: 'ladder', label: '分档', room: 9_335.83, text: '' }, { kind: 'total', label: '总仓位', room: 16_000, text: '' }, { kind: 'beta', label: 'Beta', room: 9_000, text: '' }] },
    tqqqBeta: 3.8,
  });

  it('TQQQ 能买「最多 $9,000」；QQQM 已有 12.7%、到了这一步 12.5%；期权 = 2.5% 减已用', () => {
    expect(model.blocked).toBe('');
    expect(model.step).toMatchObject({ at: 15, total: 30 });
    const [tqqq, qqqm, options] = model.decisions;
    expect(tqqq).toMatchObject({ allowed: true, detail: '最多', amount: 9_000 });
    expect(qqqm).toMatchObject({ allowed: false, detail: '已到这一步 12.5%' });
    expect(options.allowed).toBe(true);
    expect(options.amount).toBeCloseTo(NAV * 0.025 - 3_000, 4);
    expect(model.position!.over).toBe(false);
    expect(model.position!.roomValue).toBeCloseTo(0.1 * NAV, 2);
  });

  it('看第 3 档：按现仓估算 = 分档、总仓位、Beta 余量里最小的', () => {
    const d = tierDetail(model, 3)!;
    const betaRoom = ((1.43 - 1.2) / 3.8) * NAV;
    expect(d.tqqqRoom).toBeCloseTo(Math.min(0.2 * NAV - 14_748.75, 0.1 * NAV, betaRoom), 4);
  });

  it('QQQM 还没到这一步上限：能买，金额 = 12.5% 减已有', () => {
    const light = { ...metrics, holdingsMetrics: [metrics.holdingsMetrics[0], { holding: { symbol: 'QQQM' }, marketValue: 10_000 }] } as unknown as PortfolioMetrics;
    const m = buildLadderModel({ gate: deep, metrics: light, guard: guard(40, 3_000), beta: beta(1.2), limits: limits(9_000, 'beta'), tqqqBeta: 3.8 });
    expect(m.decisions[1]).toMatchObject({ allowed: true, detail: '最多' });
    expect(m.decisions[1].amount).toBeCloseTo(NAV * 0.125 - 10_000, 4);
  });

  it('熊市视角：换熊市表——第 2 档 −15% 只给 QQQM 15%，TQQQ、期权这一步不开', () => {
    const bear = buildLadderModel({ gate: deep, metrics, guard: guard(40, 3_000), beta: beta(1.2), limits: { ...limits(0, 'bear') }, tqqqBeta: 3.8, bearMode: true });
    expect(bear.stepTable).toBe('bear');
    expect(bear.step).toMatchObject({ qqqm: 15, tqqq: 0, options: 0 });
    expect(bear.decisions[0]).toMatchObject({ allowed: false, detail: '这一步不开' });
    expect(bear.decisions[1]).toMatchObject({ allowed: true, detail: '最多' });
    expect(bear.decisions[2]).toMatchObject({ allowed: false, detail: '这一步不买' });
  });
});

it('页面刚打开、总仓位和 Beta 还没算出来：QQQM、期权也先写「核对中」，不显示「能买」', () => {
  const model = buildLadderModel({ gate, metrics, guard: null, beta: null, limits: { room: 0, binding: null, pending: true, lines: [] }, tqqqBeta: null });
  expect(model.decisions.map((d) => [d.key, d.allowed, d.detail])).toEqual([
    ['TQQQ', false, '总仓位、Beta 核对中'],
    ['QQQM', false, '总仓位、Beta 核对中'],
    ['期权', false, '总仓位、Beta 核对中'],
  ]);
});

it('还没读到分档：ready = false', () => {
  expect(buildLadderModel({ gate: null, metrics, guard: null, beta: null, limits: null, tqqqBeta: null }).ready).toBe(false);
});

describe('市场位置和日志同步（2026-11-28）：现在的读数用日志同源的实时价，档位仍按收盘确认', () => {
  // 11-27 收盘 SPY 728.32（−6.5%）、VIX 23.81；周末「休市」报价 SPY 731.30
  const friday = { ...gate, tier: 1, tierName: '回调', marketTier: 1, spy: { ...gate.spy!, close: 728.32, drawdownPct: -6.52 }, vix: { close: 23.81 } };

  it('有实时价：SPY、回撤、指针都用实时；收盘那一份另外留着；标「休市」', () => {
    const m = buildLadderModel({ gate: friday, metrics, guard: guard(61.9), beta: beta(1.43), limits: limits(0), tqqqBeta: 3.8, live: { spy: 731.3, vix: 23.81, session: 'closed' } });
    expect(m.market!.spy).toBe(731.3);
    expect(m.market!.drawdownPct).toBeCloseTo((1 - 731.3 / 779.09) * 100, 9);
    expect(m.market!.liveLabel).toBe('休市');
    expect(m.market!.close).toEqual({ spy: 728.32, vix: 23.81, drawdownPct: 6.52, date: OPEN.asOf });
    expect(m.market!.liveTier).toBe(1);
    expect(m.tier).toBe(1);
  });

  it('没有实时价：全用收盘，标签为空', () => {
    const m = buildLadderModel({ gate: friday, metrics, guard: guard(61.9), beta: beta(1.43), limits: limits(0), tqqqBeta: 3.8 });
    expect(m.market!.spy).toBe(728.32);
    expect(m.market!.drawdownPct).toBeCloseTo(6.52, 9);
    expect(m.market!.liveLabel).toBeNull();
  });

  it('盘中已到第 2 档（SPY −10.5%、VIX 31）：写「盘中已到第 2 档，等收盘确认」；档位还是第 1 档；台阶照收盘', () => {
    const m = buildLadderModel({ gate: friday, metrics, guard: guard(61.9), beta: beta(1.43), limits: limits(0), tqqqBeta: 3.8, live: { spy: 779.09 * 0.895, vix: 31, session: 'regular' } });
    expect(m.market!.liveTier).toBe(2);
    expect(m.tier).toBe(1);
    expect(m.notes).toContain('盘中已到第 2 档，等收盘确认，现在不要买');
    const d1 = tierDetail(m, 1)!;
    expect(d1.plan!.row.at).toBe(5); // 收盘 −6.5% → −5% 这一步
    expect(d1.plan!.liveStep?.row.at).toBe(10); // 实时 −10.5% → −10% 这一步，等收盘确认
    const d2 = tierDetail(m, 2)!;
    expect(d2.spyMet).toBe(true);
    expect(d2.vixMet).toBe(true);
  });

  it('200 日线向下：实时档位也降一档', () => {
    const down = { ...friday, conditions: friday.conditions!.map((c) => (c.id === 'trend' ? { ...c, met: false } : c)) };
    const m = buildLadderModel({ gate: down, metrics, guard: guard(61.9), beta: beta(1.43), limits: limits(0), tqqqBeta: 3.8, live: { spy: 779.09 * 0.895, vix: 31, session: 'regular' } });
    expect(m.market!.liveTier).toBe(1);
  });
});
