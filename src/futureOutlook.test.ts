import { describe, expect, it } from 'vitest';
import { bsPrice, buyTrials, costVerdict, yearsToReach, channelGeometry, impliedVol, optionOutlook, portfolioOutlook } from './futureOutlook';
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

describe('期权：半年后单独算', () => {
  const now = new Date('2026-12-14T00:00:00Z');
  // 假数据：标的 80，行权价 100 的一年期 call，波动率 40%
  const premium = bsPrice('call', 80, 100, 1.0, 0.4);
  const call = (expiration = '2027-12-14') => row('AAA 271217C100', premium * 100 * 2, premium, {
    assetType: 'option', shares: 2,
    option: { underlying: 'AAA', optionType: 'call', strike: 100, expiration, contractMultiplier: 100, delta: 0.4, theta: null, gamma: null, vega: null, impliedVolatility: 0.55, underlyingPrice: 80 },
  });

  it('反推波动率：从期权价格回到 40%', () => {
    expect(impliedVol('call', premium, 80, 100, 1.0)).toBeCloseTo(0.4, 3);
  });

  it('半年后：不动会折损，涨回 +1 赚，跌回下沿亏得更多', () => {
    const out = optionOutlook({ holdings: [call()], alerts: { AAA: alert(80) }, now });
    const [o] = out.rows;
    expect(o.vol).toBeCloseTo(0.4, 2);
    expect(o.daysLeftAfter).toBeGreaterThan(170);
    // 半年后原地不动 = 只剩时间价值的一部分
    expect(o.flat).toBeLessThan(o.value * 0.75);
    expect(o.flat).toBeCloseTo(bsPrice('call', 80, 100, 0.5, 0.4) * 200, -1);
    // 80 → 110
    expect(o.up).toBeCloseTo(bsPrice('call', 110, 100, 0.5, 0.4) * 200, -1);
    expect(o.up).toBeGreaterThan(o.value * 2);
    // 已经在下沿下面：按不动算
    expect(o.down).toBeCloseTo(o.flat, 6);
  });

  it('半年内到期：按到期内在价值算；缺通道的单独列出来', () => {
    const out = optionOutlook({ holdings: [call('2027-03-19'), row('BBB 270619C10', 500, 5, { assetType: 'option', shares: 1, option: { underlying: 'BBB', optionType: 'call', strike: 10, expiration: '2027-06-19', contractMultiplier: 100, delta: null, theta: null, gamma: null, vega: null, impliedVolatility: 0.5, underlyingPrice: 12 } })], alerts: { AAA: alert(80) }, now });
    expect(out.rows[0]).toMatchObject({ daysLeftAfter: 0, flat: 0, up: 2_000 });
    expect(out.skipped).toEqual(['BBB 270619C10']);
  });

  it('总资产里：正股和期权分开记，期权按半年后算', () => {
    const outlook = portfolioOutlook({ holdings: [row('AAA', 10_000, 80), call()], alerts: { AAA: alert(80) }, totalAssets: 20_000, now })!;
    expect(outlook.stocks.up).toBeCloseTo(3_750);
    expect(outlook.options.rows).toHaveLength(1);
    expect(outlook.up.pnl).toBeCloseTo(3_750 + outlook.options.up - outlook.options.value);
    expect(outlook.families.map((f) => f.symbol)).toEqual(['AAA']);
  });
});

describe('期权：涨回 +1 能不能回本', () => {
  const now = new Date('2026-12-14T00:00:00Z');
  // 假数据：标的 80，+1 线 110；行权价 150 的一年期 call，现在 2 美元一股，当初按 3.87 美元买的
  const far = row('AAA 271217C150', 2 * 100 * 3, 2, {
    assetType: 'option', shares: 3,
    option: { underlying: 'AAA', optionType: 'call', strike: 150, expiration: '2027-12-17', contractMultiplier: 100, delta: 0.1, theta: null, gamma: null, vega: null, impliedVolatility: 0.5, underlyingPrice: 80 },
  });
  it('+1 线还没到行权价：半年后回到 +1 也回不了本，给出回本价', () => {
    const [o] = optionOutlook({ holdings: [{ ...far, cost: 1_160, costKnown: true }], alerts: { AAA: alert(80) }, now }).rows;
    expect(o.underlyingAtPlusOne).toBeCloseTo(110);
    expect(o.strike).toBe(150);
    expect(o.upBelowCost).toBe(true);
    expect(o.breakEven).toBeGreaterThan(110);
    // 回本线在 +1 上面；那条线的价格 = 均线 100 + Z × σ 10，时间按距离多算
    expect(o.breakEvenZ).toBeGreaterThan(1);
    expect(o.breakEven).toBeCloseTo(100 + 10 * o.breakEvenZ!, 6);
    const years = 0.5 * (o.breakEvenZ! + 2) / 3;
    const left = (Date.parse('2027-12-17T20:00:00Z') - now.getTime()) / (365.25 * 86_400_000) - years;
    expect(bsPrice('call', o.breakEven!, 150, left, o.vol) * 300).toBeCloseTo(1_160, -1);
    // 买得太贵：线再高也等不到回本
    expect(optionOutlook({ holdings: [{ ...far, cost: 1_800, costKnown: true }], alerts: { AAA: alert(80) }, now }).rows[0]).toMatchObject({ breakEvenZ: null, upBelowCost: true });
  });
  it('成本读不到：不判断回本', () => {
    const [o] = optionOutlook({ holdings: [{ ...far, cost: 0, costKnown: false }], alerts: { AAA: alert(80) }, now }).rows;
    expect(o).toMatchObject({ cost: null, breakEven: null, upBelowCost: false });
  });
});

describe('对成本：赚、只回本、还亏', () => {
  it('±3% 以内算只回本', () => {
    expect(costVerdict(110, 100)).toBe('gain');
    expect(costVerdict(102, 100)).toBe('even');
    expect(costVerdict(90, 100)).toBe('loss');
  });
  it('成本价比 +1 线还高 = 买贵了，涨回 +1 也是亏', () => {
    // 假数据：成本 120 一股，现在 80，+1 线 110
    const holding = { ...row('AAA', 8_000, 80), cost: 12_000, costKnown: true };
    const outlook = portfolioOutlook({ holdings: [holding], alerts: { AAA: alert(80) }, totalAssets: 8_000 })!;
    const [f] = outlook.families;
    expect(f.costPrice).toBeCloseTo(120);
    expect(f.boughtHigh).toBe(true);
    expect(costVerdict(f.value + f.upPnl, f.cost!)).toBe('loss');
  });
});

describe('切换涨回到哪条线：0.5 / 0.8 / 1 / 1.3', () => {
  const now = new Date('2026-12-14T00:00:00Z');
  it('时间跟着距离走：从 Z −2 涨到 +1 是半年，+0.5 早一点，+1.3 晚一点', () => {
    expect(yearsToReach(-2, 1)).toBeCloseTo(0.5);
    expect(yearsToReach(-2, 0.5)).toBeCloseTo(0.5 * 2.5 / 3);
    expect(yearsToReach(-2, 1.3)).toBeCloseTo(0.5 * 3.3 / 3);
    expect(yearsToReach(0.9, 1)).toBeCloseTo(0.5);
    expect(yearsToReach(1.2, 1.3)).toBeCloseTo(0.5);
    expect(yearsToReach(-0.1, 0)).toBeCloseTo(1 / 12);
  });
  it('期权四条线都列出来：线越高值越多；所选的线决定「涨回」那一栏', () => {
    const premium = bsPrice('call', 80, 100, 1.0, 0.4);
    const opt = row('AAA 271217C100', premium * 200, premium, {
      assetType: 'option', shares: 2,
      option: { underlying: 'AAA', optionType: 'call', strike: 100, expiration: '2027-12-14', contractMultiplier: 100, delta: 0.4, theta: null, gamma: null, vega: null, impliedVolatility: 0.4, underlyingPrice: 80 },
    });
    const [o] = optionOutlook({ holdings: [opt], alerts: { AAA: alert(80) }, now, targetZ: 0.5 }).rows;
    expect(o.ladder.map((step) => step.z)).toEqual([0, 0.5, 0.8, 1, 1.3]);
    expect(o.ladder.map((step) => +step.underlying.toFixed(2))).toEqual([100, 105, 108, 110, 113]);
    // 回到 0 线（均线）：从 Z −2 算，时间 = 半年 × 2/3
    expect(o.ladder[0].years).toBeCloseTo(0.5 * 2 / 3);
    expect(o.ladder[0].value).toBeLessThan(o.ladder[4].value);
    expect(o.up).toBeCloseTo(o.ladder[1].value);
    expect(o.upMonth).toBe('2027-05');
    const outlook = portfolioOutlook({ holdings: [row('AAA', 10_000, 80)], alerts: { AAA: alert(80) }, totalAssets: 10_000, targetZ: 0.5 })!;
    // 80 → 105 = +31.25%
    expect(outlook.stocks.up).toBeCloseTo(3_125);
    expect(buyTrials({ holdings: [], alerts: { QQQ: alert(80) }, targetZ: 0.8 })[0].title).toContain('涨回 +0.8 线');
    expect(buyTrials({ holdings: [], alerts: { QQQ: alert(80) }, targetZ: 0 })[0].title).toContain('涨回 0 线');
  });
});

describe('期权极端情况：哪条线都要半年起步', () => {
  it('近的线也按至少半年算；+1.3 本来就超过半年的不变', () => {
    expect(yearsToReach(-2, 0, 0.5, 'slow')).toBeCloseTo(0.5);
    expect(yearsToReach(-2, 0.5, 0.5, 'slow')).toBeCloseTo(0.5);
    expect(yearsToReach(-2, 1.3, 0.5, 'slow')).toBeCloseTo(0.5 * 3.3 / 3);
  });
  it('回得慢，期权到同一条线时值得更少', () => {
    const now = new Date('2026-12-14T00:00:00Z');
    const premium = bsPrice('call', 80, 100, 1.0, 0.4);
    const opt = row('AAA 271217C100', premium * 200, premium, {
      assetType: 'option', shares: 2,
      option: { underlying: 'AAA', optionType: 'call', strike: 100, expiration: '2027-12-14', contractMultiplier: 100, delta: 0.4, theta: null, gamma: null, vega: null, impliedVolatility: 0.4, underlyingPrice: 80 },
    });
    const normal = optionOutlook({ holdings: [opt], alerts: { AAA: alert(80) }, now, targetZ: 0 }).rows[0];
    const slow = optionOutlook({ holdings: [opt], alerts: { AAA: alert(80) }, now, targetZ: 0, timing: 'slow' }).rows[0];
    expect(slow.up).toBeLessThan(normal.up);
    expect(slow.upMonth).toBe('2027-06');
  });
});
