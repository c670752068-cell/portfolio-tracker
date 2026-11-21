import { describe, expect, it } from 'vitest';
import { computePortfolioBeta, optionDelta, type BetaStats } from './portfolioBeta';
import type { PortfolioMetrics } from './types';

const stats: BetaStats = {
  asOf: '2026-11-20', cap: 1.43, capSetOn: '2026-11-21', riskFreeRate: 0.04,
  symbols: {
    TQQQ: { beta: 3.8, vol: 0.632, corr: 0.95, n: 752, last: 41.2, lastDate: '2026-11-20' },
    QQQM: { beta: 1.27, vol: 0.211, corr: 0.95, n: 752, last: 250, lastDate: '2026-11-20' },
    SGOV: { beta: 0, vol: 0.012, corr: 0.04, n: 752, last: 100.6, lastDate: '2026-11-20' },
    NKE: { beta: 0.87, vol: 0.371, corr: 0.37, n: 752, last: 32.92, lastDate: '2026-11-20' },
  },
};

function metrics(extra: unknown[] = []): PortfolioMetrics {
  return {
    totalValue: 100_000,
    holdingsMetrics: [
      { holding: { symbol: 'TQQQ', assetType: 'leveraged_etf', currentPrice: 42.75, shares: 200 }, marketValue: 10_000 },
      { holding: { symbol: 'QQQM', assetType: 'stock', currentPrice: 255, shares: 80 }, marketValue: 20_000 },
      { holding: { symbol: 'SGOV', assetType: 'etf', currentPrice: 100.6, shares: 400 }, marketValue: 40_000 },
      ...extra,
    ],
  } as unknown as PortfolioMetrics;
}

describe('组合 Beta', () => {
  it('Σ 市值 / 总资产 × 单只 Beta；SGOV 这类 Beta≈0', () => {
    const beta = computePortfolioBeta(metrics(), stats)!;
    expect(beta.beta).toBeCloseTo(0.1 * 3.8 + 0.2 * 1.27, 6);
    expect(beta.contributions[0].symbol).toBe('TQQQ');
    expect(beta.over).toBe(0);
    expect(beta.missing).toEqual([]);
  });

  it('期权按 Delta 折成正股：标的有持仓就用实时价，否则用服务器收盘价', () => {
    const now = new Date('2026-11-21T12:00:00Z');
    const option = (symbol: string, strike: number) => ({
      holding: { symbol, assetType: 'option', shares: 2, currentPrice: 3, option: { underlying: symbol, strike, expiration: '2028-01-21', optionType: 'call', contractMultiplier: 100, delta: null } },
      marketValue: 600,
    });
    const beta = computePortfolioBeta(metrics([option('TQQQ', 100), option('NKE', 45)]), stats, now)!;
    const years = (new Date('2028-01-21T21:00:00Z').getTime() - now.getTime()) / (365.25 * 86_400_000);
    const tqqqDelta = optionDelta(42.75, 100, years, 0.632)!;
    const nkeDelta = optionDelta(32.92, 45, years, 0.371)!;
    const tqqqOpt = beta.contributions.find((c) => c.label.startsWith('TQQQ 100C'))!;
    expect(tqqqOpt.delta).toBeCloseTo(tqqqDelta, 6);
    expect(tqqqOpt.exposure).toBeCloseTo(tqqqDelta * 42.75 * 100 * 2, 4);
    expect(beta.contributions.find((c) => c.label.startsWith('NKE'))!.exposure).toBeCloseTo(nkeDelta * 32.92 * 200, 4);
  });

  it('超过上限：over 记超出多少', () => {
    const beta = computePortfolioBeta(metrics([{ holding: { symbol: 'TQQQ', assetType: 'leveraged_etf', currentPrice: 42.75, shares: 600 }, marketValue: 30_000 }]), stats)!;
    expect(beta.beta).toBeCloseTo(0.4 * 3.8 + 0.2 * 1.27, 6);
    expect(beta.over).toBeCloseTo(beta.beta - 1.43, 6);
  });

  it('拿不到 Beta 的标的单独列出来，不瞎算', () => {
    const beta = computePortfolioBeta(metrics([{ holding: { symbol: 'XYZ', assetType: 'stock', currentPrice: 10, shares: 10 }, marketValue: 100 }]), stats)!;
    expect(beta.missing).toEqual(['XYZ']);
  });

  it('没有持仓或没有 Beta 数据时返回 null', () => {
    expect(computePortfolioBeta(null, stats)).toBeNull();
    expect(computePortfolioBeta(metrics(), null)).toBeNull();
  });
});
