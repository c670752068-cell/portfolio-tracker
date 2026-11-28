// 总览「市场位置」的实时 SPY、VIX（2026-11-28 用户要求和日志同步、以日志为准）：
// 和日志页顶部同一个行情代理、同一个解析（parseStatusQuotes），盘前 / 盘中 / 盘后 / 夜盘 / 休市都给当时的价。
// 分档本身仍按收盘确认（tqqq-gate），这里只负责「现在」的读数。
import { useEffect, useState } from 'react';
import { parseStatusQuotes } from './marketStatusBar';
import { pollWhileVisible } from './pollWhileVisible';
import { getServerQuoteProxyUrl } from './runtimeConfig';

export interface LiveIndex {
  spy: number | null;
  vix: number | null;
  /** pre / regular / post / overnight / closed */
  session: string | null;
}

const REFRESH_MS = 60_000;

/** 行情代理的返回 → 实时读数；标了 stale 的价不用（宁可退回收盘价）。 */
export function liveIndexFrom(body: unknown): LiveIndex | null {
  const quotes = parseStatusQuotes(body);
  const usable = (quote: typeof quotes.spy) => (quote && quote.stale !== true && quote.price !== null && quote.price > 0 ? quote.price : null);
  const spy = usable(quotes.spy);
  const vix = usable(quotes.vix);
  if (spy === null && vix === null) return null;
  return { spy, vix, session: quotes.session };
}

export function useLiveIndexQuotes(): LiveIndex | null {
  const [live, setLive] = useState<LiveIndex | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const endpoint = getServerQuoteProxyUrl() || '/api/quotes';
    const pull = () => {
      void fetch(`${endpoint}?symbols=SPY,%5EVIX`, { cache: 'no-store', signal: controller.signal })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
        .then((body: unknown) => { if (!controller.signal.aborted) setLive(liveIndexFrom(body)); })
        .catch(() => { /* 取不到就保留上一份；都没有时面板按收盘价显示 */ });
    };
    const stop = pollWhileVisible(pull, REFRESH_MS);
    return () => { controller.abort(); stop(); };
  }, []);
  return live;
}
