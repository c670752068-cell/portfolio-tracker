// 未来预期（用户 2026-12-14 要求）：
//   1. 总资产预期：没到 +1 线的持仓都涨回各自通道的 +1 线（Z = +1），总资产会变成多少；
//      反过来，还在通道下沿上面的都跌回下沿（Z = −1.5），总资产会变成多少。
//   2. 买入试算：现在买，之后涨回 +1 能赚多少、跌回下沿会亏多少。
//      按这只的当前持仓金额算；没持有就按 10 万美金算。通道上方（Z ≥ +1）买 = 手欠，标红。
// 通道 = 200 日均线 ± 1.5σ（deploy/ma-slope-query.mjs），所以 均线 = (上沿 + 下沿) / 2，σ = (上沿 − 下沿) / 3。
// 期权（用户 2026-12-14）：单独列。按「半年后」算——半年后标的到了 +1 线 / 下沿 / 原地不动，期权值多少。
//   用 Black-Scholes 重新定价：波动率从现在的期权价格反推（反推不出来用券商给的 IV），利率 4%，
//   剩余时间 = 到期日 − 半年；不到半年就到期的，按到期那天的内在价值算。时间损耗就在这里面，不是拍的平均值。
// 涨回到哪条线可以切（用户 2026-12-14）：0（回到均线 = 正常）/ +0.5 / +0.8 / +1 / +1.3。期权的时间跟着距离走：从现在涨到 +1 线按半年算，
//   近的线按比例更早到（时间损耗少），+1.3 更晚到（损耗多）；最少按 1 个月。下沿、原地不动仍按半年。
// 只是假设：均线和 σ 按今天不动算，真实走势会变；波动率按现在不变算。
import { leverageFactorForSymbol, leverageUnderlyingForSymbol } from './leverageMap';
import { listScenarioFamilies, scenarioFamilyFor, simulateScenario } from './scenario';
import type { HoldingMetric, QuantChannelAlert } from './types';

export const OUTLOOK_RULES = {
  /** 涨回到哪：默认 Z = +1；可以切这几条线 */
  upZ: 1,
  /** 0 = 回到 200 日均线（正常位置）；崩盘时一般是在 −1.5（通道下沿）下面买的 */
  zLevels: [0, 0.5, 0.8, 1, 1.3],
  /** 期权最少按多久到（年） */
  minYears: 1 / 12,
  /** 期权：从现在涨到 +1 线按多久算（年）；下沿 / 原地不动也按这么久 */
  optionHorizonYears: 0.5,
  /** 无风险利率 */
  riskFree: 0.04,
  /** 没持有时按多少钱算买入（美元） */
  defaultAmount: 100_000,
  /** Z ≥ 这个 = 通道上方，买入算手欠 */
  topZ: 1,
  /** 默认一直显示的指数 */
  indexes: ['QQQ', 'SPY'],
} as const;

export interface ChannelGeometry {
  close: number;
  z: number;
  mid: number;
  sigma: number;
  /** 通道下沿（Z = −1.5） */
  lower: number;
  /** +1 线 */
  plusOne: number;
  asOf: string | null;
}

export function channelGeometry(alert: QuantChannelAlert | null | undefined, upZ: number = OUTLOOK_RULES.upZ): ChannelGeometry | null {
  if (!alert?.available) return null;
  const lower = alert.lower_band;
  const upper = alert.upper_band;
  const close = alert.close;
  if (!isPositive(lower) || !isPositive(upper) || !isPositive(close) || upper <= lower) return null;
  const b = isPositive(alert.boundary_sigma) ? alert.boundary_sigma : 1.5;
  const mid = (lower + upper) / 2;
  const sigma = (upper - lower) / (2 * b);
  const z = Number.isFinite(alert.z_score) ? alert.z_score! : (close - mid) / sigma;
  return { close, z, mid, sigma, lower, plusOne: mid + upZ * sigma, asOf: alert.as_of ?? null };
}

export interface OutlookFamily {
  symbol: string;
  z: number;
  spot: number;
  plusOne: number;
  lower: number;
  /** 这一组持仓（正股 + 杠杆 ETF + 期权）现在的市值 */
  value: number;
  /** 涨回 +1：已经在 +1 上面的按不变算 */
  upPnl: number;
  /** 跌回下沿：已经在下沿下面的按不变算 */
  downPnl: number;
  /** 买入成本合计；有一笔读不到成本就是 null */
  cost: number | null;
  /** 这只自己的平均成本价（只有直接持有这只时才有；杠杆 ETF 通道看自己的也算） */
  costPrice: number | null;
  /** 成本价比 +1 线还高：涨回 +1 也是亏 */
  boughtHigh: boolean;
}

/** 对成本：赚 / 只回本（±3% 以内）/ 还亏 */
export type CostVerdict = 'gain' | 'even' | 'loss';
export const EVEN_BAND_PCT = 3;
export function costVerdict(valueAfter: number, cost: number): CostVerdict {
  const pct = (valueAfter / cost - 1) * 100;
  return pct > EVEN_BAND_PCT ? 'gain' : pct < -EVEN_BAND_PCT ? 'loss' : 'even';
}

export interface OutlookCase { pnl: number; total: number; pct: number }

export interface OptionOutlookRow {
  id: string;
  symbol: string;
  family: string;
  label: string;
  value: number;
  /** 半年后标的不动：期权值多少 */
  flat: number;
  /** 半年后标的到 +1 线（已在上面按不动） */
  up: number;
  /** 半年后标的到下沿（已在下面按不动） */
  down: number;
  /** 半年后时还剩多少天到期；0 = 半年内就到期 */
  daysLeftAfter: number;
  vol: number;
  optionType: 'call' | 'put';
  strike: number;
  /** 期权标的（TQQQ 期权就是 TQQQ）现在的价格、+1 线时的价格 */
  underlying: string;
  underlyingNow: number;
  underlyingAtPlusOne: number;
  /** 涨到所选的线要多久（年）、大约哪个月 */
  upYears: number;
  upMonth: string;
  /** 四条线各自：多久到、标的多少、期权值多少 */
  ladder: { z: number; years: number; month: string; underlying: number; value: number }[];
  /** 买入成本；读不到为 null */
  cost: number | null;
  /** 涨到哪条线（Z）才回本（时间也按距离算）；Z 4 以内到不了为 null */
  breakEvenZ: number | null;
  /** 回本那条线对应的标的价格、大约哪个月 */
  breakEven: number | null;
  breakEvenMonth: string | null;
  /** 涨到所选的线，期权还是低于买入成本 */
  upBelowCost: boolean;
  /** 每股成本（期权权利金） */
  costPerShare: number | null;
  /** 张数 × 每张股数：期权总价 ÷ 这个 = 每股价格 */
  units: number;
}

export interface OptionOutlook {
  rows: OptionOutlookRow[];
  /** 读得到成本的期权的成本合计；全都读不到为 null */
  cost: number | null;
  value: number;
  flat: number;
  up: number;
  down: number;
  /** 缺行权价 / 到期日 / 通道，算不了 */
  skipped: string[];
}

export interface PortfolioOutlook {
  totalAssets: number;
  /** 正股 + ETF（期权在 options 里单独算，半年后） */
  up: OutlookCase;
  down: OutlookCase;
  stocks: { up: number; down: number };
  options: OptionOutlook;
  families: OutlookFamily[];
  /** 读不到通道的持仓（现金类、港股等），按不变算 */
  missing: string[];
  /** 期权缺 Delta 等算不了的 */
  excluded: string[];
}

// 线的位置（用户 2026-12-18）：0 线 = 200 日均线，每天都在变。
//   fixed = 按今天不动算；slope = 按 200 日均线的年化斜率推算到「大约涨到那条线的时候」再算。
//   时间：涨到所选线用 yearsToReach（+1 线半年、近的线早到）；跌回下沿 / 别的下方线按半年。
//   均线按斜率线性挪（最多挪掉 80%），σ 不变。只是假设斜率不变的推算。
export type LineMode = 'fixed' | 'slope';

export function driftGeometry(geometry: ChannelGeometry, slopePct: number | null | undefined, years: number, upZ: number = OUTLOOK_RULES.upZ): ChannelGeometry {
  if (typeof slopePct !== 'number' || !Number.isFinite(slopePct) || !(years > 0)) return geometry;
  const mid = geometry.mid * Math.max(0.2, 1 + slopePct / 100 * years);
  const shift = mid - geometry.mid;
  return { ...geometry, mid, lower: geometry.lower + shift, plusOne: mid + upZ * geometry.sigma };
}

/** 涨到所选线时 / 跌回下沿时的通道（fixed 模式两个都是今天的） */
export function linesAt(geometry: ChannelGeometry, input: { mode?: LineMode; slopePct?: number | null; targetZ: number; timing?: OptionTiming }): { up: ChannelGeometry; down: ChannelGeometry; upYears: number | null } {
  if (input.mode !== 'slope') return { up: geometry, down: geometry, upYears: null };
  const upYears = yearsToReach(geometry.z, input.targetZ, OUTLOOK_RULES.optionHorizonYears, input.timing);
  return {
    up: driftGeometry(geometry, input.slopePct, upYears, input.targetZ),
    down: driftGeometry(geometry, input.slopePct, OUTLOOK_RULES.optionHorizonYears, input.targetZ),
    upYears,
  };
}

export function portfolioOutlook(input: {
  holdings: HoldingMetric[];
  alerts: Record<string, QuantChannelAlert> | null | undefined;
  totalAssets: number;
  now?: Date;
  targetZ?: number;
  timing?: OptionTiming;
  /** 每只的 200 日均线年化斜率（%），按斜率推算时用 */
  slopes?: Record<string, number | null | undefined>;
  lineMode?: LineMode;
}): PortfolioOutlook | null {
  const { alerts, totalAssets } = input;
  const targetZ = input.targetZ ?? OUTLOOK_RULES.upZ;
  const holdings = input.holdings.filter((metric) => metric.holding.assetType !== 'option');
  if (!alerts || !Number.isFinite(totalAssets) || totalAssets <= 0) return null;
  const families: OutlookFamily[] = [];
  const missing: string[] = [];
  const excluded = new Set<string>();
  const spots = new Map(listScenarioFamilies(holdings).map((item) => [item.symbol, item.spot]));
  const allFamilies = new Set(holdings.map((metric) => scenarioFamilyFor(metric.holding)).filter(Boolean));
  for (const family of [...allFamilies].sort()) {
    const value = holdings.filter((metric) => scenarioFamilyFor(metric.holding) === family).reduce((sum, metric) => sum + (Number.isFinite(metric.marketValue) ? metric.marketValue : 0), 0);
    const geometry = channelGeometry(alerts[family], targetZ);
    if (!geometry) {
      if (value > 0) missing.push(family);
      continue;
    }
    const spot = spots.get(family) ?? geometry.close;
    const members = holdings.filter((metric) => scenarioFamilyFor(metric.holding) === family);
    const cost = members.every((metric) => metric.costKnown && metric.cost > 0) ? members.reduce((sum, metric) => sum + metric.cost, 0) : null;
    // 直接持有这只（TQQQ / SOXL / FNGU 这种通道就看自己的杠杆 ETF 也算）才有成本价
    const plain = members.filter((metric) => metric.holding.symbol.trim().toUpperCase() === family);
    const plainShares = plain.reduce((sum, metric) => sum + metric.holding.shares, 0);
    const costPrice = plain.length && plain.every((metric) => metric.costKnown) && plainShares > 0 ? plain.reduce((sum, metric) => sum + metric.cost, 0) / plainShares : null;
    const lines = linesAt(geometry, { mode: input.lineMode, slopePct: input.slopes?.[family], targetZ, timing: input.timing });
    const run = (target: number) => {
      if (target === spot) return 0;
      const result = simulateScenario({ family, holdings, spot, targetPrice: target, days: 0, totalAssets });
      for (const item of result.excluded) excluded.add(item.symbol);
      return result.totalPnl;
    };
    families.push({
      symbol: family, z: geometry.z, spot, plusOne: lines.up.plusOne, lower: lines.down.lower, value,
      upPnl: run(Math.max(spot, lines.up.plusOne)),
      downPnl: run(Math.min(spot, lines.down.lower)),
      cost,
      costPrice,
      boughtHigh: costPrice !== null && costPrice > lines.up.plusOne,
    });
  }
  const options = optionOutlook({ holdings: input.holdings, alerts, now: input.now, targetZ, timing: input.timing, slopes: input.slopes, lineMode: input.lineMode });
  if (!families.length && !options.rows.length) return null;
  const upPnl = families.reduce((sum, row) => sum + row.upPnl, 0);
  const downPnl = families.reduce((sum, row) => sum + row.downPnl, 0);
  const outcome = (pnl: number): OutlookCase => ({ pnl, total: totalAssets + pnl, pct: pnl / totalAssets * 100 });
  families.sort((a, b) => Math.abs(b.upPnl) + Math.abs(b.downPnl) - Math.abs(a.upPnl) - Math.abs(a.downPnl));
  return {
    totalAssets,
    up: outcome(upPnl + options.up - options.value),
    down: outcome(downPnl + options.down - options.value),
    stocks: { up: upPnl, down: downPnl },
    options,
    families, missing, excluded: [...excluded],
  };
}

// ── 期权：半年后重新定价 ──
function normCdf(x: number): number {
  // Abramowitz–Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Black-Scholes 每股价格；T ≤ 0 = 到期，取内在价值 */
export function bsPrice(type: 'call' | 'put', spot: number, strike: number, years: number, vol: number, rate: number = OUTLOOK_RULES.riskFree): number {
  if (years <= 0 || vol <= 0) return Math.max(0, type === 'call' ? spot - strike : strike - spot);
  const sd = vol * Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (rate + vol * vol / 2) * years) / sd;
  const d2 = d1 - sd;
  const disc = strike * Math.exp(-rate * years);
  return type === 'call' ? spot * normCdf(d1) - disc * normCdf(d2) : disc * normCdf(-d2) - spot * normCdf(-d1);
}

/** 从期权价格反推波动率（二分）；反推不出来返回 null */
export function impliedVol(type: 'call' | 'put', price: number, spot: number, strike: number, years: number, rate: number = OUTLOOK_RULES.riskFree): number | null {
  if (!(price > 0) || !(years > 0)) return null;
  let lo = 0.01;
  let hi = 5;
  if (price < bsPrice(type, spot, strike, years, lo, rate) - 1e-6 || price > bsPrice(type, spot, strike, years, hi, rate)) return null;
  for (let i = 0; i < 80; i += 1) {
    const mid = (lo + hi) / 2;
    if (bsPrice(type, spot, strike, years, mid, rate) > price) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

export function optionOutlook(input: {
  holdings: HoldingMetric[];
  alerts: Record<string, QuantChannelAlert> | null | undefined;
  now?: Date;
  horizonYears?: number;
  targetZ?: number;
  timing?: OptionTiming;
  slopes?: Record<string, number | null | undefined>;
  lineMode?: LineMode;
}): OptionOutlook {
  const now = input.now ?? new Date();
  const targetZ = input.targetZ ?? OUTLOOK_RULES.upZ;
  const horizon = input.horizonYears ?? OUTLOOK_RULES.optionHorizonYears;
  const rows: OptionOutlookRow[] = [];
  const skipped: string[] = [];
  for (const metric of input.holdings) {
    const holding = metric.holding;
    const option = holding.option;
    if (holding.assetType !== 'option') continue;
    const value = Number.isFinite(metric.marketValue) ? metric.marketValue : 0;
    const family = scenarioFamilyFor(holding);
    const geometry = channelGeometry(input.alerts?.[family]);
    const expiry = option?.expiration ? Date.parse(`${option.expiration.slice(0, 10)}T20:00:00Z`) : NaN;
    const strike = option?.strike;
    const contracts = holding.shares;
    const multiplier = option?.contractMultiplier || 100;
    if (!option || !geometry || !isPositive(strike) || !Number.isFinite(expiry) || !(contracts > 0) || !(value > 0)) {
      skipped.push(holding.symbol);
      continue;
    }
    const years = Math.max(0, (expiry - now.getTime()) / (365.25 * 86_400_000));
    const optionUnderlying = (option.underlying || holding.symbol).trim().toUpperCase();
    // 杠杆 ETF 的期权（NVDL 期权 → 通道看 NVDA）：标的按倍数跟着走
    const leveraged = leverageUnderlyingForSymbol(optionUnderlying) === family;
    const factor = leveraged ? leverageFactorForSymbol(optionUnderlying) : 1;
    const familySpot = geometry.close;
    const spot = isPositive(option.underlyingPrice) ? option.underlyingPrice : leveraged ? null : familySpot;
    if (!spot) { skipped.push(holding.symbol); continue; }
    const premium = value / (contracts * multiplier);
    const vol = impliedVol(option.optionType, premium, spot, strike, years) ?? (isPositive(option.impliedVolatility) ? option.impliedVolatility : null);
    if (!vol) { skipped.push(holding.symbol); continue; }
    const left = Math.max(0, years - horizon);
    const underlyingAt = (familyTarget: number) => Math.max(0.01, spot * (1 + factor * (familyTarget / familySpot - 1)));
    const valueAt = (familyTarget: number, after: number) => bsPrice(option.optionType, underlyingAt(familyTarget), strike, Math.max(0, years - after), vol) * contracts * multiplier;
    const priceAt = (familyTarget: number) => valueAt(familyTarget, horizon);
    // 涨到 Z 这条线：多久到、期权那时值多少
    const atZ = (z: number) => {
      const after = yearsToReach(geometry.z, z, horizon, input.timing);
      const at = input.lineMode === 'slope' ? driftGeometry(geometry, input.slopes?.[family], after, z) : geometry;
      const familyTarget = Math.max(familySpot, at.mid + z * at.sigma);
      return { z, years: after, month: monthAfter(now, after), underlying: underlyingAt(familyTarget), value: valueAt(familyTarget, after) };
    };
    const cost = metric.costKnown && metric.cost > 0 ? metric.cost : null;
    const target = atZ(targetZ);
    const up = target.value;
    const breakEvenZ = cost === null ? null : solveZ((z) => atZ(z).value - cost, geometry.z);
    const breakEvenAt = breakEvenZ === null ? null : atZ(breakEvenZ);
    rows.push({
      id: holding.id,
      symbol: holding.symbol,
      family,
      label: `${optionUnderlying} ${option.expiration!.slice(0, 7)} ${strike}${option.optionType === 'call' ? 'C' : 'P'}`,
      value,
      flat: priceAt(familySpot),
      up,
      down: priceAt(Math.min(familySpot, (input.lineMode === 'slope' ? driftGeometry(geometry, input.slopes?.[family], horizon) : geometry).lower)),
      daysLeftAfter: Math.round(left * 365.25),
      upYears: target.years,
      upMonth: target.month,
      ladder: OUTLOOK_RULES.zLevels.map(atZ),
      vol,
      optionType: option.optionType,
      strike,
      underlying: optionUnderlying,
      underlyingNow: spot,
      underlyingAtPlusOne: target.underlying,
      cost,
      breakEvenZ,
      breakEven: breakEvenAt?.underlying ?? null,
      breakEvenMonth: breakEvenAt?.month ?? null,
      upBelowCost: cost !== null && up < cost,
      costPerShare: cost === null ? null : cost / (contracts * multiplier),
      units: contracts * multiplier,
    });
  }
  const sum = (key: 'value' | 'flat' | 'up' | 'down') => rows.reduce((total, row) => total + row[key], 0);
  const cost = rows.length && rows.every((row) => row.cost !== null) ? rows.reduce((total, row) => total + row.cost!, 0) : null;
  return { rows, cost, value: sum('value'), flat: sum('flat'), up: sum('up'), down: sum('down'), skipped };
}

export type BuyZone = 'top' | 'middle' | 'bottom';

export interface BuyTrial {
  symbol: string;
  zone: BuyZone;
  z: number;
  spot: number;
  plusOne: number;
  lower: number;
  amount: number;
  /** true = 按当前持仓金额算；false = 没持有，按 10 万算 */
  fromHolding: boolean;
  /** 自己持有的平均成本价；没持有 / 读不到成本为 null */
  costPrice: number | null;
  /** 涨回 +1 能赚（spot 已在 +1 上面为 0） */
  upPnl: number;
  upPct: number;
  /** 跌回下沿会亏（spot 已在下沿下面为 0），负数 */
  downPnl: number;
  downPct: number;
  title: string;
}

/** 买入试算：指数（QQQ / SPY）+ 持有的、读得到通道的代码 */
export function buyTrials(input: {
  holdings: HoldingMetric[];
  alerts: Record<string, QuantChannelAlert> | null | undefined;
  amountMode?: 'holding' | 'fixed';
  fixedAmount?: number;
  /** 债券报警（fedWatch.smartMoneyBlock）：通道下方也先别买 */
  blocked?: boolean;
  targetZ?: number;
  slopes?: Record<string, number | null | undefined>;
  lineMode?: LineMode;
}): BuyTrial[] {
  const { holdings, alerts } = input;
  const line = zLabel(input.targetZ ?? OUTLOOK_RULES.upZ);
  if (!alerts) return [];
  const fixed = isPositive(input.fixedAmount) ? input.fixedAmount : OUTLOOK_RULES.defaultAmount;
  const held = new Map<string, { value: number; price: number; cost: number; shares: number; costKnown: boolean }>();
  for (const metric of holdings) {
    const holding = metric.holding;
    if (holding.assetType === 'option' || holding.cashEquivalent) continue;
    const symbol = holding.symbol.trim().toUpperCase();
    const prev = held.get(symbol) ?? { value: 0, price: 0, cost: 0, shares: 0, costKnown: true };
    held.set(symbol, {
      value: prev.value + (Number.isFinite(metric.marketValue) ? metric.marketValue : 0),
      price: holding.currentPrice > 0 ? holding.currentPrice : prev.price,
      cost: prev.cost + (metric.costKnown ? metric.cost : 0),
      shares: prev.shares + holding.shares,
      costKnown: prev.costKnown && metric.costKnown && metric.cost > 0,
    });
  }
  const symbols = [...OUTLOOK_RULES.indexes, ...[...held.keys()].filter((s) => !(OUTLOOK_RULES.indexes as readonly string[]).includes(s)).sort()];
  const rows: BuyTrial[] = [];
  for (const symbol of symbols) {
    const today = channelGeometry(alerts[symbol], input.targetZ);
    if (!today) continue;
    const lines = linesAt(today, { mode: input.lineMode, slopePct: input.slopes?.[symbol], targetZ: input.targetZ ?? OUTLOOK_RULES.upZ });
    const geometry = { ...today, plusOne: lines.up.plusOne, lower: lines.down.lower };
    const mine = held.get(symbol);
    const fromHolding = input.amountMode !== 'fixed' && Boolean(mine && mine.value > 0);
    const amount = fromHolding ? mine!.value : fixed;
    const spot = mine && mine.price > 0 ? mine.price : geometry.close;
    const upPct = spot < geometry.plusOne ? (geometry.plusOne / spot - 1) * 100 : 0;
    const downPct = spot > geometry.lower ? (geometry.lower / spot - 1) * 100 : 0;
    const zone: BuyZone = geometry.z >= OUTLOOK_RULES.topZ ? 'top' : geometry.z <= -1.5 ? 'bottom' : 'middle';
    const upPnl = amount * upPct / 100;
    const downPnl = amount * downPct / 100;
    const k = (v: number) => `$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;
    const title = zone === 'top'
      ? `通道上方，不能买：现在买 ${k(amount)}，跌回下沿会亏 ${k(downPnl)}（${downPct.toFixed(0)}%）`
      : zone === 'bottom' && input.blocked
        ? `通道下方，但债券报警先别买：等报警解除再买 ${k(amount)}，涨回 ${line} 线能赚 ${k(upPnl)}（+${upPct.toFixed(0)}%）`
        : zone === 'bottom'
        ? `通道下方，可以按阶梯买：现在买 ${k(amount)}，涨回 ${line} 线能赚 ${k(upPnl)}（+${upPct.toFixed(0)}%）`
        : `通道中间：现在买 ${k(amount)}，涨回 ${line} 赚 ${k(upPnl)}，跌回下沿亏 ${k(downPnl)}`;
    const costPrice = mine && mine.costKnown && mine.shares > 0 ? mine.cost / mine.shares : null;
    rows.push({ symbol, zone, z: geometry.z, spot, plusOne: geometry.plusOne, lower: geometry.lower, amount, fromHolding, costPrice, upPnl, upPct, downPnl, downPct, title });
  }
  return rows;
}

function isPositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** 从现在的 Z 涨到 zTarget 要多久：涨到 +1 按 horizon（半年），按距离比例；最少 1 个月。已经在上面 / 现在就在 +1 上面 → horizon */
export function yearsToReach(zNow: number, zTarget: number, horizon: number = OUTLOOK_RULES.optionHorizonYears, timing: OptionTiming = 'normal'): number {
  if (zTarget <= zNow || zNow >= OUTLOOK_RULES.upZ) return horizon;
  const years = Math.max(OUTLOOK_RULES.minYears, horizon * (zTarget - zNow) / (OUTLOOK_RULES.upZ - zNow));
  // 极端（用户 2026-12-14）：回得慢，哪条线都要半年起步
  return timing === 'slow' ? Math.max(horizon, years) : years;
}

/** 期权时间：normal = 按距离（近的线早到）；slow = 极端，哪条线都至少半年才到 */
export type OptionTiming = 'normal' | 'slow';

function monthAfter(now: Date, years: number): string {
  return new Date(now.getTime() + years * 365.25 * 86_400_000).toISOString().slice(0, 7);
}

/** 涨到哪条线（Z）期权才值回成本；gap(z) = 期权值 − 成本。
 *  线越高要等越久，快到期时期权反而会掉价（不是单调的），所以从现在的 Z 往上一格一格找第一条回本的线，再细化。Z 3 以内到不了返回 null */
function solveZ(gap: (z: number) => number, zNow: number): number | null {
  const step = 0.05;
  let prev = zNow;
  if (gap(prev) >= 0) return prev;
  for (let z = zNow + step; z <= 3 + 1e-9; z += step) {
    if (gap(z) >= 0) {
      let lo = prev;
      let hi = z;
      for (let i = 0; i < 40; i += 1) {
        const mid = (lo + hi) / 2;
        if (gap(mid) >= 0) hi = mid; else lo = mid;
      }
      return hi;
    }
    prev = z;
  }
  return null;
}

/** 线的名字：0 → 「0」，0.8 → 「+0.8」 */
export function zLabel(z: number): string {
  return z === 0 ? '0' : `${z > 0 ? '+' : '−'}${Math.abs(z)}`;
}

// 常驻嘉宾（用户 2026-12-17）：TQQQ、QQQ、七姊妹一直显示——现在买进去，涨到上面某条线（0 / +0.5 …）赚多少，
//   跌到下面某条线（下沿 −1.5 / −2 / −2.5 / −3）亏多少，盈亏比多少。线的价格 = 均线 + Z × σ（均线、σ 按今天不动）。
export const WATCHLIST = {
  symbols: ['TQQQ', 'QQQ', 'AAPL', 'MSFT', 'GOOG', 'AMZN', 'NVDA', 'META', 'TSLA'],
  names: { TQQQ: 'TQQQ', QQQ: '纳指 100', AAPL: '苹果', MSFT: '微软', GOOG: '谷歌', AMZN: '亚马逊', NVDA: '英伟达', META: 'Meta', TSLA: '特斯拉' } as Record<string, string>,
  /** 跌到哪条线：−1.5 = 通道下沿 */
  downLevels: [-1.5, -2, -2.5, -3],
} as const;

export interface LineTrial {
  spot: number;
  z: number;
  upZ: number;
  downZ: number;
  upPrice: number;
  downPrice: number;
  amount: number;
  /** 现价已经在上面那条线之上 → 0 */
  upPnl: number;
  upPct: number;
  /** 现价已经在下面那条线之下 → 0 */
  downPnl: number;
  downPct: number;
  /** 盈亏比 = 赚的 ÷ 亏的；有一边是 0 时为 null */
  ratio: number | null;
  zone: BuyZone;
}

/** 斜率查询最后一根 K 线（盘中是实时价）→ 通道几何：均线 = ma200，σ = std200 */
export function geometryFromBar(bar: { date: string; close: number; ma200?: number | null; std200?: number | null } | null | undefined): ChannelGeometry | null {
  if (!bar || !isPositive(bar.close) || !isPositive(bar.ma200) || !isPositive(bar.std200)) return null;
  const mid = bar.ma200;
  const sigma = bar.std200;
  return { close: bar.close, z: (bar.close - mid) / sigma, mid, sigma, lower: mid - 1.5 * sigma, plusOne: mid + OUTLOOK_RULES.upZ * sigma, asOf: bar.date };
}

export function lineTrial(geometry: ChannelGeometry, input: { amount: number; upZ: number; downZ: number; spot?: number; lineMode?: LineMode; slopePct?: number | null }): LineTrial {
  const spot = isPositive(input.spot) ? input.spot : geometry.close;
  const z = (spot - geometry.mid) / geometry.sigma;
  const slope = input.lineMode === 'slope';
  const upAt = slope ? driftGeometry(geometry, input.slopePct, yearsToReach(z, input.upZ), input.upZ) : geometry;
  const downAt = slope ? driftGeometry(geometry, input.slopePct, OUTLOOK_RULES.optionHorizonYears) : geometry;
  const upPrice = upAt.mid + input.upZ * upAt.sigma;
  const downPrice = Math.max(0.01, downAt.mid + input.downZ * downAt.sigma);
  const upPct = spot < upPrice ? (upPrice / spot - 1) * 100 : 0;
  const downPct = spot > downPrice ? (downPrice / spot - 1) * 100 : 0;
  const upPnl = input.amount * upPct / 100;
  const downPnl = input.amount * downPct / 100;
  const zone: BuyZone = z >= OUTLOOK_RULES.topZ ? 'top' : z <= -1.5 ? 'bottom' : 'middle';
  return {
    spot, z, upZ: input.upZ, downZ: input.downZ, upPrice, downPrice, amount: input.amount,
    upPnl, upPct, downPnl, downPct, ratio: upPnl > 0 && downPnl < 0 ? upPnl / -downPnl : null, zone,
  };
}

// 期权试算（用户 2026-12-14）：还没买的期权，输入 代码 + 到期日 + 行权价（+ 权利金），
//   算标的回到下沿 / 0 / +0.5 / +0.8 / +1 / +1.3 各条线时，这张期权值多少、跟买入价比赚亏多少，以及盈亏比。
//   权利金不填 = 按过去一年的历史波动估一个（真实报价通常更贵，所以会标「估算」）。
//   时间和持仓期权同一套：涨到 +1 按半年，近的线早到；跌回下沿 / 原地不动按半年；可切「极端：半年起步」。
export interface OptionTrialRow {
  key: string;
  label: string;
  z: number;
  years: number;
  month: string;
  underlying: number;
  /** 这张（几张）期权那时值多少（美元） */
  value: number;
  pnl: number;
  pct: number;
  verdict: CostVerdict;
}

export interface OptionTrial {
  ok: true;
  spot: number;
  z: number;
  zone: BuyZone;
  years: number;
  vol: number;
  volSource: 'premium' | 'history';
  /** 每股权利金 */
  premium: number;
  premiumEstimated: boolean;
  contracts: number;
  /** 买入总成本 = 权利金 × 100 × 张数 */
  cost: number;
  rows: OptionTrialRow[];
  flat: OptionTrialRow;
  target: OptionTrialRow;
  down: OptionTrialRow;
  /** 盈亏比 = 涨到目标线赚的 ÷ 跌回下沿亏的；涨到也不赚 / 跌了不亏时为 null */
  ratio: number | null;
  breakEvenZ: number | null;
  breakEven: number | null;
  breakEvenMonth: string | null;
  /** 拿到到期的回本价：看涨 = 行权价 + 权利金 */
  expiryBreakEven: number;
}

export type OptionTrialResult = OptionTrial | { ok: false; reason: string };

/** 过去一年日线收盘价 → 年化历史波动 */
export function historicalVol(closes: number[], days = 252): number | null {
  const list = closes.filter(isPositive).slice(-(days + 1));
  if (list.length < 30) return null;
  const returns = list.slice(1).map((close, i) => Math.log(close / list[i]));
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((a, b) => a + (b - mean) ** 2, 0) / (returns.length - 1);
  const vol = Math.sqrt(variance * 252);
  return vol > 0 ? vol : null;
}

export function optionTrial(input: {
  geometry: ChannelGeometry;
  optionType: 'call' | 'put';
  strike: number;
  /** YYYY-MM-DD */
  expiry: string;
  /** 每股权利金；不填就用历史波动估 */
  premium?: number | null;
  contracts?: number;
  histVol?: number | null;
  now?: Date;
  timing?: OptionTiming;
  targetZ?: number;
}): OptionTrialResult {
  const { geometry: g, optionType, strike } = input;
  const now = input.now ?? new Date();
  const horizon = OUTLOOK_RULES.optionHorizonYears;
  const targetZ = input.targetZ ?? OUTLOOK_RULES.upZ;
  const contracts = isPositive(input.contracts) ? input.contracts : 1;
  const expiry = Date.parse(`${input.expiry.slice(0, 10)}T20:00:00Z`);
  if (!isPositive(strike)) return { ok: false, reason: '行权价要大于 0' };
  if (!Number.isFinite(expiry)) return { ok: false, reason: '到期日格式不对' };
  const years = (expiry - now.getTime()) / (365.25 * 86_400_000);
  if (years <= 1 / 365) return { ok: false, reason: '到期日要在今天以后' };
  const spot = g.close;
  let vol: number | null;
  let premium: number;
  let volSource: OptionTrial['volSource'];
  if (isPositive(input.premium)) {
    premium = input.premium;
    vol = impliedVol(optionType, premium, spot, strike, years);
    volSource = 'premium';
    if (!vol) return { ok: false, reason: `权利金 $${premium} 对不上：比内在价值还低，或高得离谱` };
  } else {
    vol = isPositive(input.histVol) ? input.histVol : null;
    if (!vol) return { ok: false, reason: '没有权利金，也算不出历史波动' };
    premium = bsPrice(optionType, spot, strike, years, vol);
    volSource = 'history';
  }
  const sigmaVol = vol;
  const unit = 100 * contracts;
  const cost = premium * unit;
  const make = (key: string, label: string, z: number, underlying: number, after: number): OptionTrialRow => {
    const value = bsPrice(optionType, Math.max(0.01, underlying), strike, Math.max(0, years - after), sigmaVol) * unit;
    const pnl = value - cost;
    return { key, label, z, years: after, month: monthAfter(now, after), underlying, value, pnl, pct: cost > 0 ? pnl / cost * 100 : 0, verdict: costVerdict(value, cost) };
  };
  const atZ = (z: number) => make(`z${z}`, `${zLabel(z)} 线`, z, g.mid + z * g.sigma, yearsToReach(g.z, z, horizon, input.timing));
  // 已经跌破下沿：「跌回下沿」其实是涨，坏情况改成再跌 1σ
  const down = g.close > g.lower
    ? make('down', '跌回下沿', -1.5, g.lower, horizon)
    : make('down', '再跌 1σ', g.z - 1, Math.max(0.01, spot - g.sigma), horizon);
  const flat = make('flat', '半年后不动', g.z, spot, horizon);
  const lines = OUTLOOK_RULES.zLevels.map(atZ);
  const target = lines.find((row) => row.z === targetZ) ?? atZ(targetZ);
  const ratio = target.pnl > 0 && down.pnl < 0 ? target.pnl / -down.pnl : null;
  const breakEvenZ = solveZ((z) => atZ(z).value - cost, g.z);
  const breakEvenAt = breakEvenZ === null ? null : atZ(breakEvenZ);
  const zone: BuyZone = g.z >= OUTLOOK_RULES.topZ ? 'top' : g.z <= -1.5 ? 'bottom' : 'middle';
  return {
    ok: true, spot, z: g.z, zone, years, vol, volSource, premium, premiumEstimated: volSource === 'history', contracts, cost,
    rows: [down, flat, ...lines], flat, target, down, ratio,
    breakEvenZ, breakEven: breakEvenAt?.underlying ?? null, breakEvenMonth: breakEvenAt?.month ?? null,
    expiryBreakEven: optionType === 'call' ? strike + premium : strike - premium,
  };
}
