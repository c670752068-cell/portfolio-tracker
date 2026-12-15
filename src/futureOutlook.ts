// 未来预期（用户 2026-12-14 要求）：
//   1. 总资产预期：没到 +1 线的持仓都涨回各自通道的 +1 线（Z = +1），总资产会变成多少；
//      反过来，还在通道下沿上面的都跌回下沿（Z = −1.5），总资产会变成多少。
//   2. 买入试算：现在买，之后涨回 +1 能赚多少、跌回下沿会亏多少。
//      按这只的当前持仓金额算；没持有就按 10 万美金算。通道上方（Z ≥ +1）买 = 手欠，标红。
// 通道 = 200 日均线 ± 1.5σ（deploy/ma-slope-query.mjs），所以 均线 = (上沿 + 下沿) / 2，σ = (上沿 − 下沿) / 3。
// 只是假设：均线和 σ 按今天不动算，真实走势会变；期权按 Delta / Gamma 估，不算时间损耗。
import { listScenarioFamilies, scenarioFamilyFor, simulateScenario } from './scenario';
import type { HoldingMetric, QuantChannelAlert } from './types';

export const OUTLOOK_RULES = {
  /** 涨回到哪：Z = +1 */
  upZ: 1,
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
}

export interface OutlookCase { pnl: number; total: number; pct: number }

export interface PortfolioOutlook {
  totalAssets: number;
  up: OutlookCase;
  down: OutlookCase;
  families: OutlookFamily[];
  /** 读不到通道的持仓（现金类、港股等），按不变算 */
  missing: string[];
  /** 期权缺 Delta 等算不了的 */
  excluded: string[];
}

export function portfolioOutlook(input: {
  holdings: HoldingMetric[];
  alerts: Record<string, QuantChannelAlert> | null | undefined;
  totalAssets: number;
}): PortfolioOutlook | null {
  const { holdings, alerts, totalAssets } = input;
  if (!alerts || !Number.isFinite(totalAssets) || totalAssets <= 0) return null;
  const families: OutlookFamily[] = [];
  const missing: string[] = [];
  const excluded = new Set<string>();
  const spots = new Map(listScenarioFamilies(holdings).map((item) => [item.symbol, item.spot]));
  const allFamilies = new Set(holdings.map((metric) => scenarioFamilyFor(metric.holding)).filter(Boolean));
  for (const family of [...allFamilies].sort()) {
    const value = holdings.filter((metric) => scenarioFamilyFor(metric.holding) === family).reduce((sum, metric) => sum + (Number.isFinite(metric.marketValue) ? metric.marketValue : 0), 0);
    const geometry = channelGeometry(alerts[family]);
    if (!geometry) {
      if (value > 0) missing.push(family);
      continue;
    }
    const spot = spots.get(family) ?? geometry.close;
    const run = (target: number) => {
      if (target === spot) return 0;
      const result = simulateScenario({ family, holdings, spot, targetPrice: target, days: 0, totalAssets });
      for (const item of result.excluded) excluded.add(item.symbol);
      return result.totalPnl;
    };
    families.push({
      symbol: family, z: geometry.z, spot, plusOne: geometry.plusOne, lower: geometry.lower, value,
      upPnl: run(Math.max(spot, geometry.plusOne)),
      downPnl: run(Math.min(spot, geometry.lower)),
    });
  }
  if (!families.length) return null;
  const upPnl = families.reduce((sum, row) => sum + row.upPnl, 0);
  const downPnl = families.reduce((sum, row) => sum + row.downPnl, 0);
  const outcome = (pnl: number): OutlookCase => ({ pnl, total: totalAssets + pnl, pct: pnl / totalAssets * 100 });
  families.sort((a, b) => Math.abs(b.upPnl) + Math.abs(b.downPnl) - Math.abs(a.upPnl) - Math.abs(a.downPnl));
  return { totalAssets, up: outcome(upPnl), down: outcome(downPnl), families, missing, excluded: [...excluded] };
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
}): BuyTrial[] {
  const { holdings, alerts } = input;
  if (!alerts) return [];
  const fixed = isPositive(input.fixedAmount) ? input.fixedAmount : OUTLOOK_RULES.defaultAmount;
  const held = new Map<string, { value: number; price: number }>();
  for (const metric of holdings) {
    const holding = metric.holding;
    if (holding.assetType === 'option' || holding.cashEquivalent) continue;
    const symbol = holding.symbol.trim().toUpperCase();
    const prev = held.get(symbol) ?? { value: 0, price: 0 };
    held.set(symbol, { value: prev.value + (Number.isFinite(metric.marketValue) ? metric.marketValue : 0), price: holding.currentPrice > 0 ? holding.currentPrice : prev.price });
  }
  const symbols = [...OUTLOOK_RULES.indexes, ...[...held.keys()].filter((s) => !(OUTLOOK_RULES.indexes as readonly string[]).includes(s)).sort()];
  const rows: BuyTrial[] = [];
  for (const symbol of symbols) {
    const geometry = channelGeometry(alerts[symbol]);
    if (!geometry) continue;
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
        ? `通道下方，但债券报警先别买：等报警解除再买 ${k(amount)}，涨回 +1 线能赚 ${k(upPnl)}（+${upPct.toFixed(0)}%）`
        : zone === 'bottom'
        ? `通道下方，可以按阶梯买：现在买 ${k(amount)}，涨回 +1 线能赚 ${k(upPnl)}（+${upPct.toFixed(0)}%）`
        : `通道中间：现在买 ${k(amount)}，涨回 +1 赚 ${k(upPnl)}，跌回下沿亏 ${k(downPnl)}`;
    rows.push({ symbol, zone, z: geometry.z, spot, plusOne: geometry.plusOne, lower: geometry.lower, amount, fromHolding, upPnl, upPct, downPnl, downPct, title });
  }
  return rows;
}

function isPositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}
