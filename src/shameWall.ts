// 耻辱柱的数据类型和取数（服务器算：deploy/shame-wall.mjs）。
import { useEffect, useState } from 'react';
import { getServerShameWallUrl } from './runtimeConfig';

export interface ShameBuy {
  date: string | null;
  qty: number | null;
  price: number | null;
  tier: number | null;
  vix: number | null;
  cnn: number | null;
  qqqDrawdownPct: number | null;
}

export interface ShameEntry {
  key: string;
  status: 'held' | 'sold';
  symbol: string;
  label: string;
  assetType: 'stock' | 'option';
  cost: number;
  /** 卖价待补（期权卖出没有成交价）时这三项是 null */
  value: number | null;
  pnl: number | null;
  pnlPct: number | null;
  pricePending?: boolean;
  /** 已卖的：最后一笔卖出的日期 */
  soldAt?: string | null;
  buys: ShameBuy[];
  lesson: string | null;
}

export interface ShameWallData {
  minLossPct: number;
  count: number;
  totalLoss: number;
  /** 已卖（确认亏损）几笔、合计；还拿着的浮亏合计 */
  soldCount?: number;
  soldLoss?: number;
  heldLoss?: number;
  entries: ShameEntry[];
}

export function useShameWall(): { wall: ShameWallData | null; loading: boolean; error: string } {
  const [state, setState] = useState<{ wall: ShameWallData | null; loading: boolean; error: string }>({ wall: null, loading: true, error: '' });
  useEffect(() => {
    const controller = new AbortController();
    const endpoint = getServerShameWallUrl() || '/api/portfolio/shame-wall';
    fetch(endpoint, { signal: controller.signal, cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((body: { wall?: ShameWallData | null; error?: string }) => setState({ wall: body.wall ?? null, loading: false, error: body.wall ? '' : body.error || '暂时算不出来' }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState({ wall: null, loading: false, error: '暂时取不到' });
      });
    return () => controller.abort();
  }, []);
  return state;
}
