import { describe, expect, it } from 'vitest';
import { bsPrice, buyTrials, costVerdict, yearsToReach, channelGeometry, driftGeometry, geometryFromBar, historicalVol, linesAt, impliedVol, lineTrial, optionOutlook, optionTrial, portfolioOutlook, type OptionTrial } from './futureOutlook';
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
  it('TQQQ 这种通道看自己的杠杆 ETF：也有成本价、线价', () => {
    const outlook = portfolioOutlook({
      holdings: [row('TQQQ', 9_000, 90, { assetType: 'leveraged_etf', shares: 100 })],
      alerts: { TQQQ: alert(80) },
      totalAssets: 9_000,
      targetZ: 0.8,
    })!;
    expect(outlook.families[0]).toMatchObject({ symbol: 'TQQQ', costPrice: 90, plusOne: 108, lower: 85 });
  });
  it('买入试算也写成本价；没持有的是 null', () => {
    const trials = buyTrials({ holdings: [row('TQQQ', 9_000, 90, { assetType: 'leveraged_etf', shares: 100 })], alerts: { TQQQ: alert(80), QQQ: alert(95) } });
    expect(trials.find((t) => t.symbol === 'TQQQ')?.costPrice).toBe(90);
    expect(trials.find((t) => t.symbol === 'QQQ')?.costPrice).toBeNull();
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

describe('期权试算（还没买的）', () => {
  // 假数据：标的 80（Z −2），一年期 100C
  const now = new Date('2026-12-14T00:00:00Z');
  const g = channelGeometry(alert(80))!;
  const years = (Date.parse('2027-12-14T20:00:00Z') - now.getTime()) / (365.25 * 86_400_000);
  const premium = bsPrice('call', 80, 100, years, 0.4);
  const ok = (result: ReturnType<typeof optionTrial>) => { expect(result.ok).toBe(true); return result as OptionTrial; };

  it('填了权利金：反推波动率，按各条线算期权值多少、赚亏和盈亏比', () => {
    const t = ok(optionTrial({ geometry: g, optionType: 'call', strike: 100, expiry: '2027-12-14', premium, contracts: 2, now }));
    expect(t.vol).toBeCloseTo(0.4, 3);
    expect(t.cost).toBeCloseTo(premium * 200);
    expect(t.premiumEstimated).toBe(false);
    expect(t.zone).toBe('bottom');
    // 涨回 +1 = 110，半年；已在下沿下面 → 坏情况再跌 1σ = 70，半年
    expect(t.target.underlying).toBeCloseTo(110);
    expect(t.target.years).toBeCloseTo(0.5);
    expect(t.target.value).toBeCloseTo(bsPrice('call', 110, 100, years - 0.5, t.vol) * 200, 0);
    expect(t.down.underlying).toBeCloseTo(70);
    expect(t.down.pnl).toBeLessThan(0);
    expect(t.ratio).toBeCloseTo(t.target.pnl / -t.down.pnl);
    expect(t.rows.map((r) => r.key)).toEqual(['down', 'flat', 'z0', 'z0.5', 'z0.8', 'z1', 'z1.3']);
    expect(t.expiryBreakEven).toBeCloseTo(100 + premium);
  });
  it('已经跌破下沿：坏情况改成再跌 1σ（不是「跌回下沿」）', () => {
    const t = ok(optionTrial({ geometry: g, optionType: 'call', strike: 100, expiry: '2027-12-14', premium, now }));
    // 标的 80 在下沿 85 下面 → 再跌 1σ = 70
    expect(t.down.label).toBe('再跌 1σ');
    expect(t.down.underlying).toBeCloseTo(70);
    const above = ok(optionTrial({ geometry: channelGeometry(alert(95))!, optionType: 'call', strike: 100, expiry: '2027-12-14', histVol: 0.4, now }));
    expect(above.down.label).toBe('跌回下沿');
    expect(above.down.underlying).toBeCloseTo(85);
  });
  it('回本线：到那条线时期权值刚好等于成本', () => {
    const t = ok(optionTrial({ geometry: g, optionType: 'call', strike: 100, expiry: '2027-12-14', premium, now }));
    expect(t.breakEvenZ).not.toBeNull();
    const at = ok(optionTrial({ geometry: g, optionType: 'call', strike: 100, expiry: '2027-12-14', premium, now, targetZ: t.breakEvenZ! }));
    expect(at.target.value).toBeCloseTo(t.cost, 0);
  });
  it('没填权利金：用历史波动估，标成估算', () => {
    const t = ok(optionTrial({ geometry: g, optionType: 'call', strike: 100, expiry: '2027-12-14', histVol: 0.4, now }));
    expect(t.premiumEstimated).toBe(true);
    expect(t.premium).toBeCloseTo(premium);
  });
  it('输错了给原因', () => {
    expect(optionTrial({ geometry: g, optionType: 'call', strike: 100, expiry: '2026-01-01', premium: 5, now }).ok).toBe(false);
    expect(optionTrial({ geometry: g, optionType: 'call', strike: 50, expiry: '2027-12-14', premium: 10, now }).ok).toBe(false);
    expect(optionTrial({ geometry: g, optionType: 'call', strike: 100, expiry: '2027-12-14', now }).ok).toBe(false);
  });
  it('历史波动：每天 ±1% 来回 ≈ 年化 16%', () => {
    const closes = Array.from({ length: 253 }, (_, i) => (i % 2 ? 101 : 100));
    expect(historicalVol(closes)).toBeCloseTo(Math.log(1.01) * Math.sqrt(252), 2);
    expect(historicalVol([1, 2, 3])).toBeNull();
  });
});

describe('常驻嘉宾：现在买，涨到上面的线赚多少、跌到下面的线亏多少', () => {
  // 假数据：均线 100、σ 10，现价 90（Z −1）
  const g = channelGeometry(alert(90))!;
  it('涨到 0 线 = 100、跌到 −3 线 = 70', () => {
    const t = lineTrial(g, { amount: 10_000, upZ: 0, downZ: -3 });
    expect(t.upPrice).toBeCloseTo(100);
    expect(t.downPrice).toBeCloseTo(70);
    expect(t.upPnl).toBeCloseTo(10_000 * (100 / 90 - 1));
    expect(t.downPnl).toBeCloseTo(10_000 * (70 / 90 - 1));
    expect(t.ratio).toBeCloseTo(t.upPnl / -t.downPnl);
    expect(t.zone).toBe('middle');
  });
  it('已经在上面那条线之上：赚 0，没有盈亏比', () => {
    const t = lineTrial(channelGeometry(alert(112))!, { amount: 10_000, upZ: 1, downZ: -1.5 });
    expect(t.upPnl).toBe(0);
    expect(t.ratio).toBeNull();
    expect(t.zone).toBe('top');
  });
  it('用实时价覆盖收盘价', () => {
    expect(lineTrial(g, { amount: 1, upZ: 0, downZ: -1.5, spot: 80 }).z).toBeCloseTo(-2);
  });
});

describe('最后一根 K 线 → 通道', () => {
  it('均线 = ma200、σ = std200，盘中价当现价', () => {
    const g = geometryFromBar({ date: '2026-01-02', close: 90, ma200: 100, std200: 10 })!;
    expect(g.z).toBeCloseTo(-1);
    expect(g.lower).toBeCloseTo(85);
    expect(geometryFromBar({ date: 'x', close: 90, ma200: null, std200: 10 })).toBeNull();
  });
});

describe('按斜率推算线的位置', () => {
  const g = geometryFromBar({ date: '2026-01-02', close: 80, ma200: 100, std200: 10 })!; // Z −2
  it('均线按年化斜率线性挪，σ 不变', () => {
    const d = driftGeometry(g, -20, 0.5); // 半年 −10%
    expect(d.mid).toBeCloseTo(90);
    expect(d.lower).toBeCloseTo(75);
    expect(d.sigma).toBe(10);
    expect(driftGeometry(g, null, 0.5)).toBe(g);
    expect(driftGeometry(g, -500, 1).mid).toBeCloseTo(20); // 最多挪掉 80%
  });
  it('涨到 0 线：Z −2 → 0 用 1/3 年；跌回下沿按半年', () => {
    const lines = linesAt(g, { mode: 'slope', slopePct: -30, targetZ: 0 });
    expect(lines.upYears).toBeCloseTo(0.5 * 2 / 3);
    expect(lines.up.mid).toBeCloseTo(100 * (1 - 0.3 * lines.upYears!));
    expect(lines.down.lower).toBeCloseTo(85 - 15);
    expect(linesAt(g, { mode: 'fixed', slopePct: -30, targetZ: 0 }).up).toBe(g);
  });
  it('常驻嘉宾：斜率负的，0 线更低，赚得更少', () => {
    const fixed = lineTrial(g, { amount: 10_000, upZ: 0, downZ: -3 });
    const slope = lineTrial(g, { amount: 10_000, upZ: 0, downZ: -3, lineMode: 'slope', slopePct: -30 });
    expect(slope.upPrice).toBeLessThan(fixed.upPrice);
    expect(slope.upPnl).toBeLessThan(fixed.upPnl);
  });
});
