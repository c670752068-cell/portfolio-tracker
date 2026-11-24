// 测试用的虚构分档读数（数值仿 2026-11-20 收盘，不含任何持仓数据）
import type { TqqqGate, TqqqTier } from './tqqqGate';

export const TIERS: TqqqTier[] = [
  { tier: 0, name: '卖出档', spyDrawdownMinPct: 0, vixCloseMin: null, tqqqCapPct: 0, qqqm: '只做定投', optionsShare: 0 },
  { tier: 1, name: '回调', spyDrawdownMinPct: 5, vixCloseMin: null, tqqqCapPct: 0, qqqm: '只做定投', optionsShare: 0 },
  { tier: 2, name: '恐慌', spyDrawdownMinPct: 10, vixCloseMin: 30, tqqqCapPct: 15, qqqm: '可以加', optionsShare: 0.5 },
  { tier: 3, name: '深度恐慌', spyDrawdownMinPct: 15, vixCloseMin: 36, tqqqCapPct: 20, qqqm: '可以加', optionsShare: 1 },
  { tier: 4, name: '极端', spyDrawdownMinPct: 20, vixCloseMin: 45, tqqqCapPct: 30, qqqm: '可以加', optionsShare: 1 },
];
const CONFIG = { maxWeightPct: 30, batches: 3, batchGapSessions: 5, firstTqqqTier: 2, slopeFloorPct: -0.5, tiers: TIERS };

/** 第 2 档：SPY -11.5%、VIX 35.89 → TQQQ 上限 15%；离第 3 档还差 SPY 和 VIX */
export const OPEN: TqqqGate = {
  state: 'open', mode: 'ladder', asOf: '2026-11-20', config: CONFIG,
  tier: 2, tierName: '恐慌', marketTier: 2, rawTier: 2, qqqm: '可以加', targetTier: 3,
  batchesUnlocked: 1, allowedWeightPct: 15, nextBatchInSessions: null,
  spy: { close: 6900, high: 7800, highDate: '2026-10-06', drawdownPct: -11.5, slopePct: 0.79 },
  vix: { close: 35.89 },
  conditions: [
    { id: 'spy', label: 'SPY 回撤', value: -11.5, threshold: -15, met: false, text: 'SPY 离 52 周高点 -11.5%（第 3 档要 ≤ -15%）' },
    { id: 'vix', label: 'VIX 收盘', value: 35.89, threshold: 36, met: false, text: 'VIX 收盘 35.89（第 3 档要 ≥ 36）' },
    { id: 'trend', label: 'SPY 200 日线', value: 0.79, threshold: -0.5, met: true, text: 'SPY 200 日线 20 日变化 +0.79%（低于 -0.5% 按熊市降一档）' },
  ],
};

/** 第 1 档：SPY -7%、VIX 28 → 只加 QQQM，不开 TQQQ */
export const CLOSED: TqqqGate = {
  ...OPEN, state: 'closed', tier: 1, tierName: '回调', marketTier: 1, rawTier: 1, targetTier: 2,
  batchesUnlocked: 0, allowedWeightPct: 0,
  spy: { ...OPEN.spy!, drawdownPct: -7 },
  vix: { close: 28 },
  conditions: [
    { id: 'spy', label: 'SPY 回撤', value: -7, threshold: -10, met: false, text: 'SPY 离 52 周高点 -7.0%（第 2 档要 ≤ -10%）' },
    { id: 'vix', label: 'VIX 收盘', value: 28, threshold: 30, met: false, text: 'VIX 收盘 28.00（第 2 档要 ≥ 30）' },
    OPEN.conditions![2],
  ],
};
