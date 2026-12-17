// 本金（用户 2026-12-17）：未来预期里要能看到「本金是多少、现在 / 涨回去以后比本金赚还是亏」。
//   本金 = 日志里「出入金登记」的合计（入金正、出金负，美元记账）——服务器同步，手机电脑一样。
//   没登记时给一个参考估算：现金 + 现在持仓的买入成本 = 总资产 − 持仓浮盈亏。
//   这个估算没算「已经卖掉的那些赚 / 亏」，所以只是参考，不当本金用。
import type { DecisionCashFlow } from './decisionLog';
import type { DisplayCurrency, ExchangeRates, PortfolioMetrics } from './types';

export interface Principal {
  /** 本金（美元） */
  total: number;
  /** 登记了几笔 */
  count: number;
}

/** 出入金登记 → 本金；一笔都没有返回 null */
export function principalFromFlows(flows: readonly DecisionCashFlow[] | null | undefined): Principal | null {
  const rows = (flows ?? []).filter((flow) => Number.isFinite(flow.amount) && flow.amount !== 0);
  if (!rows.length) return null;
  return { total: rows.reduce((sum, flow) => sum + flow.amount, 0), count: rows.length };
}

/** 参考估算：总资产 − 持仓浮盈亏（= 现金 + 持仓买入成本）。读不到成本的持仓按市值算 */
export function estimatePrincipal(metrics: PortfolioMetrics | null): number | null {
  if (!metrics || !(metrics.totalValue > 0)) return null;
  let paper = 0;
  for (const metric of metrics.holdingsMetrics) {
    const cost = Number(metric.cost);
    if (metric.costKnown !== true || !(cost > 0)) continue;
    paper += (Number(metric.marketValue) || 0) - cost;
  }
  return metrics.totalValue - paper;
}

/** 别的币种 → 美元（rates[币种] = 1 美元换多少） */
export function toUsd(amount: number, currency: DisplayCurrency, rates: ExchangeRates): number | null {
  const rate = rates[currency];
  if (!Number.isFinite(amount) || !(rate > 0)) return null;
  return amount / rate;
}

export interface VsPrincipal { pnl: number; pct: number }

/** 某个总资产跟本金比：赚 / 亏多少 */
export function vsPrincipal(total: number, principal: number): VsPrincipal | null {
  if (!(principal > 0) || !Number.isFinite(total)) return null;
  return { pnl: total - principal, pct: (total / principal - 1) * 100 };
}
