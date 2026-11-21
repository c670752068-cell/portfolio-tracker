// TQQQ 开仓闸门（网页侧）：闸门由服务器算（deploy/tqqq-gate.mjs），这里只取数、展示、覆盖决策标签。
// 规则：VIX 收盘 ≥ 36 且 SPY 离 52 周高点回撤 ≥ 10% 且 SPY 200 日线没下行，才允许开仓 TQQQ；
// 其他任何情况都不允许。分三批，每批 = 上限的 1/3。
import { useEffect, useState } from 'react';
import type { DecisionAction } from './decisionAction';
import { pollWhileVisible } from './pollWhileVisible';
import { getServerTqqqGateUrl } from './runtimeConfig';
import type { PortfolioMetrics } from './types';

export interface TqqqGateCondition {
  id: 'vix' | 'spy' | 'trend';
  label: string;
  value: number;
  threshold: number;
  met: boolean;
  text: string;
}

export interface TqqqGate {
  state: 'open' | 'closed' | 'unknown';
  reason?: string;
  asOf?: string | null;
  config?: { maxWeightPct: number; batches: number; batchGapSessions: number; vixCloseMin: number; spyDrawdownMinPct: number };
  conditions?: TqqqGateCondition[];
  spy?: { close: number; high: number; highDate: string; drawdownPct: number; slopePct: number };
  vix?: { close: number };
  batchesUnlocked?: number;
  allowedWeightPct?: number;
  nextBatchInSessions?: number | null;
  preview?: { vix: number; spy: number; drawdownPct: number; wouldOpen: boolean } | null;
}

/**
 * 只看 QQQ 跌了就抄 TQQQ 的历史教训（QQQ×3 模拟，买入后一年内最深再跌）：
 * QQQ 跌 10% 但 SPY 跌不到 7%、VIX 低于 25 时买入 —— 2000-03 再跌 98%，2022-01 再跌 73%。
 */
export const ITCH_WORST_CASES = [
  { when: '2022-01', drawdown: 0.73 },
  { when: '2000-03', drawdown: 0.98 },
] as const;

export const TQQQ_GATE_REFRESH_MS = 60_000;

export function parseTqqqGate(value: unknown): TqqqGate {
  const gate = (value as { gate?: unknown } | null)?.gate as TqqqGate | undefined;
  if (!gate || !['open', 'closed', 'unknown'].includes(gate.state)) return { state: 'unknown', reason: '闸门数据格式不对' };
  return gate;
}

/** 取不到、格式不对、过期，一律按关闭处理：宁可错过，不可乱开。 */
export function gateIsOpen(gate: TqqqGate | null | undefined): boolean {
  return gate?.state === 'open';
}

/** 账户里 TQQQ 正股的市值（期权另有 3% 额度，不算在这里）。 */
export function tqqqSharesValue(metrics: PortfolioMetrics | null): number {
  if (!metrics) return 0;
  return metrics.holdingsMetrics
    .filter((metric) => metric.holding.assetType !== 'option' && metric.holding.symbol.trim().toUpperCase() === 'TQQQ')
    .reduce((sum, metric) => sum + Math.abs(metric.marketValue), 0);
}

export interface TqqqRoom {
  nav: number;
  heldValue: number;
  heldPct: number;
  /** 这一批允许 TQQQ 正股最多占到的总资产百分比；闸门关闭是 0。 */
  allowedPct: number;
  allowedValue: number;
  /** 还能买多少；闸门关闭或已经超了是 0。 */
  roomValue: number;
  overValue: number;
  /** 闸门关闭时：如果手痒买满上限，按历史最坏情况会亏多少。 */
  itchBuyValue: number;
  itchLossRange: [number, number];
}

export function tqqqRoom(gate: TqqqGate | null, metrics: PortfolioMetrics | null): TqqqRoom | null {
  if (!metrics || !(metrics.totalValue > 0)) return null;
  const nav = metrics.totalValue;
  const heldValue = tqqqSharesValue(metrics);
  const allowedPct = gateIsOpen(gate) ? gate!.allowedWeightPct ?? 0 : 0;
  const allowedValue = (nav * allowedPct) / 100;
  const maxPct = gate?.config?.maxWeightPct ?? 20;
  const itchBuyValue = (nav * maxPct) / 100;
  return {
    nav,
    heldValue,
    heldPct: (heldValue / nav) * 100,
    allowedPct,
    allowedValue,
    roomValue: Math.max(0, allowedValue - heldValue),
    overValue: gateIsOpen(gate) ? Math.max(0, heldValue - allowedValue) : 0,
    itchBuyValue,
    itchLossRange: [itchBuyValue * ITCH_WORST_CASES[0].drawdown, itchBuyValue * ITCH_WORST_CASES[1].drawdown],
  };
}

/**
 * 决策页 TQQQ 的标签由闸门说了算：关着就是「禁止开仓」，哪怕通道、Z、CNN 都说到买点；
 * 开着就写允许第几批。已经触发的卖出、数据核查类结论不覆盖。其他标的不动。
 */
export function applyTqqqGate(action: DecisionAction, symbol: string, gate: TqqqGate | null): DecisionAction {
  if (symbol.trim().toUpperCase() !== 'TQQQ' || action.kind === 'sell') return action;
  if (gateIsOpen(gate)) {
    const batch = `第 ${gate!.batchesUnlocked}/${gate!.config?.batches ?? 3} 批`;
    return {
      kind: 'buy',
      label: `闸门开 · 允许${batch}`,
      reason: 'VIX 收盘、SPY 回撤、200 日线三个条件都满足',
      next: `TQQQ 正股最多到总资产 ${(gate!.allowedWeightPct ?? 0).toFixed(1)}%，分批买，不一次买满`,
      detail: action.detail,
    };
  }
  const missing = gate?.conditions?.filter((item) => !item.met).map((item) => item.text) ?? [];
  return {
    kind: 'wait',
    label: '闸门关闭 · 禁止开仓',
    reason: missing.length ? missing.join('；') : gate?.reason || '闸门数据取不到，按关闭处理',
    next: '只有 VIX 收盘 ≥ 36 且 SPY 回撤 ≥ 10% 才允许开仓；价格看起来再便宜也不买',
    detail: action.detail,
  };
}

export async function fetchTqqqGate(endpoint: string, signal?: AbortSignal): Promise<TqqqGate> {
  const response = await fetch(endpoint, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return parseTqqqGate(await response.json());
}

/** 60 秒取一次；失败时给 unknown（按关闭处理），不沿用可能已经过期的「开」。 */
export function useTqqqGate(): TqqqGate | null {
  const [gate, setGate] = useState<TqqqGate | null>(null);
  useEffect(() => {
    const endpoint = getServerTqqqGateUrl() || '/api/portfolio/tqqq-gate';
    const controller = new AbortController();
    let stopped = false;
    const pull = async () => {
      try {
        const next = await fetchTqqqGate(endpoint, controller.signal);
        if (!stopped) setGate(next);
      } catch (error) {
        if (!stopped && !(error instanceof DOMException && error.name === 'AbortError')) {
          setGate({ state: 'unknown', reason: '闸门数据暂时取不到' });
        }
      }
    };
    const stop = pollWhileVisible(() => void pull(), TQQQ_GATE_REFRESH_MS);
    return () => {
      stopped = true;
      controller.abort();
      stop();
    };
  }, []);
  return gate;
}
