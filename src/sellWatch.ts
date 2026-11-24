// 第 0 档 = 卖出档（2026-11-23 用户要求）：这一档本来就不买，只看手里拿着的哪些该卖、卖多少。
// 规则（用户定）：通道 Z ≥ +1.5 卖完；Z ≥ +1 先卖一半；+0.75 ≤ Z < +1 快到了，先盯着。
// QQQM 是定投底仓，不在卖出名单里。只提醒，不下单。
import { useEffect, useState } from 'react';
import { fetchChannelReview } from './maSlopeQuery';
import { pollWhileVisible } from './pollWhileVisible';
import { getServerChannelAlertsUrl } from './runtimeConfig';
import type { PortfolioMetrics, QuantChannelAlert } from './types';

export const SELL_ALL_Z = 1.5;
export const SELL_HALF_Z = 1;
export const SELL_WATCH_Z = 0.75;
/** 定投底仓：不进卖出名单 */
const CORE_HOLDINGS = new Set(['QQQM']);

export type SellAction = 'all' | 'half' | 'watch';

export interface SellWatchItem {
  symbol: string;
  name: string;
  z: number;
  action: SellAction;
  /** 拿着多少股、市值；读不到持仓明细时是 null */
  shares: number | null;
  value: number | null;
  /** 这次该卖多少股、约多少钱（watch 为 0） */
  sellShares: number;
  sellValue: number;
  weightPct: number | null;
  pnlPct: number | null;
}

export type SentimentLevel = 'hot' | 'warm' | 'normal' | 'fear' | 'unknown';

export interface SellWatch {
  asOf: string | null;
  /** 拿着的、Z ≥ +0.75 的，按 Z 从高到低 */
  items: SellWatchItem[];
  /** 要卖的（卖完 + 卖一半）几只、合计多少钱 */
  sellCount: number;
  sellValue: number;
  sentiment: { cnn: number | null; cnnLabel: string; vix: number | null; level: SentimentLevel; label: string };
}

export function cnnLabel(score: number | null): string {
  if (score === null) return '暂无';
  if (score >= 75) return '极度贪婪';
  if (score >= 55) return '贪婪';
  if (score > 45) return '中性';
  if (score > 25) return '恐惧';
  return '极度恐惧';
}

export function sentimentOf(cnn: number | null, vix: number | null): { level: SentimentLevel; label: string } {
  if (cnn === null && vix === null) return { level: 'unknown', label: '暂无' };
  if ((cnn !== null && cnn >= 75) || (cnn !== null && cnn >= 55 && vix !== null && vix < 15)) return { level: 'hot', label: '过热' };
  if ((cnn !== null && cnn >= 55) || (vix !== null && vix < 15)) return { level: 'warm', label: '偏热' };
  if ((cnn !== null && cnn <= 25) || (vix !== null && vix >= 30)) return { level: 'fear', label: '恐慌' };
  return { level: 'normal', label: '正常' };
}

export function sellActionFor(z: number): SellAction | null {
  if (z >= SELL_ALL_Z) return 'all';
  if (z >= SELL_HALF_Z) return 'half';
  if (z >= SELL_WATCH_Z) return 'watch';
  return null;
}

/** 卖一半：整数股向下取整（至少 1 股）；碎股按一半保留 2 位小数 */
export function halfShares(shares: number): number {
  if (Number.isInteger(shares)) return shares >= 2 ? Math.floor(shares / 2) : shares;
  return Math.round((shares / 2) * 100) / 100;
}

const normalize = (symbol: string) => symbol.trim().toUpperCase().replace(/^US\./, '');

export function buildSellWatch({ alerts, metrics, held, nameOf = (s) => s, cnn, vix }: {
  alerts: Readonly<Record<string, QuantChannelAlert | undefined>> | null;
  metrics: PortfolioMetrics | null;
  /** 持有的正股代码（大写，不含期权、现金类） */
  held: ReadonlySet<string>;
  nameOf?: (symbol: string) => string;
  cnn: number | null;
  vix: number | null;
}): SellWatch | null {
  if (!alerts) return null;
  const nav = metrics?.totalValue ?? 0;
  const position = (symbol: string) => {
    const rows = metrics?.holdingsMetrics.filter((m) => m.holding.assetType !== 'option' && normalize(m.holding.symbol) === symbol) ?? [];
    if (rows.length === 0) return { shares: null, value: null, weightPct: null, pnlPct: null };
    const shares = rows.reduce((sum, m) => sum + m.holding.shares, 0);
    const value = rows.reduce((sum, m) => sum + m.marketValue, 0);
    const cost = rows.reduce((sum, m) => sum + (m.costKnown ? m.cost : 0), 0);
    return { shares, value, weightPct: nav > 0 ? (value / nav) * 100 : null, pnlPct: cost > 0 ? (value / cost - 1) * 100 : null };
  };
  let asOf: string | null = null;
  const items: SellWatchItem[] = [];
  for (const [raw, alert] of Object.entries(alerts)) {
    const symbol = normalize(raw);
    if (!held.has(symbol) || CORE_HOLDINGS.has(symbol)) continue;
    const z = alert?.available && Number.isFinite(alert.z_score) ? alert.z_score! : null;
    const action = z === null ? null : sellActionFor(z);
    if (z === null || action === null) continue;
    if (alert?.as_of && (asOf === null || alert.as_of > asOf)) asOf = alert.as_of;
    const pos = position(symbol);
    const sellShares = pos.shares === null || action === 'watch' ? 0 : action === 'all' ? pos.shares : halfShares(pos.shares);
    const sellValue = pos.shares && pos.value !== null ? (pos.value * sellShares) / pos.shares : 0;
    items.push({ symbol, name: nameOf(symbol), z, action, ...pos, sellShares, sellValue });
  }
  items.sort((a, b) => b.z - a.z);
  const selling = items.filter((i) => i.action !== 'watch');
  return {
    asOf,
    items,
    sellCount: selling.length,
    sellValue: selling.reduce((sum, i) => sum + i.sellValue, 0),
    sentiment: { cnn, cnnLabel: cnnLabel(cnn), vix, ...sentimentOf(cnn, vix) },
  };
}

/** 收盘通道审查（每只股票的 Z）：10 分钟取一次，失败保留上一份。 */
export function useChannelAlerts(): Record<string, QuantChannelAlert> | null {
  const [alerts, setAlerts] = useState<Record<string, QuantChannelAlert> | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const endpoint = getServerChannelAlertsUrl() || '/api/portfolio/channel-alerts';
    const pull = () => {
      void fetchChannelReview(endpoint, controller.signal)
        .then((review) => { if (!controller.signal.aborted && review?.symbols) setAlerts(review.symbols as Record<string, QuantChannelAlert>); })
        .catch(() => { /* 取不到就不显示卖出档明细 */ });
    };
    const stop = pollWhileVisible(pull, 10 * 60_000);
    return () => { controller.abort(); stop(); };
  }, []);
  return alerts;
}
