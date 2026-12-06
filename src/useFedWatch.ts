// 美联储观察的取数（服务器 6 小时抓一次 FRED + 亚特兰大联储，见 deploy/fed-watch.mjs）。
import { useEffect, useMemo, useState } from 'react';
import { buildFedView, type FedView, type FedWatchData } from './fedWatch';
import { getServerFedWatchUrl } from './runtimeConfig';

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
  const view = useMemo(() => buildFedView(state.data), [state.data]);
  return { view, data: state.data, loading: state.loading, error: state.error };
}
