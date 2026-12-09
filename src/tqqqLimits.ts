// TQQQ 真正还能买多少 = 几个上限里最小的那个（2026-12-08 加了第 4 个：QQQ 通道，见 channelEntryGate.ts）（2026-11-21 用户确认：总仓位、Beta 优先于分档）：
//   1. 分档上限：这一档 TQQQ 最多占总资产多少（tqqqGate）
//   2. 总仓位上限：仓位（现金和 SGOV 这类算空仓）不能超过当前上限（positionGuard，30/40/50%）
//   3. Beta 上限：组合 Beta 不能超过用户定的极限（portfolioBeta）；买 $X 的 TQQQ，Beta 增加 X / 总资产 × TQQQ 的 Beta
// 另外，用户切到「熊市」视角时，TQQQ 一律不开（只加 QQQM）。
import type { TqqqChannelCap } from './channelEntryGate';
import type { SmartMoneyBlock } from './fedWatch';
import type { PortfolioBeta } from './portfolioBeta';
import type { PositionGuard } from './positionGuard';
import { FALLBACK_TQQQ_STEPS, tqqqRoom, tqqqStepsFor, type TqqqGate } from './tqqqGate';
import type { PortfolioMetrics } from './types';

export type TqqqLimitKind = 'ladder' | 'total' | 'beta' | 'bear' | 'channel' | 'fed';

export interface TqqqLimitLine {
  kind: TqqqLimitKind;
  label: string;
  /** 这一条单独允许再买多少；null = 数据不全，不参与 */
  room: number | null;
  text: string;
}

export interface TqqqLimits {
  /** 三条（熊市视角时四条）里最小的 */
  room: number;
  /** 卡住的是哪一条（room 由它决定） */
  binding: TqqqLimitKind | null;
  lines: TqqqLimitLine[];
  /** 总仓位或 Beta 还没算出来：先按不能买处理（宁可错过，不可乱买），room 为 0 */
  pending: boolean;
  /** QQQ 通道那把锁（2026-12-08）；没传就是 undefined */
  channel?: TqqqChannelCap;
  /** 聪明钱报警（押加息 ≥ 75bp）：TQQQ 不开；没报警 = null / undefined */
  fed?: SmartMoneyBlock | null;
}

export function tqqqLimits({ gate, metrics, guard, beta, tqqqBeta, bearMode = false, channel, fed = null }: {
  gate: TqqqGate | null;
  metrics: PortfolioMetrics | null;
  guard: PositionGuard | null;
  beta: PortfolioBeta | null;
  tqqqBeta: number | null;
  bearMode?: boolean;
  /** QQQ 通道上限（QQQ 击穿 + 标普确认 → 10%，再低 5% → 20%） */
  channel?: TqqqChannelCap;
  /** 聪明钱报警（fedWatch.smartMoneyBlock）：TQQQ 一律不开 */
  fed?: SmartMoneyBlock | null;
}): TqqqLimits | null {
  const ladder = tqqqRoom(gate, metrics);
  if (!ladder || !metrics) return null;
  const nav = metrics.totalValue;
  const lines: TqqqLimitLine[] = [];

  lines.push({
    kind: 'ladder', label: '分档', room: ladder.roomValue,
    text: ladder.allowedPct > 0
      ? `这一步 TQQQ 最多 ${ladder.allowedPct}%，现在 ${ladder.heldPct.toFixed(1)}%`
      : '这一步不开 TQQQ',
  });

  if (guard && guard.capPct !== null) {
    const room = Math.max(0, ((guard.capPct - guard.positionPct) / 100) * (guard.basis?.base ?? nav));
    lines.push({
      kind: 'total', label: '总仓位', room,
      text: `仓位 ${guard.positionPct.toFixed(1)}%，上限 ${guard.capPct}%${guard.overPct !== null ? `，超了 ${guard.overPct.toFixed(1)} 个点` : ''}`,
    });
  } else {
    lines.push({ kind: 'total', label: '总仓位', room: null, text: '总仓位上限暂时算不出来' });
  }

  if (beta && beta.cap !== null && tqqqBeta && tqqqBeta > 0) {
    const room = Math.max(0, ((beta.cap - beta.beta) / tqqqBeta) * nav);
    lines.push({
      kind: 'beta', label: 'Beta', room,
      text: `组合 Beta ${beta.beta.toFixed(2)}，上限 ${beta.cap.toFixed(2)}${beta.over >= 0.005 ? '，超了' : beta.cap - beta.beta < 0.005 ? '，已到上限' : ''}`,
    });
  } else {
    lines.push({ kind: 'beta', label: 'Beta', room: null, text: 'Beta 暂时算不出来' });
  }

  // 熊市视角：按熊市台阶表（回调档不买，深档减半，TQQQ 到 −15% 才少量）
  if (bearMode) {
    const found = gate?.tier !== undefined && gate.spy
      ? tqqqStepsFor(gate.config?.steps ?? FALLBACK_TQQQ_STEPS, gate.tier, gate.spy.drawdownPct, 'bear')
      : null;
    const pct = found ? found.rows[found.index].tqqq : 0;
    lines.push({
      kind: 'bear', label: '熊市表', room: Math.max(0, (pct / 100) * nav - ladder.heldValue),
      text: pct > 0 ? `熊市表：这一步 TQQQ 最多 ${pct}%` : '熊市表：这一步不开 TQQQ',
    });
  }

  if (channel) {
    lines.push({
      kind: 'channel', label: 'QQQ 通道', room: Math.max(0, (channel.capPct / 100) * nav - ladder.heldValue),
      text: channel.text,
    });
  }

  if (fed) lines.push({ kind: 'fed', label: '债券报警', room: 0, text: fed.text });

  let room = Infinity;
  let binding: TqqqLimitKind | null = null;
  // 并列为 0 时，先报更根本的原因：熊市视角 > 债券报警 > QQQ 通道 > 分档没开 > 总仓位 > Beta
  const order: TqqqLimitKind[] = ['bear', 'fed', 'channel', 'ladder', 'total', 'beta'];
  for (const kind of order) {
    const line = lines.find((item) => item.kind === kind);
    if (!line || line.room === null) continue;
    if (line.room < room) { room = line.room; binding = kind; }
  }
  // 分档开着、但总仓位或 Beta 还没算出来（页面刚打开、数据在路上）：先不给额度
  const pending = ladder.roomValue > 0 && lines.some((line) => (line.kind === 'total' || line.kind === 'beta') && line.room === null);
  if (pending) return { room: 0, binding: null, lines, pending, channel, fed };
  return { room: Number.isFinite(room) ? room : 0, binding, lines, pending, channel, fed };
}

/** 决策页、提醒里用的一句话：为什么现在不能买 / 还能买多少。 */
export function tqqqLimitNote(limits: TqqqLimits | null, money: (value: number) => string): string | null {
  if (!limits) return null;
  if (limits.pending) return '现在不能买 TQQQ：总仓位或 Beta 还没核对完，先别买';
  if (limits.room > 0) return `几个上限里最小的允许再买 ${money(limits.room)}`;
  const line = limits.lines.find((item) => item.kind === limits.binding);
  return line ? `现在不能买 TQQQ：${line.label}卡住了（${line.text}）` : null;
}
