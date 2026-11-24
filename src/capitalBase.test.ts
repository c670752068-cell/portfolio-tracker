import { describe, expect, it } from 'vitest';
import { capitalBase, committedOf, committedShares } from './capitalBase';
import { positionGuard } from './positionGuard';
import { tqqqRoom } from './tqqqGate';
import { OPEN } from './tqqqGate.fixtures';
import type { HoldingMetric, PortfolioMetrics } from './types';

// 2026-11-23 收盘的真实读数（只取几只，金额四舍五入）
const row = (symbol: string, cost: number | null, marketValue: number, extra: Partial<HoldingMetric['holding']> = {}) => ({
  holding: { symbol, assetType: 'stock', ...extra }, cost: cost ?? 0, costKnown: cost !== null, marketValue,
}) as unknown as HoldingMetric;
const metrics = {
  totalValue: 167_635,
  holdingsMetrics: [
    row('TQQQ', 24_421, 16_881, { assetType: 'etf' }),
    row('QQQM', 25_260, 23_658),
    row('SGOV', 56_272, 56_367, { assetType: 'etf', cashEquivalent: true }),
    row('MCD', 3_830, 4_192),
    row('NOCOST', null, 1_000),
  ],
} as unknown as PortfolioMetrics;

describe('本金口径：跌了不会空出额度', () => {
  it('占用 = 成本和市值取大；没有成本按市值', () => {
    expect(committedOf(metrics.holdingsMetrics[0])).toBe(24_421);
    expect(committedOf(metrics.holdingsMetrics[3])).toBe(4_192);
    expect(committedOf(metrics.holdingsMetrics[4])).toBe(1_000);
  });

  it('本金 = 总资产 + 浮亏（净浮亏，赚的抵掉一部分）', () => {
    const paper = (16_881 - 24_421) + (23_658 - 25_260) + (56_367 - 56_272) + (4_192 - 3_830);
    expect(capitalBase(metrics)).toEqual({ base: 167_635 - paper, nav: 167_635, paperLoss: -paper });
  });

  it('整体赚钱时本金就是总资产', () => {
    const up = { ...metrics, holdingsMetrics: [row('MCD', 3_000, 4_000)] } as unknown as PortfolioMetrics;
    expect(capitalBase(up)).toEqual({ base: 167_635, nav: 167_635, paperLoss: 0 });
  });

  it('TQQQ：按市值 ÷ 总资产只有 10.1%，按成本 ÷ 本金是 13.6%——分档额度按后者算', () => {
    const { base } = capitalBase(metrics);
    expect((16_881 / 167_635) * 100).toBeCloseTo(10.07, 2);
    expect((committedShares(metrics, 'TQQQ') / base) * 100).toBeCloseTo((24_421 / base) * 100, 9);
    const room = tqqqRoom({ ...OPEN, allowedWeightPct: 15 }, metrics)!;
    expect(room.nav).toBe(base);
    expect(room.heldValue).toBe(24_421);
    expect(room.roomValue).toBeCloseTo(base * 0.15 - 24_421, 6);
  });

  it('总仓位：现金类（SGOV）不算；其余成本和市值取大 ÷ 本金', () => {
    const guard = positionGuard(metrics, null, { panicOpen: true, cnn: 10, vix: 30 })!;
    const { base } = capitalBase(metrics);
    expect(guard.positionPct).toBeCloseTo(((24_421 + 25_260 + 4_192 + 1_000) / base) * 100, 9);
    expect(guard.basis?.base).toBe(base);
  });
});
