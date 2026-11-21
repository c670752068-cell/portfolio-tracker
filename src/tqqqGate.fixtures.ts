// 测试用的虚构闸门读数（数值仿 2026-11-20 收盘，不含任何持仓数据）
import type { TqqqGate } from './tqqqGate';

const CONFIG = { maxWeightPct: 20, batches: 3, batchGapSessions: 10, vixCloseMin: 36, spyDrawdownMinPct: 10 };
export const CLOSED: TqqqGate = {
  state: 'closed', asOf: '2026-11-20', config: CONFIG, batchesUnlocked: 0, allowedWeightPct: 0,
  conditions: [
    { id: 'vix', label: 'VIX 收盘', value: 35.89, threshold: 36, met: false, text: 'VIX 收盘 35.89（要 ≥ 36）' },
    { id: 'spy', label: 'SPY 回撤', value: -11.5, threshold: -10, met: true, text: 'SPY 离 52 周高点 -11.5%（要 ≤ -10%）' },
    { id: 'trend', label: 'SPY 200 日线', value: 0.87, threshold: -0.5, met: true, text: 'SPY 200 日线 20 日变化 +0.87%' },
  ],
};
export const OPEN: TqqqGate = {
  ...CLOSED, state: 'open', batchesUnlocked: 1, allowedWeightPct: 20 / 3, nextBatchInSessions: 10,
  conditions: CLOSED.conditions!.map((item) => ({ ...item, met: true })),
};
