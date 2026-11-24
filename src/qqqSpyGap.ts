// QQQ 和 SPY 的涨幅差（服务器算：deploy/qqq-spy-gap.mjs）。以 SPY 为基准看年涨幅差：
// 多 5 点超涨、多 10 点赶紧减 QQQ / TQQQ / 科技股；少 5 点才算超跌（只看年涨幅差，不看回撤）。
import { useEffect, useState } from 'react';
import { pollWhileVisible } from './pollWhileVisible';
import { getServerQqqSpyUrl } from './runtimeConfig';

export interface QqqSpyPoint {
  date: string;
  qqq: number;
  spy: number;
  spread: number;
}

export interface QqqSpyGap {
  asOf: string;
  baseDate: string;
  levels: { ok: number; warn: number; urgent: number };
  ytd: { qqqPct: number; spyPct: number; spread: number; level: string; tone: number; label: string; action: string };
  /** 最近一年里反弹起算 QQQ 比 SPY 多涨最多的一段 */
  episode: {
    startDate: string; peakDate: string; qqqPct: number; spyPct: number; spread: number;
    ongoing: boolean; ytdSpreadAtPeak: number | null;
  } | null;
  /** SPY 52 周高点以来，两边各跌多少（SPY 跌不到 3% 时是 null） */
  decline: { highDate: string; qqqPct: number; spyPct: number; extra: number } | null;
  series: QqqSpyPoint[];
}

export function parseQqqSpyGap(value: unknown): QqqSpyGap | null {
  const gap = (value as { gap?: unknown } | null)?.gap as (QqqSpyGap & { available?: boolean }) | null | undefined;
  if (!gap || gap.available === false || !gap.ytd || !Array.isArray(gap.series)) return null;
  return gap;
}

/** tone：2 严重超涨 · 1 超涨 · 0 正常 · −1 超跌 · −2 严重超跌 */
export const GAP_TONE: Record<number, { hex: string; text: string; solid: string }> = {
  2: { hex: '#dc2626', text: 'text-red-600 dark:text-red-400', solid: 'bg-red-600 text-white' },
  1: { hex: '#ea580c', text: 'text-orange-600 dark:text-orange-400', solid: 'bg-orange-500 text-white' },
  0: { hex: '#0d9488', text: 'text-ink-primary', solid: 'bg-neutral/25 text-ink-primary' },
  [-1]: { hex: '#2563eb', text: 'text-blue-600 dark:text-blue-400', solid: 'bg-blue-600 text-white' },
  [-2]: { hex: '#1e3a8a', text: 'text-blue-800 dark:text-blue-300', solid: 'bg-blue-900 text-white' },
};

export const signedPct = (value: number, digits = 1) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)}%`;
export const signedPts = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)} 点`;
/** 2026-06-22 → 6/22 */
export const monthDay = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

/** 「上一轮」一句话：3/30 → 6/22 QQQ +32.3% vs SPY +18.1%，超涨 14.2 点 */
export function episodeText(episode: NonNullable<QqqSpyGap['episode']>): string {
  return `${monthDay(episode.startDate)} → ${monthDay(episode.peakDate)}：QQQ ${signedPct(episode.qqqPct)} vs SPY ${signedPct(episode.spyPct)}，超涨 ${episode.spread.toFixed(1)} 点`;
}

/** 回落段一句话：10/6 高点以来 QQQ −14.3% vs SPY −7.3%，QQQ 多跌 7.0 点 */
export function declineText(decline: NonNullable<QqqSpyGap['decline']>): string {
  const more = decline.extra < 0;
  return `${monthDay(decline.highDate)} 高点以来：QQQ ${signedPct(decline.qqqPct)} vs SPY ${signedPct(decline.spyPct)}，QQQ ${more ? '多跌' : '少跌'} ${Math.abs(decline.extra).toFixed(1)} 点`;
}

/** 30 分钟取一次，失败保留上一份。 */
export function useQqqSpyGap(): { gap: QqqSpyGap | null; failed: boolean } {
  const [state, setState] = useState<{ gap: QqqSpyGap | null; failed: boolean }>({ gap: null, failed: false });
  useEffect(() => {
    const controller = new AbortController();
    const endpoint = getServerQqqSpyUrl() || '/api/portfolio/qqq-spy';
    const pull = () => {
      fetch(endpoint, { signal: controller.signal, cache: 'no-store' })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
        .then((body: unknown) => {
          const gap = parseQqqSpyGap(body);
          setState((prev) => ({ gap: gap ?? prev.gap, failed: gap === null && prev.gap === null }));
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') return;
          setState((prev) => ({ gap: prev.gap, failed: prev.gap === null }));
        });
    };
    const stop = pollWhileVisible(pull, 30 * 60_000);
    return () => { controller.abort(); stop(); };
  }, []);
  return state;
}
