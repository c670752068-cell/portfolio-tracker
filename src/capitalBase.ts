// 本金口径（2026-11-24 用户要求）：「还能买多少」按买入成本和本金算，不按市值和今天的总资产。
//
// 为什么：按市值算，持仓跌了占比就变小，看起来又空出了额度——越跌越加、越加越跌。
//   · 占用 = 每个持仓取「买入成本」和「当前市值」里大的那个（和期权预算同一口径）：跌了不会空出额度，
//     涨了按市值算，敞口照样算足。
//   · 本金 = 总资产 + 浮亏（按成本算回去）：没卖之前，浮亏不让本金缩水；赚钱时本金就是总资产。
//     卖出确认的亏损才真的从本金里扣掉（钱确实没了）。
// Beta 仍按市值（它衡量的是现在真实的波动）；情景亏损也按市值（亏的是现在手里的钱）。
import type { HoldingMetric, PortfolioMetrics } from './types';

/** 一个持仓占用多少：成本和市值取大；没有成本的按市值。 */
export function committedOf(metric: HoldingMetric): number {
  const market = Math.abs(Number(metric.marketValue) || 0);
  const cost = Number(metric.cost);
  return metric.costKnown === true && cost > 0 ? Math.max(cost, market) : market;
}

export interface CapitalBase {
  /** 本金 = 总资产 + 浮亏 */
  base: number;
  /** 今天的总资产 */
  nav: number;
  /** 浮亏（正数）；整体赚钱时是 0 */
  paperLoss: number;
}

export function capitalBase(metrics: PortfolioMetrics | null): CapitalBase {
  const nav = metrics && metrics.totalValue > 0 ? metrics.totalValue : 0;
  if (!metrics || nav <= 0) return { base: 0, nav: 0, paperLoss: 0 };
  let paper = 0;
  for (const metric of metrics.holdingsMetrics) {
    const cost = Number(metric.cost);
    if (metric.costKnown !== true || !(cost > 0)) continue;
    paper += (Number(metric.marketValue) || 0) - cost;
  }
  const paperLoss = Math.max(0, -paper);
  return { base: nav + paperLoss, nav, paperLoss };
}

/** 符合条件的持仓一共占用多少（成本和市值取大）。 */
export function committedValue(metrics: PortfolioMetrics | null, predicate: (metric: HoldingMetric) => boolean): number {
  return metrics?.holdingsMetrics.filter(predicate).reduce((sum, metric) => sum + committedOf(metric), 0) ?? 0;
}

const symbolOf = (metric: HoldingMetric) => metric.holding.symbol.trim().toUpperCase().replace(/^US\./, '');

/** 某只正股 / ETF（不含期权）占用多少。 */
export function committedShares(metrics: PortfolioMetrics | null, symbol: string): number {
  return committedValue(metrics, (metric) => metric.holding.assetType !== 'option' && symbolOf(metric) === symbol);
}
