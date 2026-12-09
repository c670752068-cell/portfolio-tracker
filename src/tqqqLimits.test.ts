import { describe, expect, it } from 'vitest';
import type { PortfolioBeta } from './portfolioBeta';
import type { PositionGuard } from './positionGuard';
import { regimeScenario, REGIME_SCENARIOS } from './regimeScenarios';
import { applyTqqqGate } from './tqqqGate';
import { CLOSED, OPEN } from './tqqqGate.fixtures';
import { tqqqLimitNote, tqqqLimits } from './tqqqLimits';
import type { PortfolioMetrics } from './types';

const metrics = {
  totalValue: 100_000,
  holdingsMetrics: [{ holding: { symbol: 'TQQQ', name: 'TQQQ' }, marketValue: 5_000 }],
} as unknown as PortfolioMetrics;
const guard = (positionPct: number, capPct: number | null = 50) => ({ positionPct, capPct, overPct: capPct !== null && positionPct > capPct ? positionPct - capPct : null } as PositionGuard);
const beta = (value: number, cap = 1.43) => ({ beta: value, cap, over: Math.max(0, value - cap), contributions: [], missing: [], asOf: null } as PortfolioBeta);
const money = (v: number) => `$${Math.round(v).toLocaleString('en-US')}`;

describe('TQQQ 还能买多少 = 三个上限里最小的', () => {
  it('分档允许 $10,000，总仓位还剩 $5,000，Beta 还剩 $2,000 → 只能买 $2,000，卡在 Beta', () => {
    const limits = tqqqLimits({ gate: OPEN, metrics, guard: guard(45), beta: beta(1.354), tqqqBeta: 3.8 })!;
    expect(limits.lines.find((l) => l.kind === 'ladder')!.room).toBeCloseTo(10_000);
    expect(limits.lines.find((l) => l.kind === 'total')!.room).toBeCloseTo(5_000);
    expect(limits.lines.find((l) => l.kind === 'beta')!.room).toBeCloseTo(2_000);
    expect(limits.room).toBeCloseTo(2_000);
    expect(limits.binding).toBe('beta');
    expect(tqqqLimitNote(limits, money)).toBe('几个上限里最小的允许再买 $2,000');
  });

  it('2026-11-21 的样子：分档开着，但总仓位 61.9% > 50% → 一分都不能买，先报总仓位', () => {
    const limits = tqqqLimits({ gate: OPEN, metrics, guard: guard(61.9), beta: beta(1.43), tqqqBeta: 3.8 })!;
    expect(limits.room).toBe(0);
    expect(limits.binding).toBe('total');
    expect(limits.lines.find((l) => l.kind === 'beta')!.text).toContain('已到上限');
    expect(tqqqLimitNote(limits, money)).toContain('现在不能买 TQQQ：总仓位卡住了');
  });

  it('分档没开：报分档；熊市视角：报熊市，一律 0', () => {
    expect(tqqqLimits({ gate: CLOSED, metrics, guard: guard(30), beta: beta(1), tqqqBeta: 3.8 })!.binding).toBe('ladder');
    const bear = tqqqLimits({ gate: OPEN, metrics, guard: guard(30), beta: beta(1), tqqqBeta: 3.8, bearMode: true })!;
    expect(bear.room).toBe(0);
    expect(bear.binding).toBe('bear');
  });

  it('总仓位和 Beta 都算出来、都有余量时，按最小的算', () => {
    const limits = tqqqLimits({ gate: OPEN, metrics, guard: guard(20), beta: beta(1.0), tqqqBeta: 3.8 })!;
    expect(limits.pending).toBe(false);
    expect(limits.room).toBeCloseTo(10_000);
    expect(limits.binding).toBe('ladder');
  });
});

describe('决策页 TQQQ：分档开着但被总仓位 / Beta 卡住', () => {
  it('标签改成「但现在不能买」', () => {
    const action = applyTqqqGate({ kind: 'buy', label: 'x', reason: 'x', next: 'x', detail: 'd' }, 'TQQQ', OPEN, '现在不能买 TQQQ：总仓位卡住了（仓位 61.9%，上限 50%）');
    expect(action.kind).toBe('wait');
    expect(action.label).toBe('第 2 档（恐慌） · 但现在不能买');
    expect(action.reason).toContain('总仓位卡住了');
  });

  it('还能买时照常写档位，并附上真正还能买多少', () => {
    const action = applyTqqqGate({ kind: 'wait', label: 'x', reason: 'x', next: 'x', detail: 'd' }, 'TQQQ', OPEN, '三个上限里最小的允许再买 $2,000');
    expect(action.kind).toBe('buy');
    expect(action.next).toContain('$2,000');
  });
});

describe('牛 / 熊情景', () => {
  it('按历史中位和最坏跌幅推算价格和亏损', () => {
    const bull = regimeScenario('bull', { spy: 100, qqqm: 200, tqqq: 40, tqqqHeld: 10_000, qqqmHeld: 20_000, roomValue: 5_000 });
    expect(bull.lines[0].median).toBeCloseTo(100 * (1 + REGIME_SCENARIOS.bull.spyFurther.median / 100));
    expect(bull.tqqqLoss[0]).toBeCloseTo(10_000 * -REGIME_SCENARIOS.bull.tqqqFurther.median / 100);
    const bear = regimeScenario('bear', { spy: 100, qqqm: 200, tqqq: 40, tqqqHeld: 10_000, qqqmHeld: 20_000, roomValue: 5_000 });
    expect(bear.lines[2].worst).toBeCloseTo(40 * 0.13);
    // 熊市里同样的钱：TQQQ 亏得远比 QQQM 多
    expect(bear.roomLoss[0]).toBeGreaterThan(2.5 * bear.roomAsQqqmLoss[0]);
  });

  it('没有价格时显示为空，不报错', () => {
    const s = regimeScenario('bull', { spy: null, qqqm: null, tqqq: null, tqqqHeld: 0, qqqmHeld: 0, roomValue: 0 });
    expect(s.lines.every((l) => l.median === null)).toBe(true);
    expect(s.roomLoss).toEqual([0, 0]);
  });
});

describe('页面刚打开、总仓位或 Beta 还没算出来', () => {
  it('分档开着也先不给额度，写「还没核对完，先别买」', () => {
    const limits = tqqqLimits({ gate: OPEN, metrics, guard: guard(40, null), beta: null, tqqqBeta: null })!;
    expect(limits.pending).toBe(true);
    expect(limits.room).toBe(0);
    expect(tqqqLimitNote(limits, money)).toBe('现在不能买 TQQQ：总仓位或 Beta 还没核对完，先别买');
    const action = applyTqqqGate({ kind: 'buy', label: 'x', reason: 'x', next: 'x', detail: 'd' }, 'TQQQ', OPEN, tqqqLimitNote(limits, money));
    expect(action.kind).toBe('wait');
  });

  it('分档本来就不开时不算「核对中」', () => {
    expect(tqqqLimits({ gate: CLOSED, metrics, guard: guard(40, null), beta: null, tqqqBeta: null })!.pending).toBe(false);
  });
});

describe('QQQ 通道那把锁（2026-12-08）：和分档、总仓位、Beta 一起取最小', () => {
  const channel = (capPct: number) => ({ capPct, step: (capPct >= 20 ? 2 : capPct > 0 ? 1 : 0) as 0 | 1 | 2, optionsOk: capPct >= 20, text: `TQQQ 最多 ${capPct}%`, short: capPct ? `最多 ${capPct}%` : '等 QQQ 击穿下沿', qqq: null });
  it('QQQ 没击穿：通道给 0，先报通道', () => {
    const limits = tqqqLimits({ gate: OPEN, metrics, guard: guard(30), beta: beta(1), tqqqBeta: 3.8, channel: channel(0) })!;
    expect(limits.room).toBe(0);
    expect(limits.binding).toBe('channel');
    expect(tqqqLimitNote(limits, money)).toContain('QQQ 通道卡住了');
  });
  it('第一笔 10%：已经拿着 5% → 通道还剩 $5,000', () => {
    const limits = tqqqLimits({ gate: OPEN, metrics, guard: guard(30), beta: beta(0.5), tqqqBeta: 3.8, channel: channel(10) })!;
    expect(limits.lines.find((l) => l.kind === 'channel')!.room).toBeCloseTo(5_000);
    expect(limits.room).toBeLessThanOrEqual(5_000);
  });
});

describe('债券报警（押加息 ≥ 75bp）：TQQQ 不开', () => {
  const fed = { noBuy: true, noLever: true, text: '债券还押加息 92bp（≥ 75bp，聪明钱报警）：不准买入', short: '债券报警：押加息 92bp' };
  it('报警时 TQQQ 给 0，先报债券', () => {
    const limits = tqqqLimits({ gate: OPEN, metrics, guard: guard(30), beta: beta(0.5), tqqqBeta: 3.8, fed })!;
    expect(limits.room).toBe(0);
    expect(limits.binding).toBe('fed');
    expect(limits.fed).toBe(fed);
    expect(tqqqLimitNote(limits, money)).toContain('债券报警卡住了');
  });
  it('没报警不加这一条', () => {
    const limits = tqqqLimits({ gate: OPEN, metrics, guard: guard(30), beta: beta(0.5), tqqqBeta: 3.8, fed: null })!;
    expect(limits.lines.some((l) => l.kind === 'fed')).toBe(false);
  });
});
