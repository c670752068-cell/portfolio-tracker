// 美联储观察的取数（服务器 6 小时抓一次 FRED + 亚特兰大联储，见 deploy/fed-watch.mjs）。
// FRED 的标普 / 纳指收盘晚 1–2 天，「现在离高点多少」用行情代理的实时 ^GSPC / ^NDX 补上（每分钟）。
import { useEffect, useMemo, useState } from 'react';
import { buildFedView, withLiveIndex, type FedView, type FedWatchData, type LiveIndexLevels } from './fedWatch';
import { pollWhileVisible } from './pollWhileVisible';
import { getServerFedWatchUrl, getServerQuoteProxyUrl } from './runtimeConfig';

const easternDate = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso));

/** 行情代理返回 → 实时标普 / 纳指；标了 stale 的不用 */
export function liveIndexLevelsFrom(body: unknown): LiveIndexLevels | null {
  const rows = Array.isArray((body as { quotes?: unknown })?.quotes) ? (body as { quotes: Record<string, unknown>[] }).quotes : [];
  const pick = (symbol: string) => {
    const row = rows.find((item) => String(item?.symbol ?? '').toUpperCase() === symbol);
    const price = typeof row?.price === 'number' && Number.isFinite(row.price) && row.price > 0 && row.stale !== true ? row.price : null;
    const time = typeof row?.priceTime === 'string' && !Number.isNaN(Date.parse(row.priceTime)) ? row.priceTime : null;
    return { price, time };
  };
  const spx = pick('^GSPC');
  const ndx = pick('^NDX');
  const time = spx.time ?? ndx.time;
  if (!time || (spx.price === null && ndx.price === null)) return null;
  return { date: easternDate(time), spx: spx.price, ndx: ndx.price };
}

function useLiveIndexLevels(): LiveIndexLevels | null {
  const [live, setLive] = useState<LiveIndexLevels | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const endpoint = getServerQuoteProxyUrl() || '/api/quotes';
    const pull = () => {
      void fetch(`${endpoint}?symbols=%5EGSPC,%5ENDX`, { cache: 'no-store', signal: controller.signal })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
        .then((body: unknown) => { if (!controller.signal.aborted) setLive((previous) => liveIndexLevelsFrom(body) ?? previous); })
        .catch(() => { /* 取不到就用 FRED 收盘 */ });
    };
    const stop = pollWhileVisible(pull, 60_000);
    return () => { controller.abort(); stop(); };
  }, []);
  return live;
}

export function useFedWatch(): { view: FedView | null; data: FedWatchData | null; loading: boolean; error: string } {
  const [state, setState] = useState<{ data: FedWatchData | null; loading: boolean; error: string }>({ data: null, loading: true, error: '' });
  useEffect(() => {
    const controller = new AbortController();
    const load = () => fetch(getServerFedWatchUrl() || '/api/portfolio/fed', { signal: controller.signal, cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((body: { fed?: FedWatchData | null; error?: string }) => setState({ data: body.fed ?? null, loading: false, error: body.fed ? '' : body.error || '暂时取不到' }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState((previous) => ({ ...previous, loading: false, error: '暂时取不到' }));
      });
    void load();
    // 页面一直开着：每小时再取一次（服务器有缓存，不会频繁打外部数据源）
    const timer = window.setInterval(() => { void load(); }, 60 * 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, []);
  const live = useLiveIndexLevels();
  const data = useMemo(() => withLiveIndex(state.data, live), [state.data, live]);
  const view = useMemo(() => buildFedView(data), [data]);
  return { view, data, loading: state.loading, error: state.error };
}
