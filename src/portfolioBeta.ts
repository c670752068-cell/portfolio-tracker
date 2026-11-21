// 持仓 Beta（网页侧）：单只 Beta 由服务器按用户 Google 表格口径算（deploy/portfolio-beta.mjs），
// 这里用实时市值加权成组合 Beta；期权按 Black-Scholes Delta 折算成正股暴露。
// 上限 = 2026-11-21 实际持仓的 Beta（用户定为心理极限），超了就不能再加高 Beta 的东西。
import { useEffect, useState } from 'react';
import { pollWhileVisible } from './pollWhileVisible';
import { getServerPortfolioBetaUrl } from './runtimeConfig';
import type { PortfolioMetrics } from './types';

export interface BetaSymbolStat {
  beta: number | null;
  vol: number | null;
  corr: number | null;
  n: number;
  last: number | null;
  lastDate: string | null;
  reason?: string;
}

export interface BetaStats {
  asOf: string | null;
  start?: string;
  days?: number;
  benchmark?: { symbol: string; vol: number };
  cap?: number;
  capSetOn?: string;
  riskFreeRate?: number;
  symbols: Record<string, BetaSymbolStat>;
}

export interface BetaContribution {
  key: string;
  label: string;
  symbol: string;
  /** 折算后的美元暴露（期权 = Delta × 标的价 × 合约乘数 × 张数） */
  exposure: number;
  beta: number;
  /** 对组合 Beta 的贡献 = 暴露 / 总资产 × Beta */
  contribution: number;
  delta?: number | null;
}

export interface PortfolioBeta {
  beta: number;
  cap: number | null;
  capSetOn?: string;
  /** 超出上限多少（Beta 点）；没超是 0 */
  over: number;
  contributions: BetaContribution[];
  /** 拿不到 Beta 的持仓（不计入，界面要提示） */
  missing: string[];
  asOf: string | null;
}

export const PORTFOLIO_BETA_REFRESH_MS = 30 * 60_000;
const DEFAULT_RATE = 0.04;

function normCdf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t
    * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Black-Scholes Delta，和服务器 portfolio-beta.mjs 的 optionDelta 一致。 */
export function optionDelta(spot: number, strike: number, years: number, vol: number, type: 'call' | 'put' = 'call', rate = DEFAULT_RATE): number | null {
  if (!(spot > 0) || !(strike > 0) || !(vol > 0)) return null;
  if (!(years > 0)) {
    const itm = type === 'put' ? spot < strike : spot > strike;
    return itm ? (type === 'put' ? -1 : 1) : 0;
  }
  const d1 = (Math.log(spot / strike) + (rate + (vol * vol) / 2) * years) / (vol * Math.sqrt(years));
  return type === 'put' ? normCdf(d1) - 1 : normCdf(d1);
}

const norm = (symbol: string) => symbol.trim().toUpperCase().replace(/^US\./, '');

export function computePortfolioBeta(metrics: PortfolioMetrics | null, stats: BetaStats | null, now: Date = new Date()): PortfolioBeta | null {
  if (!metrics || !(metrics.totalValue > 0) || !stats?.symbols) return null;
  const nav = metrics.totalValue;
  // 标的实时价：持有正股就用正股的实时价，否则用服务器的最近收盘
  const spotOf = (symbol: string) => {
    const held = metrics.holdingsMetrics.find((m) => m.holding.assetType !== 'option' && norm(m.holding.symbol) === symbol && m.holding.currentPrice > 0);
    return held?.holding.currentPrice ?? stats.symbols[symbol]?.last ?? null;
  };
  const contributions: BetaContribution[] = [];
  const missing: string[] = [];
  metrics.holdingsMetrics.forEach((metric, index) => {
    const h = metric.holding;
    if (h.assetType === 'option') {
      const symbol = norm(h.option?.underlying || h.symbol.split(' ')[0]);
      const stat = stats.symbols[symbol];
      const spot = spotOf(symbol);
      const strike = h.option?.strike ?? null;
      const expiry = h.option?.expiration ? new Date(`${h.option.expiration}T21:00:00Z`) : null;
      const years = expiry ? (expiry.getTime() - now.getTime()) / (365.25 * 86_400_000) : null;
      const delta = h.option?.delta ?? (stat?.vol && spot && strike && years !== null
        ? optionDelta(spot, strike, years, stat.vol, h.option?.optionType === 'put' ? 'put' : 'call', stats.riskFreeRate ?? DEFAULT_RATE)
        : null);
      if (stat?.beta == null || delta == null || spot == null) {
        missing.push(`${symbol} 期权`);
        return;
      }
      const exposure = delta * spot * (h.option?.contractMultiplier ?? 100) * h.shares;
      contributions.push({
        key: `${index}`, label: `${symbol} ${strike}${h.option?.optionType === 'put' ? 'P' : 'C'} ${h.option?.expiration?.slice(0, 7) ?? ''}`.trim(),
        symbol, exposure, beta: stat.beta, contribution: (exposure / nav) * stat.beta, delta,
      });
      return;
    }
    const symbol = norm(h.symbol);
    if (!symbol || !(Math.abs(metric.marketValue) > 0)) return;
    const stat = stats.symbols[symbol];
    if (stat?.beta == null) {
      missing.push(symbol);
      return;
    }
    contributions.push({
      key: `${index}`, label: symbol, symbol, exposure: metric.marketValue, beta: stat.beta,
      contribution: (metric.marketValue / nav) * stat.beta,
    });
  });
  contributions.sort((a, b) => b.contribution - a.contribution);
  const beta = contributions.reduce((sum, item) => sum + item.contribution, 0);
  const cap = typeof stats.cap === 'number' ? stats.cap : null;
  return {
    beta,
    cap,
    capSetOn: stats.capSetOn,
    over: cap === null ? 0 : Math.max(0, beta - cap),
    contributions,
    missing,
    asOf: stats.asOf,
  };
}

export async function fetchBetaStats(endpoint: string, signal?: AbortSignal): Promise<BetaStats | null> {
  const response = await fetch(endpoint, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.json() as { beta?: BetaStats | null };
  return body?.beta && typeof body.beta === 'object' && body.beta.symbols ? body.beta : null;
}

/** 30 分钟取一次单只 Beta（日线口径，一天内基本不变）。取不到给 null。 */
export function useBetaStats(): BetaStats | null {
  const [stats, setStats] = useState<BetaStats | null>(null);
  useEffect(() => {
    const endpoint = getServerPortfolioBetaUrl() || '/api/portfolio/beta';
    const controller = new AbortController();
    let stopped = false;
    const pull = async () => {
      try {
        const next = await fetchBetaStats(endpoint, controller.signal);
        if (!stopped) setStats(next);
      } catch (error) {
        if (!stopped && !(error instanceof DOMException && error.name === 'AbortError')) setStats(null);
      }
    };
    const stop = pollWhileVisible(() => void pull(), PORTFOLIO_BETA_REFRESH_MS);
    return () => {
      stopped = true;
      controller.abort();
      stop();
    };
  }, []);
  return stats;
}
