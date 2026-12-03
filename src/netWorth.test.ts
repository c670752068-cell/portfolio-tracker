import { describe, expect, it } from 'vitest';
import { analyzeNetWorth, emptyNetWorthStore, type NetWorthItem, type NetWorthStore } from './netWorth';
import type { ExchangeRates, PortfolioMetrics } from './types';

// 假数据：账户 100k = 现金类 30k + 普通股票 50k + 3 倍 ETF 15k + 期权 5k
const rates = { USD: 1, CNY: 7, HKD: 7.8, JPY: 150, EUR: 0.9, GBP: 0.8 } as ExchangeRates;

function holding(symbol: string, assetType: string, marketValue: number) {
  return { holding: { symbol, assetType }, marketValue } as unknown as PortfolioMetrics['holdingsMetrics'][number];
}

function metrics(overrides: Partial<PortfolioMetrics> = {}): PortfolioMetrics {
  return {
    totalValue: 100_000,
    cashValue: 1_000,
    cashEquivalentValue: 29_000,
    holdingsMetrics: [
      holding('SGOV', 'etf', 29_000),
      holding('QQQM', 'etf', 50_000),
      holding('TQQQ', 'leveraged_etf', 15_000),
      holding('QQQ270115C500', 'option', 5_000),
    ],
    ...overrides,
  } as PortfolioMetrics;
}

function item(partial: Partial<NetWorthItem>): NetWorthItem {
  return {
    id: partial.id ?? `id_${Math.random().toString(36).slice(2)}`,
    kind: 'asset',
    category: 'cash',
    name: '',
    amount: 0,
    currency: 'USD',
    rate_pct: null,
    monthly_payment: null,
    updated_at: '2026-12-01T00:00:00Z',
    ...partial,
  };
}

function store(items: NetWorthItem[], profile: Partial<NetWorthStore['profile']> = {}): NetWorthStore {
  const base = emptyNetWorthStore();
  return { ...base, items, profile: { ...base.profile, currency: 'USD', ...profile } };
}

const now = new Date('2026-12-03T00:00:00Z');

describe('资产总值分析', () => {
  it('股票账户自动算进总资产，手填的资产负债按汇率换成 USD', () => {
    const result = analyzeNetWorth({
      store: store([
        item({ category: 'cash', amount: 70_000, currency: 'CNY' }),
        item({ kind: 'liability', category: 'mortgage', amount: 140_000, currency: 'CNY', rate_pct: 3.1 }),
        item({ category: 'property', amount: 700_000, currency: 'CNY' }),
      ]),
      metrics: metrics(), exposureUsd: 120_000, rates, now,
    });
    expect(result.totalAssetsUsd).toBeCloseTo(100_000 + 10_000 + 100_000);
    expect(result.totalLiabilitiesUsd).toBeCloseTo(20_000);
    expect(result.netWorthUsd).toBeCloseTo(190_000);
    expect(result.cashUsd).toBeCloseTo(40_000);
    expect(result.investableUsd).toBeCloseTo(110_000);
  });

  it('股票等效暴露超过可动用净资产就报杠杆，并给出要减多少', () => {
    const result = analyzeNetWorth({ store: store([]), metrics: metrics(), exposureUsd: 160_000, rates, now });
    const exposure = result.findings.find((finding) => finding.id === 'exposure');
    expect(result.exposureRatio).toBeCloseTo(1.6);
    expect(exposure?.level).toBe('danger');
    expect(exposure?.actionUsd).toBeCloseTo(60_000);
    expect(result.grade.label).toBe('危险');
  });

  it('房贷抵在房子上，不算进「可动用净资产」；消费贷要扣', () => {
    const base = { metrics: metrics(), exposureUsd: 90_000, rates, now };
    const withMortgage = analyzeNetWorth({ ...base, store: store([
      item({ category: 'property', amount: 300_000 }),
      item({ kind: 'liability', category: 'mortgage', amount: 200_000, rate_pct: 3 }),
    ]) });
    expect(withMortgage.liquidNetWorthUsd).toBeCloseTo(100_000);
    const withConsumer = analyzeNetWorth({ ...base, store: store([
      item({ kind: 'liability', category: 'consumer', amount: 10_000, rate_pct: 18 }),
    ]) });
    expect(withConsumer.liquidNetWorthUsd).toBeCloseTo(90_000);
    expect(withConsumer.findings.find((finding) => finding.id === 'interest')?.level).toBe('danger');
  });

  it('没填月支出时提示缺数据；填了就算能撑几个月', () => {
    const missing = analyzeNetWorth({ store: store([]), metrics: metrics(), exposureUsd: 80_000, rates, now });
    expect(missing.findings.find((finding) => finding.id === 'runway')?.level).toBe('missing');
    const filled = analyzeNetWorth({
      store: store([item({ kind: 'liability', category: 'car_loan', amount: 20_000, rate_pct: 3, monthly_payment: 1_000 })], { monthly_expense: 4_000 }),
      metrics: metrics(), exposureUsd: 80_000, rates, now,
    });
    expect(filled.runwayMonths).toBeCloseTo(30_000 / 5_000);
    expect(filled.findings.find((finding) => finding.id === 'runway')?.level).toBe('watch');
  });

  it('压力测试：普通股票 −50%、3 倍 ETF −90%、期权 −90%', () => {
    const result = analyzeNetWorth({ store: store([]), metrics: metrics(), exposureUsd: 80_000, rates, now });
    expect(result.stress.lossUsd).toBeCloseTo(25_000 + 13_500 + 4_500);
    expect(result.stress.netWorthAfter).toBeCloseTo(100_000 - 43_000);
  });

  it('配置偏离目标 5 个百分点以上要再平衡，并算出多 / 少的金额', () => {
    const result = analyzeNetWorth({
      store: store([], { targets: { stock: 60, cash: 30, gold: 10, other: 0 } }),
      metrics: metrics(), exposureUsd: 80_000, rates, now,
    });
    const gold = result.allocation.find((row) => row.key === 'gold');
    expect(gold?.moveUsd).toBeCloseTo(-10_000);
    expect(result.findings.find((finding) => finding.id === 'rebalance')?.level).toBe('watch');
  });

  it('券商现金为负算融资负债', () => {
    const result = analyzeNetWorth({
      store: store([]),
      metrics: metrics({ cashValue: -5_000, totalValue: 94_000 }),
      exposureUsd: 80_000, rates, now,
    });
    expect(result.totalLiabilitiesUsd).toBeCloseTo(5_000);
    expect(result.liabilities[0].key).toBe('margin');
  });

  it('90 天没更新的行会被列出来提醒核对', () => {
    const result = analyzeNetWorth({
      store: store([item({ id: 'old', amount: 1, updated_at: '2026-08-01T00:00:00Z' }), item({ id: 'new', amount: 1 })]),
      metrics: metrics(), exposureUsd: 80_000, rates, now,
    });
    expect(result.staleItems.map((entry) => entry.id)).toEqual(['old']);
  });

  it('结论按危险 → 注意 → 缺数据 → 健康排序', () => {
    const result = analyzeNetWorth({ store: store([]), metrics: metrics(), exposureUsd: 160_000, rates, now });
    const order = { danger: 0, watch: 1, missing: 2, good: 3 };
    const levels = result.findings.map((finding) => order[finding.level]);
    expect(levels).toEqual([...levels].sort((left, right) => left - right));
  });
});
