import { describe, expect, it } from 'vitest';
import { estimatePrincipal, principalFromFlows, toUsd, vsPrincipal } from './principal';
import type { ExchangeRates, PortfolioMetrics } from './types';

// 全部是假数据
const flow = (amount: number, date = '2026-01-01') => ({ id: `f${amount}`, date, amount, note: '', created_at: '' });
const rates = { USD: 1, HKD: 7.8, CNY: 7.2, JPY: 150, EUR: 0.9, GBP: 0.8, updatedAt: null, source: 'fallback' } as ExchangeRates;

describe('本金', () => {
  it('出入金合计：入金正、出金负；没有登记返回 null', () => {
    expect(principalFromFlows([flow(10_000), flow(5_000), flow(-2_000)])).toEqual({ total: 13_000, count: 3 });
    expect(principalFromFlows([])).toBeNull();
    expect(principalFromFlows(undefined)).toBeNull();
  });
  it('港币换美元', () => {
    expect(toUsd(78_000, 'HKD', rates)).toBeCloseTo(10_000);
    expect(toUsd(Number.NaN, 'HKD', rates)).toBeNull();
  });
  it('参考估算 = 总资产 − 持仓浮盈亏；读不到成本的不算浮盈亏', () => {
    const metrics = {
      totalValue: 20_000,
      holdingsMetrics: [
        { marketValue: 8_000, cost: 10_000, costKnown: true },
        { marketValue: 6_000, cost: 5_000, costKnown: true },
        { marketValue: 1_000, cost: 0, costKnown: false },
      ],
    } as unknown as PortfolioMetrics;
    // 浮盈亏 = −2000 + 1000 = −1000 → 20000 + 1000
    expect(estimatePrincipal(metrics)).toBe(21_000);
    expect(estimatePrincipal(null)).toBeNull();
  });
  it('跟本金比', () => {
    expect(vsPrincipal(12_000, 10_000)?.pnl).toBe(2_000);
    expect(vsPrincipal(12_000, 10_000)?.pct).toBeCloseTo(20);
    expect(vsPrincipal(8_000, 10_000)?.pct).toBeCloseTo(-20);
    expect(vsPrincipal(8_000, 0)).toBeNull();
  });
});
