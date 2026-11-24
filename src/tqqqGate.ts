// TQQQ 分档开仓（网页侧）：档位由服务器算（deploy/tqqq-gate.mjs），这里只取数、展示、覆盖决策标签。
// 规则：以 SPY 回撤为主、VIX 收盘为确认，分 0～4 档；第 2/3/4 档 TQQQ 总仓位上限 15% / 20% / 30%（硬顶）。
// 一档一批、两次升档至少隔 5 个交易日；SPY 200 日线走下坡降一档。第 0/1 档不开 TQQQ。
// 档内台阶（2026-11-24 muse 报告）：每跌 2.5% 一个台阶，QQQM / TQQQ / 期权各给多少见 TQQQ_STEPS。
import { useEffect, useState } from 'react';
import type { DecisionAction } from './decisionAction';
import { pollWhileVisible } from './pollWhileVisible';
import { getServerTqqqGateUrl } from './runtimeConfig';
import { capitalBase, committedShares } from './capitalBase';
import type { PortfolioMetrics } from './types';

export interface TqqqGateCondition {
  id: 'vix' | 'spy' | 'trend';
  label: string;
  value: number;
  threshold: number;
  met: boolean;
  text: string;
}

export interface TqqqTier {
  tier: number;
  name: string;
  spyDrawdownMinPct: number;
  vixCloseMin: number | null;
  tqqqCapPct: number;
  qqqm: string;
  /** 这一档最多能用掉期权预算的比例：0 = 不买；0.5 = 一半；1 = 全部。只买 QQQ 深实值长期期权 */
  optionsShare?: number;
}

/** 档内一个台阶：SPY 跌到 at% 时，QQQM / TQQQ / 期权成本各最多占总资产多少（三者相加 = total） */
export interface TqqqStep {
  tier: number;
  at: number;
  total: number;
  qqqm: number;
  tqqq: number;
  options: number;
  first: string;
  avoid: string;
}
export type TqqqStepTable = 'bull' | 'bear';
export interface TqqqSteps { bull: TqqqStep[]; bear: TqqqStep[] }

const step = (tier: number, at: number, total: number, qqqm: number, tqqq: number, options: number, first: string, avoid: string): TqqqStep => ({ tier, at, total, qqqm, tqqq, options, first, avoid });
const NO_LEVER = 'TQQQ、期权';
const ONLY_QQQ_OPTIONS = 'TQQQ 期权、个股期权';
/** 和服务器 deploy/tqqq-gate.mjs 的 TQQQ_STEPS 一样（有测试对齐）；服务器没给时用 */
export const FALLBACK_TQQQ_STEPS: TqqqSteps = {
  bull: [
    step(0, 0, 0, 0, 0, 0, 'QQQM 定投', 'TQQQ、期权、追高'),
    step(1, 5, 0, 0, 0, 0, '观望', NO_LEVER),
    step(1, 7.5, 5, 5, 0, 0, 'QQQM', NO_LEVER),
    step(1, 10, 10, 10, 0, 0, 'QQQM', NO_LEVER),
    step(2, 10, 10, 10, 0, 0, 'QQQM', NO_LEVER),
    step(2, 12.5, 20, 11.25, 7.5, 1.25, 'TQQQ', ONLY_QQQ_OPTIONS),
    step(2, 15, 30, 12.5, 15, 2.5, 'TQQQ', ONLY_QQQ_OPTIONS),
    step(3, 15, 30, 12.5, 15, 2.5, '先不加，等 −17.5%', ONLY_QQQ_OPTIONS),
    step(3, 17.5, 35, 13.75, 17.5, 3.75, 'TQQQ', ONLY_QQQ_OPTIONS),
    step(3, 20, 40, 15, 20, 5, 'QQQ 期权', ONLY_QQQ_OPTIONS),
    step(4, 20, 40, 15, 20, 5, 'TQQQ', ONLY_QQQ_OPTIONS),
    step(4, 22.5, 45, 15, 25, 5, 'TQQQ', ONLY_QQQ_OPTIONS),
    step(4, 25, 50, 15, 30, 5, 'TQQQ', ONLY_QQQ_OPTIONS),
  ],
  bear: [
    step(0, 0, 0, 0, 0, 0, 'QQQM 定投', 'TQQQ、期权、追高'),
    step(1, 5, 0, 0, 0, 0, '观望', NO_LEVER),
    step(1, 7.5, 0, 0, 0, 0, '观望', NO_LEVER),
    step(1, 10, 0, 0, 0, 0, '观望', NO_LEVER),
    step(2, 10, 5, 5, 0, 0, 'QQQM', NO_LEVER),
    step(2, 12.5, 10, 10, 0, 0, 'QQQM', NO_LEVER),
    step(2, 15, 15, 15, 0, 0, 'QQQM', NO_LEVER),
    step(3, 15, 15, 12.5, 2.5, 0, 'TQQQ 小量', '期权'),
    step(3, 20, 20, 10, 7.5, 2.5, 'QQQ 期权', ONLY_QQQ_OPTIONS),
    step(4, 20, 20, 10, 7.5, 2.5, 'TQQQ', ONLY_QQQ_OPTIONS),
    step(4, 25, 25, 10, 12.5, 2.5, 'TQQQ', ONLY_QQQ_OPTIONS),
  ],
};

/** 某一档的全部台阶，和收盘回撤（正数，例如 7.3）已经跌到的那一个的下标；还没到第一个就用第一个。 */
export function tqqqStepsFor(steps: TqqqSteps, tier: number, depthPct: number, table: TqqqStepTable): { rows: TqqqStep[]; index: number } | null {
  const rows = (steps[table] ?? steps.bull).filter((row) => row.tier === tier);
  if (rows.length === 0) return null;
  let index = 0;
  rows.forEach((row, i) => { if (row.at <= Math.abs(depthPct) + 1e-9) index = i; });
  return { rows, index };
}

export interface TqqqGate {
  state: 'open' | 'closed' | 'unknown';
  mode?: 'ladder';
  reason?: string;
  asOf?: string | null;
  config?: {
    maxWeightPct: number;
    batches: number;
    batchGapSessions: number;
    firstTqqqTier?: number;
    slopeFloorPct?: number;
    tiers?: TqqqTier[];
    steps?: TqqqSteps;
  };
  /** 当前允许的档位（已考虑一档一批的间隔） */
  tier?: number;
  tierName?: string;
  /** 只按今天收盘读数算出的档位（已做 200 日线降档），可能比 tier 高（在等间隔） */
  marketTier?: number;
  rawTier?: number;
  qqqm?: string;
  /** 下面 conditions 对应的是哪一档 */
  targetTier?: number;
  conditions?: TqqqGateCondition[];
  spy?: { close: number; high: number; highDate: string; drawdownPct: number; slopePct: number };
  vix?: { close: number };
  batchesUnlocked?: number;
  allowedWeightPct?: number;
  /** 这一档台阶给满时的 TQQQ 上限 */
  tierCapPct?: number;
  /** 现在用的台阶（服务器算；200 日线走下坡时是熊市表） */
  step?: (TqqqStep & { table: TqqqStepTable; next: TqqqStep | null }) | null;
  nextBatchInSessions?: number | null;
  preview?: { vix: number; spy: number; drawdownPct: number; tier?: number; wouldOpen: boolean } | null;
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

/** 分档额度按本金口径：TQQQ 正股取成本和市值里大的，除以本金（总资产 + 浮亏）；跌了不会空出额度。 */
export function tqqqRoom(gate: TqqqGate | null, metrics: PortfolioMetrics | null): TqqqRoom | null {
  if (!metrics || !(metrics.totalValue > 0)) return null;
  const nav = capitalBase(metrics).base;
  const heldValue = committedShares(metrics, 'TQQQ');
  const allowedPct = gateIsOpen(gate) ? gate!.allowedWeightPct ?? 0 : 0;
  const allowedValue = (nav * allowedPct) / 100;
  const maxPct = gate?.config?.maxWeightPct ?? 30;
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

/** 「第 2 档（恐慌）」；读不到档位时给空串。 */
export function tierLabel(gate: TqqqGate | null | undefined): string {
  if (!gate || gate.tier === undefined) return '';
  return `第 ${gate.tier} 档${gate.tierName ? `（${gate.tierName}）` : ''}`;
}

/**
 * 决策页 TQQQ 的标签由分档说了算：第 0/1 档就是「不开 TQQQ」，哪怕通道、Z、CNN 都说到买点；
 * 第 2 档及以上写当前档位和上限。已经触发的卖出、数据核查类结论不覆盖。其他标的不动。
 */
export function applyTqqqGate(action: DecisionAction, symbol: string, gate: TqqqGate | null, limitNote: string | null = null): DecisionAction {
  if (symbol.trim().toUpperCase() !== 'TQQQ' || action.kind === 'sell') return action;
  const label = tierLabel(gate);
  // 分档开着，但总仓位 / Beta / 熊市视角卡住了：仍然不能买（总仓位和 Beta 优先于分档）
  if (gateIsOpen(gate) && limitNote?.startsWith('现在不能买')) {
    return {
      kind: 'wait',
      label: `${label} · 但现在不能买`,
      reason: limitNote,
      next: `分档允许 TQQQ 到 ${(gate!.allowedWeightPct ?? 0).toFixed(0)}%，但总仓位和 Beta 上限优先；先把仓位降下来，或者只加 QQQM`,
      detail: action.detail,
    };
  }
  if (gateIsOpen(gate)) {
    return {
      kind: 'buy',
      label: `${label} · TQQQ 上限 ${(gate!.allowedWeightPct ?? 0).toFixed(0)}%`,
      reason: gate!.conditions?.map((item) => item.text).join('；') || 'SPY 回撤和 VIX 收盘到了 TQQQ 档位',
      next: `这一档只买一批：TQQQ 正股最多到总资产 ${(gate!.allowedWeightPct ?? 0).toFixed(0)}%；升到下一档至少再隔 ${gate!.config?.batchGapSessions ?? 5} 个交易日${limitNote ? `；${limitNote}` : ''}`,
      detail: action.detail,
    };
  }
  const missing = gate?.conditions?.filter((item) => !item.met).map((item) => item.text) ?? [];
  return {
    kind: 'wait',
    label: label ? `${label} · 不开 TQQQ` : '分档读不到 · 不开 TQQQ',
    reason: missing.length ? `进第 ${gate?.targetTier ?? 2} 档还差：${missing.join('；')}` : gate?.reason || '分档数据取不到，按不开处理',
    next: `QQQM ${gate?.qqqm ?? '只做定投'}；TQQQ 要等 SPY 跌 ≥ 10% 且 VIX 收盘 ≥ 30（第 2 档）`,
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
