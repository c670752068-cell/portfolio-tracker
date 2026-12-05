import { describe, expect, it } from 'vitest';
import { barSegments, breakdownKey, positionBreakdown } from './positionBreakdown';
import type { HoldingMetric, PortfolioMetrics } from './types';

// 假数据，不是真实持仓
function metric(symbol: string, assetType: string, marketValue: number, cost: number | null, extra: Record<string, unknown> = {}): HoldingMetric {
  return {
    holding: { symbol, assetType, ...extra },
    marketValue,
    cost: cost ?? 0,
    costKnown: cost != null,
  } as unknown as HoldingMetric;
}

function metrics(holdingsMetrics: HoldingMetric[], cashValue = 1_000): PortfolioMetrics {
  const totalValue = holdingsMetrics.reduce((sum, item) => sum + item.marketValue, 0) + cashValue;
  return { totalValue, cashValue, holdingsMetrics } as unknown as PortfolioMetrics;
}

const sample = () => metrics([
  metric('SGOV', 'etf', 20_000, 20_000),
  metric('QQQM', 'etf', 40_000, 36_000),
  metric('TQQQ', 'leveraged_etf', 9_000, 15_000),
  metric('NVDL', 'leveraged_etf', 4_000, 5_000),
  metric('QQQ270115C500', 'option', 1_000, 4_000, { option: { underlying: 'QQQ', expiration: '2027-01-15', strike: 500, optionType: 'call' } }),
]);

describe('当前总仓位拆开看', () => {
  it('按最先归零排序：期权 → 3 倍 → 2 倍 → 正股 → 现金', () => {
    const result = positionBreakdown(sample());
    expect(result?.groups.map((group) => group.key)).toEqual(['option', 'lev3', 'lev2', 'stock', 'cash']);
  });

  it('分类：SGOV 算现金，没在表里的杠杆 ETF 默认 2 倍', () => {
    expect(breakdownKey(metric('SGOV', 'etf', 1, 1))).toBe('cash');
    expect(breakdownKey(metric('XYZL', 'leveraged_etf', 1, 1))).toBe('lev2');
    expect(breakdownKey(metric('SOXL', 'etf', 1, 1))).toBe('lev3');
    expect(breakdownKey(metric('AAPL', 'stock', 1, 1))).toBe('stock');
  });

  it('各类占本金加起来等于总仓位口径（成本和市值取大 ÷ 本金）', () => {
    const result = positionBreakdown(sample());
    // 总资产 75k，浮亏 = (9k−15k)+(4k−5k)+(1k−4k)+(40k−36k) = −6k → 本金 81k
    expect(result?.base).toBeCloseTo(81_000);
    const option = result?.groups.find((group) => group.key === 'option');
    expect(option?.pctOfBase).toBeCloseTo((4_000 / 81_000) * 100);
    const stock = result?.groups.find((group) => group.key === 'stock');
    expect(stock?.pctOfBase).toBeCloseTo((40_000 / 81_000) * 100);
  });

  it('每类算出亏赚，期权和杠杆的亏损单独汇总', () => {
    const result = positionBreakdown(sample());
    expect(result?.groups.find((group) => group.key === 'option')?.pnl).toBeCloseTo(-3_000);
    expect(result?.groups.find((group) => group.key === 'option')?.pnlPct).toBeCloseTo(-0.75);
    expect(result?.groups.find((group) => group.key === 'lev3')?.pnl).toBeCloseTo(-6_000);
    expect(result?.leveragedPnl).toBeCloseTo(-10_000);
    expect(result?.totalPnl).toBeCloseTo(-6_000);
  });

  it('账户现金并进现金类，现金类按占总资产算', () => {
    const result = positionBreakdown(sample());
    const cash = result?.groups.find((group) => group.key === 'cash');
    expect(cash?.marketValue).toBeCloseTo(21_000);
    expect(cash?.holdings.map((holding) => holding.label)).toContain('账户现金');
    expect(cash?.pctOfBase).toBeCloseTo((21_000 / 75_000) * 100);
  });

  it('期权显示成「标的 到期 行权价C/P」，没有的类不出现', () => {
    const result = positionBreakdown(metrics([
      metric('QQQ270115C500', 'option', 1_000, 4_000, { option: { underlying: 'QQQ', expiration: '2027-01-15', strike: 500, optionType: 'call' } }),
    ], 0));
    expect(result?.groups.map((group) => group.key)).toEqual(['option']);
    expect(result?.groups[0].holdings[0].label).toBe('QQQ 27/01 500C');
  });

  it('没有数据返回 null', () => {
    expect(positionBreakdown(null)).toBeNull();
  });
});

describe('仓位条分段', () => {
  it('从左往右按危险程度叠，不含现金，超过 100% 截掉', () => {
    const result = positionBreakdown(sample());
    const segments = barSegments(result!);
    expect(segments.map((segment) => segment.key)).toEqual(['option', 'lev3', 'lev2', 'stock']);
    expect(segments[1].left).toBeCloseTo(segments[0].width);
    const total = segments.reduce((sum, segment) => sum + segment.width, 0);
    expect(total).toBeLessThanOrEqual(100);
  });
});
