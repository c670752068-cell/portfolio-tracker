// TQQQ 分档与仓位模块的数据整理（2026-11-22 按 ChatGPT 设计稿重做）：
// 买入状态（TQQQ / QQQM / 期权）、当前总仓位、市场位置（SPY / VIX 刻度尺、五档）、情景亏损。
// 只做计算，不画界面；界面在 components/TqqqLadderPanel.tsx。
import { capitalBase, committedShares } from './capitalBase';
import type { LiveIndex } from './liveIndexQuotes';
import { SESSION_LABELS } from './marketStatusBar';
import type { PortfolioBeta } from './portfolioBeta';
import type { PositionGuard } from './positionGuard';
import type { SellWatch } from './sellWatch';
import { FALLBACK_TQQQ_STEPS, gateIsOpen, tqqqStepsFor, type TqqqGate, type TqqqStep, type TqqqStepTable, type TqqqSteps, type TqqqTier } from './tqqqGate';
import type { TqqqLimits } from './tqqqLimits';
import type { PortfolioMetrics } from './types';

/** 五档颜色：卖出档（青绿，高位该看卖点）→ 紧张 → 恐慌 → 深度恐慌 → 极端。2026-11-22 用户要求更「吓人」：橙、红、暗红都加深 */
export const TIER_COLORS = ['#0d9488', '#f59e0b', '#ea580c', '#dc2626', '#7f1d1d'] as const;

/** SPY 回撤 / VIX 各自对应的严重程度（0–4），用来给数字上色 */
export function spyLevel(drawdownPct: number): number {
  return drawdownPct < 5 ? 0 : drawdownPct < 10 ? 1 : drawdownPct < 15 ? 2 : drawdownPct < 20 ? 3 : 4;
}
export function vixLevel(vix: number): number {
  return vix < 20 ? 0 : vix < 30 ? 1 : vix < 36 ? 2 : vix < 45 ? 3 : 4;
}

export const FALLBACK_TIERS: TqqqTier[] = [
  { tier: 0, name: '卖出档', spyDrawdownMinPct: 0, vixCloseMin: null, tqqqCapPct: 0, qqqm: '只做定投', optionsShare: 0 },
  { tier: 1, name: '回调', spyDrawdownMinPct: 5, vixCloseMin: null, tqqqCapPct: 0, qqqm: '只做定投', optionsShare: 0 },
  { tier: 2, name: '恐慌', spyDrawdownMinPct: 10, vixCloseMin: 30, tqqqCapPct: 15, qqqm: '可以加', optionsShare: 0.5 },
  { tier: 3, name: '深度恐慌', spyDrawdownMinPct: 15, vixCloseMin: 36, tqqqCapPct: 20, qqqm: '可以加', optionsShare: 1 },
  { tier: 4, name: '极端', spyDrawdownMinPct: 20, vixCloseMin: 45, tqqqCapPct: 30, qqqm: '可以加', optionsShare: 1 },
];

export interface Decision {
  key: 'TQQQ' | 'QQQM' | '期权';
  allowed: boolean;
  /** 「最多 $X」或原因；金额单独给，界面加粗 */
  detail: string;
  amount: number | null;
}

export interface TierDetail {
  index: number;
  name: string;
  /** current = 现在这一档；next = 下一档；other */
  role: 'current' | 'next' | 'other';
  spyGap: string;
  spyTarget: string;
  vixGap: string;
  vixTarget: string;
  tqqqRoom: number;
  tqqqNote: string;
  /** 规则本身（大字）和现在的值（小字）、满足没有 */
  spyRule: string;
  spyRulePrice: string;
  spyNow: string;
  spyMet: boolean;
  vixRule: string;
  vixNow: string;
  vixMet: boolean | null;
  /** 这一档 TQQQ 正股占总资产的上限（%），0 = 不开 */
  capPct: number;
  heldPct: number;
  /** 按分档本身还能加多少（不看总仓位 / Beta） */
  tierAddPct: number;
  tierAddValue: number;
  /** 卡住的原因（总仓位 / Beta）；空串 = 没卡 */
  blockedBy: string;
  qqqm: string;
  optionsShare: number;
  /** 这一档能买 / 不能买什么（档内台阶）；没有台阶表时是 null */
  plan: TierPlan | null;
}

/**
 * 每一档能买什么（2026-11-24 按 muse 报告改成档内台阶）：每跌 2.5% 一个台阶，
 * QQQM / TQQQ / 期权成本各最多占总资产多少；只写结论，不写原因。
 * 当前档看「这一步」（收盘已跌到的台阶）；别的档看「这一档最多」（台阶给满）。
 */
export interface TierPlan {
  /** 这一档的全部台阶 */
  steps: TqqqStep[];
  /** 高亮哪一个台阶 */
  active: number;
  mode: 'now' | 'max';
  /** 用来显示的那一行（这一步 / 这一档最多） */
  row: TqqqStep;
  table: TqqqStepTable;
  /** 一句提醒（回调档：买了也赚不到多少） */
  note?: string;
  /** 当前档：实时读数到了另一个台阶（还没收盘确认） */
  liveStep?: { label: string; row: TqqqStep };
}

export function tierPlan(steps: TqqqSteps, tier: number, depthPct: number, table: TqqqStepTable, current: boolean): TierPlan | null {
  const found = tqqqStepsFor(steps, tier, depthPct, table);
  if (!found) return null;
  const active = current ? found.index : found.rows.length - 1;
  return {
    steps: found.rows,
    active,
    mode: current ? 'now' : 'max',
    row: found.rows[active],
    table,
    note: tier === 1 ? '回调买了也赚不到多少 · 仓位放小，基本不买' : undefined,
  };
}

export interface RulerTick { at: number; label: string; price?: string }

export interface LadderModel {
  ready: boolean;
  tier: number | null;
  tierName: string;
  tiers: TqqqTier[];
  asOf: string | null;
  /** 总仓位或 Beta 卡住时的原因（空串 = 没卡住） */
  blocked: string;
  decisions: Decision[];
  pauseNote: boolean;
  position: {
    pct: number; capPct: number | null; over: boolean; deltaPts: number; overValue: number; roomValue: number;
    /** nav = 今天的总资产；base = 本金（总资产 + 浮亏）；下面的占比都是「成本和市值取大 ÷ 本金」 */
    nav: number; base: number; paperLoss: number;
    tqqqPct: number; tqqqValue: number; tqqqOptionValue: number; qqqmPct: number; qqqmValue: number;
    optionCostPct: number; optionCapPct: number; optionOver: boolean; optionOverValue: number; optionCost: number;
    cnn: number | null; signalVix: number | null; panicOpen: boolean | null;
  } | null;
  beta: { value: number; cap: number | null; atCap: boolean } | null;
  /**
   * 市场位置（2026-11-28 起和日志同步）：spy / vix / drawdownPct / 指针用「现在」的读数（日志同一个行情代理，
   * 盘前 / 盘中 / 盘后 / 夜盘 / 休市都是当时的价）；拿不到就用收盘价。close 是收盘确认的那一份。
   * liveTier = 按现在读数算的档位（规则同服务器 rawTierFor，200 日线向下降一档）；tier 仍是收盘确认的。
   */
  market: {
    spy: number; spyHigh: number; spyHighDate: string; drawdownPct: number; slopePct: number; trendOk: boolean;
    vix: number; spyMarker: number; vixMarker: number; spyTicks: RulerTick[]; vixTicks: RulerTick[];
    /** 现在的读数属于哪个时段（盘前 / 盘中 / 盘后 / 夜盘 / 休市）；null = 没有实时价，显示的是收盘 */
    liveLabel: string | null;
    liveTier: number;
    /** 收盘读数对应的档位（不算一档一批的间隔） */
    closeTier: number;
    close: { spy: number; vix: number; drawdownPct: number; date: string | null };
  } | null;
  /** 默认展开哪一档：下一档；已在最高档就看当前档 */
  defaultTier: number;
  /** 收盘已到更高档、在等间隔 / 盘中已到更高档：一句话提醒 */
  notes: string[];
  /** 第 0 档（卖出档）：冲到通道上沿的股票、情绪、要不要考虑减仓 */
  sellWatch: SellWatch | null;
  /** 熊市视角：改用熊市台阶表 */
  bearMode: boolean;
  /** 档内台阶表，和现在用牛市表还是熊市表 */
  steps: TqqqSteps;
  stepTable: TqqqStepTable;
  /** 现在这一步（当前档、收盘已跌到的台阶） */
  step: TqqqStep | null;
  /** 算各档额度用的中间量 */
  /** 算各档额度用（本金口径）：tqqqValue = TQQQ 正股占用（成本和市值取大），nav = 本金（总资产 + 浮亏） */
  ctx: { positionRoom: number; betaRoom: number; tqqqValue: number; nav: number; limits: TqqqLimits | null; blocked: string };
}

const SPY_RULER_MAX = 25;
const VIX_RULER = [15, 50] as const;
const money2 = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct1 = (v: number) => `${v.toFixed(1)}%`;

function heldValue(metrics: PortfolioMetrics | null, symbol: string): number {
  return metrics?.holdingsMetrics
    .filter((m) => m.holding.assetType !== 'option' && m.holding.symbol.trim().toUpperCase() === symbol)
    .reduce((sum, m) => sum + Math.abs(m.marketValue), 0) ?? 0;
}

function tqqqOptionValue(metrics: PortfolioMetrics | null): number {
  return metrics?.holdingsMetrics
    .filter((m) => m.holding.assetType === 'option' && (m.holding.option?.underlying ?? m.holding.symbol).trim().toUpperCase().startsWith('TQQQ'))
    .reduce((sum, m) => sum + Math.abs(m.marketValue), 0) ?? 0;
}

/** 按读数算档位：SPY 回撤（正数，例如 7.3）和 VIX 都过线的最高一档；200 日线向下降一档。规则同服务器 rawTierFor。 */
export function tierForReading(drawdownPct: number, vix: number, tiers: readonly TqqqTier[], trendOk = true): number {
  let raw = 0;
  for (const level of tiers) {
    if (drawdownPct >= level.spyDrawdownMinPct && (level.vixCloseMin === null || vix >= level.vixCloseMin)) raw = Math.max(raw, level.tier);
  }
  return trendOk ? raw : Math.max(0, raw - 1);
}

export function buildLadderModel({ gate, metrics, guard, beta, limits, tqqqBeta, bearMode = false, sellWatch = null, live = null }: {
  gate: TqqqGate | null;
  metrics: PortfolioMetrics | null;
  guard: PositionGuard | null;
  beta: PortfolioBeta | null;
  limits: TqqqLimits | null;
  tqqqBeta: number | null;
  bearMode?: boolean;
  sellWatch?: SellWatch | null;
  /** 日志同源的实时 SPY、VIX；没有就全用收盘 */
  live?: LiveIndex | null;
}): LadderModel {
  const tiers = gate?.config?.tiers ?? FALLBACK_TIERS;
  const tier = gate && gate.state !== 'unknown' && gate.tier !== undefined ? gate.tier : null;
  // 本金口径（2026-11-24）：能买多少按「成本和市值取大 ÷ 本金」，跌了不会空出额度。
  // Beta、情景亏损仍按市值（marketNav、tqqqValue）。
  const basis = guard?.basis ?? capitalBase(metrics);
  const marketNav = metrics?.totalValue ?? 0;
  const nav = basis.base > 0 ? basis.base : marketNav;
  const tqqqValue = heldValue(metrics, 'TQQQ');
  const tqqqCommitted = committedShares(metrics, 'TQQQ');
  const qqqmCommitted = committedShares(metrics, 'QQQM');

  // ── 总仓位、Beta：优先于分档 ──
  const capPct = guard?.capPct ?? null;
  const posOver = guard !== null && capPct !== null && guard.positionPct > capPct + 1e-9;
  const posAtCap = guard !== null && capPct !== null && guard.positionPct >= capPct - 1e-9;
  const betaAtCap = beta !== null && beta.cap !== null && beta.beta >= beta.cap - 0.005;
  let blocked = '';
  if (posAtCap) blocked = posOver ? '总仓位已超' : '总仓位到上限';
  else if (betaAtCap) blocked = 'Beta 到上限';
  const positionRoom = guard && capPct !== null ? Math.max(0, ((capPct - guard.positionPct) / 100) * nav) : 0;
  const betaRoom = beta && beta.cap !== null && tqqqBeta && tqqqBeta > 0 ? Math.max(0, ((beta.cap - beta.beta) / tqqqBeta) * marketNav) : 0;

  // ── 档内台阶：200 日线走下坡（服务器用熊市表）或选了熊市视角，用熊市表 ──
  const steps = gate?.config?.steps ?? FALLBACK_TQQQ_STEPS;
  const stepTable: TqqqStepTable = bearMode || gate?.step?.table === 'bear' ? 'bear' : 'bull';
  const depth = gate?.spy ? Math.abs(gate.spy.drawdownPct) : 0;
  const found = tier !== null ? tqqqStepsFor(steps, tier, depth, stepTable) : null;
  const stepNow = found ? found.rows[found.index] : null;

  // ── 三个买入状态 ──
  const optionLine = guard?.options.total ?? null;
  const stepOptionPct = stepNow?.options ?? 0;
  const optionRoom = optionLine ? Math.max(0, (stepOptionPct / 100) * nav - optionLine.value) : 0;
  const tqqqAllowed = gateIsOpen(gate) && limits !== null && !limits.pending && limits.room > 0;
  const bindingLabel = limits?.lines.find((l) => l.kind === limits.binding)?.label;
  let tqqqDetail: string;
  if (tqqqAllowed) tqqqDetail = '最多';
  else if (blocked) tqqqDetail = blocked;
  else if (limits?.pending) tqqqDetail = '总仓位、Beta 核对中';
  else if (!gateIsOpen(gate)) tqqqDetail = '分档未开放';
  else if (limits?.binding === 'fed' && limits.fed) tqqqDetail = limits.fed.short;
  else if (limits?.binding === 'channel' && limits.channel && limits.channel.capPct <= 0) tqqqDetail = limits.channel.short;
  else if ((stepNow?.tqqq ?? 0) <= 0) tqqqDetail = '这一步不开';
  else tqqqDetail = bindingLabel ? `${bindingLabel}额度用尽` : '分档额度用尽';
  // 总仓位或 Beta 还没算出来（页面刚打开）：先按不能买处理，不能显示「有余」
  const checking = guard === null || capPct === null || beta === null;
  // QQQM：这一步给 0 就只做定投；给了就看手里的 QQQM 到没到这一步的上限
  const stepQqqmPct = stepNow?.qqqm ?? 0;
  const qqqmRoom = nav > 0 ? Math.max(0, (stepQqqmPct / 100) * nav - qqqmCommitted) : 0;
  // 聪明钱报警：不准买（恐慌期例外，指数 QQQM 照阶梯小额买）
  const fedNoBuy = limits?.fed?.noBuy ?? false;
  const qqqmAllowed = !blocked && !checking && !fedNoBuy && tier !== null && stepQqqmPct > 0 && qqqmRoom > 0;
  let qqqmDetail: string;
  if (blocked) qqqmDetail = blocked;
  else if (fedNoBuy && limits?.fed && stepQqqmPct > 0) qqqmDetail = limits.fed.short;
  else if (checking || tier === null) qqqmDetail = '总仓位、Beta 核对中';
  else if (stepQqqmPct <= 0) qqqmDetail = '只做定投';
  else qqqmDetail = qqqmAllowed ? '最多' : `已到这一步 ${stepQqqmPct}%`;
  // QQQ 期权：还要 QQQ 比下沿低 5%（二次击穿）、标普确认（2026-12-08 用户定）
  const channelOptionsOk = limits?.channel ? limits.channel.optionsOk : true;
  const optionsAllowed = !blocked && !checking && !limits?.fed && stepOptionPct > 0 && channelOptionsOk && !(optionLine?.overLimit ?? false) && optionRoom > 0;
  let optionDetail: string;
  if (optionLine?.overLimit) optionDetail = '期权预算已超';
  else if (optionsAllowed) optionDetail = '最多';
  else if (blocked) optionDetail = blocked;
  else if (checking) optionDetail = '总仓位、Beta 核对中';
  else if (stepOptionPct <= 0) optionDetail = '这一步不买';
  else if (limits?.fed) optionDetail = limits.fed.short;
  else if (!channelOptionsOk) optionDetail = '等 QQQ 二次击穿';
  else optionDetail = '这一步额度用尽';
  const decisions: Decision[] = [
    { key: 'TQQQ', allowed: tqqqAllowed, detail: tqqqDetail, amount: tqqqAllowed ? limits!.room : null },
    { key: 'QQQM', allowed: qqqmAllowed, detail: qqqmDetail, amount: qqqmAllowed ? qqqmRoom : null },
    { key: '期权', allowed: optionsAllowed, detail: optionDetail, amount: optionsAllowed ? optionRoom : null },
  ];

  // ── 市场位置：刻度尺 ──
  let market: LadderModel['market'] = null;
  if (gate?.spy && gate.vix) {
    const spyTicks: RulerTick[] = tiers.map((t) => ({
      at: (t.spyDrawdownMinPct / SPY_RULER_MAX) * 100,
      label: t.spyDrawdownMinPct ? `−${t.spyDrawdownMinPct}%` : '0%',
      price: money2(gate.spy!.high * (1 - t.spyDrawdownMinPct / 100)),
    }));
    spyTicks.push({ at: 100, label: `−${SPY_RULER_MAX}%` });
    const vixTicks: RulerTick[] = [20, 30, 36, 45].map((v) => ({ at: ((v - VIX_RULER[0]) / (VIX_RULER[1] - VIX_RULER[0])) * 100, label: String(v) }));
    const clamp = (v: number) => Math.max(0, Math.min(100, v));
    const trend = gate.conditions?.find((c) => c.id === 'trend');
    const trendOk = trend?.met !== false;
    // 现在的读数：日志同源的实时价优先，拿不到用收盘
    const liveSpy = live?.spy != null && live.spy > 0 ? live.spy : null;
    const liveVix = live?.vix != null && live.vix > 0 ? live.vix : null;
    const spyNow = liveSpy ?? gate.spy.close;
    const vixNow = liveVix ?? gate.vix.close;
    const drawdownNow = liveSpy !== null ? Math.max(0, (1 - liveSpy / gate.spy.high) * 100) : -gate.spy.drawdownPct;
    const hasLive = liveSpy !== null || liveVix !== null;
    market = {
      spy: spyNow, spyHigh: gate.spy.high, spyHighDate: gate.spy.highDate,
      drawdownPct: drawdownNow, slopePct: gate.spy.slopePct, trendOk,
      vix: vixNow,
      spyMarker: clamp((drawdownNow / SPY_RULER_MAX) * 100),
      vixMarker: clamp(((vixNow - VIX_RULER[0]) / (VIX_RULER[1] - VIX_RULER[0])) * 100),
      spyTicks, vixTicks,
      liveLabel: hasLive ? (live?.session ? SESSION_LABELS[live.session] ?? '实时' : '实时') : null,
      liveTier: tierForReading(drawdownNow, vixNow, tiers, trendOk),
      closeTier: gate.marketTier ?? gate.tier ?? 0,
      close: { spy: gate.spy.close, vix: gate.vix.close, drawdownPct: -gate.spy.drawdownPct, date: gate.asOf ?? null },
    };
  }

  const notes: string[] = [];
  if (gate?.marketTier !== undefined && tier !== null && gate.marketTier > tier) {
    notes.push(`收盘已到第 ${gate.marketTier} 档，${gate.nextBatchInSessions != null ? `再过 ${gate.nextBatchInSessions} 个交易日` : '满间隔后'}才放开`);
  }
  // 实时读数和收盘确认的档位不一样：写清楚，等收盘确认（这时以日志同源的实时价为准，不再用服务器的盘中预览）
  if (market && market.liveLabel && tier !== null && market.liveTier !== (gate?.marketTier ?? tier)) {
    notes.push(market.liveTier > (gate?.marketTier ?? tier)
      ? `${market.liveLabel}已到第 ${market.liveTier} 档，等收盘确认，现在不要买`
      : `${market.liveLabel}回到第 ${market.liveTier} 档，等收盘确认`);
  } else if (!market?.liveLabel && gate?.preview?.wouldOpen) {
    notes.push(`盘中已到${gate.preview.tier !== undefined ? `第 ${gate.preview.tier} 档` : '更高一档'}，等收盘确认，现在不要买`);
  }

  const optionCapPct = optionLine ? optionLine.cap * 100 : 5;
  return {
    ready: tier !== null && market !== null,
    tier,
    tierName: tier !== null ? tiers.find((t) => t.tier === tier)?.name ?? '' : '',
    tiers,
    asOf: gate?.asOf ?? null,
    blocked,
    decisions,
    pauseNote: posOver,
    position: guard && capPct !== null && nav > 0 ? {
      pct: guard.positionPct, capPct, over: posOver,
      deltaPts: Math.abs(guard.positionPct - capPct),
      overValue: guard.overValue ?? 0,
      roomValue: positionRoom,
      nav: marketNav, base: nav, paperLoss: basis.paperLoss,
      tqqqPct: (tqqqCommitted / nav) * 100, tqqqValue, tqqqOptionValue: tqqqOptionValue(metrics),
      qqqmPct: (qqqmCommitted / nav) * 100, qqqmValue: heldValue(metrics, 'QQQM'),
      optionCostPct: (optionLine?.weight ?? 0) * 100, optionCapPct,
      optionOver: optionLine?.overLimit ?? false, optionOverValue: optionLine?.overByValue ?? 0, optionCost: optionLine?.value ?? 0,
      cnn: guard.signals.cnn, signalVix: guard.signals.vix, panicOpen: guard.signals.panicOpen,
    } : null,
    beta: beta ? { value: beta.beta, cap: beta.cap, atCap: betaAtCap } : null,
    market,
    // 在卖出档就默认看卖出档；其他档默认看下一档
    defaultTier: tier === null ? 2 : tier === 0 ? 0 : Math.min(tier + 1, tiers[tiers.length - 1].tier),
    notes,
    sellWatch,
    bearMode,
    steps,
    stepTable,
    step: stepNow,
    ctx: { positionRoom, betaRoom, tqqqValue: tqqqCommitted, nav, limits, blocked },
  };
}

/** 点开某一档：SPY / VIX 还差多少，到了能买多少 TQQQ（按现在的仓位估算）。 */
export function tierDetail(model: LadderModel, index: number): TierDetail | null {
  const level = model.tiers.find((t) => t.tier === index);
  const market = model.market;
  if (!level || !market) return null;
  const { ctx } = model;
  const role: TierDetail['role'] = index === model.tier ? 'current' : model.tier !== null && index === model.tier + 1 ? 'next' : 'other';

  // SPY：第 0/1 档是区间，第 2 档起是「至少跌到」
  const price = (d: number) => market.spyHigh * (1 - d / 100);
  let spyGap: string;
  let spyTarget: string;
  if (level.tier < 2) {
    const upper = price(level.spyDrawdownMinPct);
    const nextLevel = model.tiers.find((t) => t.tier === level.tier + 1);
    const lower = nextLevel ? price(nextLevel.spyDrawdownMinPct) : 0;
    if (market.spy > upper) { spyGap = `再跌 ${pct1((1 - upper / market.spy) * 100)}`; }
    else if (market.spy <= lower) { spyGap = `回升 ${pct1((lower / market.spy - 1) * 100)}`; }
    else { spyGap = '已在区间'; }
    spyTarget = level.tier === 0 ? `> ${money2(lower)}` : `${money2(lower)} ～ ${money2(upper)}`;
  } else {
    const target = price(level.spyDrawdownMinPct);
    spyGap = market.spy > target ? `再跌 ${pct1((1 - target / market.spy) * 100)}` : '已达到';
    spyTarget = `≤ ${money2(target)}`;
  }
  const vixGap = level.vixCloseMin === null ? '无门槛' : market.vix >= level.vixCloseMin ? '已达到' : `差 ${(level.vixCloseMin - market.vix).toFixed(2)}`;
  const vixTarget = level.vixCloseMin === null ? '' : `≥ ${level.vixCloseMin}`;

  const plan = tierPlan(model.steps, index, market.close.drawdownPct, model.stepTable, role === 'current');
  if (plan && role === 'current' && market.liveLabel) {
    const liveFound = tqqqStepsFor(model.steps, index, market.drawdownPct, model.stepTable);
    if (liveFound && liveFound.index !== plan.active) plan.liveStep = { label: market.liveLabel, row: liveFound.rows[liveFound.index] };
  }
  const tierMaxTqqq = plan ? plan.steps[plan.steps.length - 1].tqqq : level.tqqqCapPct;
  let tqqqRoom = 0;
  let tqqqNote: string;
  if (tierMaxTqqq <= 0) {
    tqqqNote = '本档不开仓';
  } else if (role === 'current' && ctx.limits) {
    tqqqRoom = ctx.limits.pending ? 0 : ctx.limits.room;
    const ladder = ctx.limits.lines.find((l) => l.kind === 'ladder');
    tqqqNote = ctx.blocked ? `分档余 ${money2(ladder?.room ?? 0)} · ${ctx.blocked}` : `分档上限 ${level.tqqqCapPct}%`;
  } else {
    const tierRoom = Math.max(0, (tierMaxTqqq / 100) * ctx.nav - ctx.tqqqValue);
    tqqqRoom = ctx.blocked ? 0 : Math.min(tierRoom, ctx.positionRoom, ctx.betaRoom || tierRoom);
    tqqqNote = ctx.blocked ? `分档上限 ${level.tqqqCapPct}% · ${ctx.blocked}` : `分档上限 ${level.tqqqCapPct}%`;
  }
  const depth = market.drawdownPct;
  const spyRule = level.tier === 0 ? '跌 < 5%' : level.tier === 1 ? '跌 5–10%' : `跌 ≥ ${level.spyDrawdownMinPct}%`;
  const spyMet = level.tier === 0 ? depth < 5 : level.tier === 1 ? depth >= 5 && depth < 10 : depth >= level.spyDrawdownMinPct;
  const heldPct = ctx.nav > 0 ? (ctx.tqqqValue / ctx.nav) * 100 : 0;
  const tierAddPct = Math.max(0, tierMaxTqqq - heldPct);
  return {
    index, name: level.name, role, spyGap, spyTarget, vixGap, vixTarget, tqqqRoom, tqqqNote,
    spyRule,
    spyRulePrice: spyTarget,
    spyNow: `现在 −${depth.toFixed(1)}%`,
    spyMet,
    vixRule: level.vixCloseMin === null ? '不看' : `≥ ${level.vixCloseMin}`,
    vixNow: `现在 ${market.vix.toFixed(2)}`,
    vixMet: level.vixCloseMin === null ? null : market.vix >= level.vixCloseMin,
    capPct: level.tqqqCapPct,
    heldPct,
    tierAddPct,
    tierAddValue: (tierAddPct / 100) * ctx.nav,
    blockedBy: ctx.blocked,
    qqqm: level.qqqm,
    optionsShare: level.optionsShare ?? 0,
    plan,
  };
}
