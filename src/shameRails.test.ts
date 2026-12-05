import { describe, expect, it } from 'vitest';
import { RAIL_QUOTES, breakEvenGain, liveLosses } from './shameRails';
import type { HoldingMetric, PortfolioMetrics } from './types';

// 假数据，不是真实持仓
function metric(symbol: string, assetType: string, marketValue: number, cost: number | null): HoldingMetric {
  return { holding: { symbol, assetType }, marketValue, cost: cost ?? 0, costKnown: cost != null } as unknown as HoldingMetric;
}

describe('两侧警示栏', () => {
  it('只列正在亏的：期权 → 3 倍 → 2 倍 → 正股，同类亏得多的在前；现金、赚钱的、没成本的不列', () => {
    const metrics = {
      totalValue: 1, cashValue: 0,
      holdingsMetrics: [
        metric('AAPL', 'stock', 900, 1_000),
        metric('TQQQ', 'leveraged_etf', 500, 1_000),
        metric('SOXL', 'leveraged_etf', 100, 1_000),
        metric('NVDL', 'leveraged_etf', 800, 1_000),
        metric('QQQ270115C500', 'option', 50, 400),
        metric('QQQM', 'etf', 1_200, 1_000),
        metric('SGOV', 'etf', 900, 1_000),
        metric('MSFT', 'stock', 500, null),
      ],
    } as unknown as PortfolioMetrics;
    expect(liveLosses(metrics).map((loss) => loss.label)).toEqual(['QQQ270115C500', 'SOXL', 'TQQQ', 'NVDL', 'AAPL']);
    expect(liveLosses(null)).toEqual([]);
  });

  it('回本数学：亏 50% 要涨 100%，亏 90% 要涨 900%', () => {
    expect(breakEvenGain(0.5)).toBeCloseTo(1);
    expect(breakEvenGain(0.9)).toBeCloseTo(9);
    expect(breakEvenGain(1)).toBe(Infinity);
  });

  it('语录覆盖出手、亏钱、杠杆、期权', () => {
    expect(new Set(RAIL_QUOTES.map((quote) => quote.topic))).toEqual(new Set(['出手', '亏钱', '杠杆', '期权']));
  });
});
