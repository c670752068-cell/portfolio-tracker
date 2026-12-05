// 当前总仓位拆开看（2026-12-05 用户要求）：按「最先归零」排序——期权 → 3 倍杠杆 → 2 倍杠杆 → 正股，
// 现金 / SGOV 单列（不占仓位、不会归零）。每一类给占本金多少、现在值多少、赚亏多少。
// 占比口径和总仓位一致：每个持仓取「成本和市值里大的」÷ 本金，所以几类加起来正好等于总仓位。
import { isCashEquivalent } from './assetClass';
import { capitalBase, committedOf } from './capitalBase';
import { leverageFactorFor } from './leverageMap';
import type { HoldingMetric, PortfolioMetrics } from './types';

export type BreakdownKey = 'option' | 'lev3' | 'lev2' | 'stock' | 'cash';

export interface BreakdownHolding {
  label: string;
  marketValue: number;
  /** 有成本才有盈亏 */
  pnl: number | null;
  pnlPct: number | null;
}

export interface BreakdownGroup {
  key: BreakdownKey;
  label: string;
  /** 危险程度 0（安全）→ 3（最先归零），界面按它上色 */
  danger: 0 | 1 | 2 | 3;
  /** 一句吓人的话：它最坏会怎样 */
  worst: string;
  /** 再补一句历史 / 机制 */
  fact: string;
  /** 成本和市值取大（占用仓位的口径） */
  committed: number;
  /** 占本金 %（现金这一类是占总资产 %，不计入仓位） */
  pctOfBase: number;
  marketValue: number;
  cost: number;
  /** 有成本的那部分的盈亏 */
  pnl: number;
  pnlPct: number | null;
  holdings: BreakdownHolding[];
}

export interface PositionBreakdown {
  base: number;
  groups: BreakdownGroup[];
  /** 不含现金这一类的总盈亏 */
  totalPnl: number;
  /** 期权 + 杠杆 ETF 的盈亏 */
  leveragedPnl: number;
}

const GROUP_META: Record<BreakdownKey, Pick<BreakdownGroup, 'label' | 'danger' | 'worst' | 'fact'>> = {
  option: {
    label: '期权',
    danger: 3,
    worst: '最先归零：到期不在价内，一分钱不剩',
    fact: '什么都不发生也在亏：时间价值每天被吃掉，离到期越近掉得越快',
  },
  lev3: {
    label: '3 倍杠杆',
    danger: 2,
    worst: '单日跌 33% 理论归零；横盘震荡也被损耗吃掉',
    fact: '2022 年 TQQQ 从高点最多跌约 80%，SOXL 跌约 90%——要涨 5 倍、10 倍才回本',
  },
  lev2: {
    label: '2 倍杠杆',
    danger: 1,
    worst: '单日跌 50% 理论归零；正股跌一半，它大约只剩 1/4',
    fact: '个股 2 倍 ETF 同时背着个股风险和杠杆损耗，跌下去很难回来',
  },
  stock: {
    label: '正股 / 普通 ETF',
    danger: 0,
    worst: '会跌，但不会一夜归零；指数 ETF 不卖就能等，单只个股可能多年回不来',
    fact: '纳指 100 在 2008 年最多跌一半多，2000 年泡沫破裂跌约 80%——不加杠杆才扛得过去',
  },
  cash: {
    label: '现金 / SGOV',
    danger: 0,
    worst: '不会归零，大跌时的子弹',
    fact: '不算在仓位里',
  },
};

// 颜色越深越危险（暗红 → 红 → 橙），和分档颜色同一套
export const BREAKDOWN_COLORS: Record<BreakdownKey, string> = {
  option: '#7f1d1d',
  lev3: '#dc2626',
  lev2: '#ea580c',
  stock: '#7c3aed',
  cash: '#16a34a',
};

export const BREAKDOWN_ORDER: BreakdownKey[] = ['option', 'lev3', 'lev2', 'stock', 'cash'];

export function breakdownKey(metric: HoldingMetric): BreakdownKey {
  if (isCashEquivalent(metric.holding)) return 'cash';
  if (metric.holding.assetType === 'option') return 'option';
  const factor = leverageFactorFor(metric.holding);
  if (factor >= 3) return 'lev3';
  if (factor >= 2) return 'lev2';
  return 'stock';
}

export function holdingLabel(metric: HoldingMetric): string {
  const option = metric.holding.option;
  if (metric.holding.assetType === 'option' && option) {
    const expiry = option.expiration ? option.expiration.slice(2, 7).replace('-', '/') : '';
    const strike = option.strike != null ? `${option.strike}` : '';
    return `${option.underlying} ${expiry} ${strike}${option.optionType === 'put' ? 'P' : 'C'}`.replace(/\s+/g, ' ').trim();
  }
  return metric.holding.symbol.replace(/^US\./, '');
}

export function positionBreakdown(metrics: PortfolioMetrics | null): PositionBreakdown | null {
  if (!metrics || !(metrics.totalValue > 0)) return null;
  const { base } = capitalBase(metrics);
  if (!(base > 0)) return null;
  const groups = new Map<BreakdownKey, BreakdownGroup>();
  for (const key of BREAKDOWN_ORDER) {
    groups.set(key, {
      key, ...GROUP_META[key], committed: 0, pctOfBase: 0, marketValue: 0, cost: 0, pnl: 0, pnlPct: null, holdings: [],
    });
  }
  for (const metric of metrics.holdingsMetrics) {
    const group = groups.get(breakdownKey(metric)) as BreakdownGroup;
    const costKnown = metric.costKnown === true && metric.cost > 0;
    group.committed += committedOf(metric);
    group.marketValue += metric.marketValue;
    if (costKnown) {
      group.cost += metric.cost;
      group.pnl += metric.marketValue - metric.cost;
    }
    group.holdings.push({
      label: holdingLabel(metric),
      marketValue: metric.marketValue,
      pnl: costKnown ? metric.marketValue - metric.cost : null,
      pnlPct: costKnown ? (metric.marketValue - metric.cost) / metric.cost : null,
    });
  }
  // 账户里的现金（不是 SGOV 这类 ETF）也放进「现金」这一类
  const cash = groups.get('cash') as BreakdownGroup;
  if (metrics.cashValue !== 0) {
    cash.marketValue += metrics.cashValue;
    cash.holdings.unshift({ label: '账户现金', marketValue: metrics.cashValue, pnl: null, pnlPct: null });
  }
  const result: BreakdownGroup[] = [];
  for (const key of BREAKDOWN_ORDER) {
    const group = groups.get(key) as BreakdownGroup;
    if (group.holdings.length === 0) continue;
    group.pctOfBase = key === 'cash'
      ? (group.marketValue / metrics.totalValue) * 100
      : (group.committed / base) * 100;
    group.pnlPct = group.cost > 0 ? group.pnl / group.cost : null;
    // 亏得最多的排前面
    group.holdings.sort((left, right) => (left.pnl ?? 0) - (right.pnl ?? 0) || right.marketValue - left.marketValue);
    result.push(group);
  }
  const invested = result.filter((group) => group.key !== 'cash');
  return {
    base,
    groups: result,
    totalPnl: invested.reduce((total, group) => total + group.pnl, 0),
    leveragedPnl: invested.filter((group) => group.danger >= 1).reduce((total, group) => total + group.pnl, 0),
  };
}

export interface BarSegment { key: BreakdownKey; label: string; left: number; width: number; pct: number }

/** 仓位条的每一段：按危险程度从左往右叠，超过 100% 的部分截掉 */
export function barSegments(breakdown: PositionBreakdown): BarSegment[] {
  return breakdown.groups.filter((group) => group.key !== 'cash').reduce<BarSegment[]>((segments, group) => {
    const previous = segments[segments.length - 1];
    const left = previous ? previous.left + previous.width : 0;
    const width = Math.max(0, Math.min(100 - left, group.pctOfBase));
    return [...segments, { key: group.key, label: group.label, left, width, pct: group.pctOfBase }];
  }, []);
}
