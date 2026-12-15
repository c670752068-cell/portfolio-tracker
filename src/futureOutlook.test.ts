import { describe, expect, it } from 'vitest';
import { buyTrials, channelGeometry, portfolioOutlook } from './futureOutlook';
import type { HoldingMetric, QuantChannelAlert } from './types';

// 全部是假数据：通道 均线 100、σ 10 → 下沿 85、上沿 115、+1 线 110
const alert = (close: number, mid = 100, sigma = 10): QuantChannelAlert => ({
  available: true, state: 'neutral', signal: 'neutral', label: '通道内', as_of: '2026-12-11', close,
  lower_band: mid - 1.5 * sigma, upper_band: mid + 1.5 * sigma, z_score: (close - mid) / sigma, boundary_sigma: 1.5,
  complete_close: true, decision_use: false, buy_veto: false, reason: '',
});

const row = (symbol: string, marketValue: number, price: number, extra: Record<string, unknown> = {}): HoldingMetric => ({
  holding: { id: symbol, symbol, name: symbol, shares: marketValue / price, buyPrice: price, currentPrice: price, sector: '', currency: 'USD', assetType: 'stock', ...extra },
  marketValue, cost: marketValue, costKnown: true, pnl: 0, pnlPct: 0, dayChange: 0, dayChangeNative: 0, dayChangePct: 0, weight: 0,
  marketValueNative: marketValue, costNative: marketValue, deltaEquivalentShares: null, deltaAdjustedExposure: null,
} as HoldingMetric);

describe('通道几何', () => {
  it('从上下沿反推均线、σ、+1 线', () => {
    expect(channelGeometry(alert(80))).toMatchObject({ mid: 100, sigma: 10, lower: 85, plusOne: 110, z: -2 });
    expect(channelGeometry({ ...alert(80), available: false })).toBeNull();
  });
});

describe('总资产预期', () => {
  it('在下方的涨回 +1 赚多少、跌回下沿按不变算；读不到通道的按不变算', () => {
    const outlook = portfolioOutlook({
      holdings: [row('AAA', 10_000, 80), row('CASHX', 5_000, 100)],
      alerts: { AAA: alert(80) },
      totalAssets: 20_000,
    })!;
    // 80 → 110 = +37.5%
    expect(outlook.up.pnl).toBeCloseTo(3_750);
    expect(outlook.up.total).toBeCloseTo(23_750);
    expect(outlook.down.pnl).toBe(0);
    expect(outlook.missing).toEqual(['CASHX']);
  });
  it('在上方的跌回下沿亏多少；涨回 +1 按不变算', () => {
    const outlook = portfolioOutlook({ holdings: [row('AAA', 12_000, 120)], alerts: { AAA: alert(120) }, totalAssets: 12_000 })!;
    expect(outlook.up.pnl).toBe(0);
    // 120 → 85 = −29.2%
    expect(outlook.down.pnl).toBeCloseTo(-3_500);
    expect(outlook.down.pct).toBeCloseTo(-29.17, 1);
  });
  it('杠杆 ETF 跟着标的放大', () => {
    const outlook = portfolioOutlook({
      holdings: [row('NVDL', 1_000, 50, { assetType: 'leveraged_etf' })],
      alerts: { NVDA: alert(100) },
      totalAssets: 1_000,
    })!;
    // NVDA 100 → 110 = +10%，2 倍 = +200
    expect(outlook.families[0].symbol).toBe('NVDA');
    expect(outlook.up.pnl).toBeCloseTo(200);
  });
});

describe('买入试算', () => {
  it('通道上方：按当前持仓金额算，跌回下沿亏多少，标成不能买', () => {
    const [qqq, , aaa] = buyTrials({
      holdings: [row('AAA', 50_000, 120)],
      alerts: { QQQ: alert(120), SPY: alert(100), AAA: alert(120) },
    });
    expect(qqq).toMatchObject({ symbol: 'QQQ', zone: 'top', amount: 100_000, fromHolding: false, upPnl: 0 });
    expect(qqq.downPnl).toBeCloseTo(-29_166.67, 1);
    expect(qqq.title).toContain('不能买');
    expect(aaa).toMatchObject({ symbol: 'AAA', amount: 50_000, fromHolding: true });
  });
  it('通道下方：涨回 +1 能赚多少；可以切成都按 10 万算', () => {
    const rows = buyTrials({ holdings: [row('AAA', 5_000, 80)], alerts: { AAA: alert(80) }, amountMode: 'fixed' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ zone: 'bottom', amount: 100_000, downPnl: 0 });
    expect(rows[0].upPnl).toBeCloseTo(37_500);
    expect(rows[0].title).toContain('可以按阶梯买');
    const blocked = buyTrials({ holdings: [row('AAA', 5_000, 80)], alerts: { AAA: alert(80) }, blocked: true });
    expect(blocked[0].title).toContain('债券报警先别买');
  });
});
