// 个股建仓锁（用户 2026-12-07 定的）：个股一定要收盘击穿通道下沿（200 日均线 − 1.5σ，Z ≤ −1.5）才允许买，
// 首笔 5% 起步。这是在原来的买入规则（回撤到位 + 正式裁决 BUY）上再加一把锁，不替代它。
// 指数 / ETF（QQQ、TQQQ 等）不走这把锁：它们仍按 SPY + VIX 分档。
// 加仓分档（2026-12-08 用户定）：击穿 → 正股 5%；比下沿低 10% → 再加正股 5%；低 20% 且 VIX ≥ 30 → 2 倍杠杆 5%；
// 低 30% 且 VIX ≥ 30 → 期权最多 2%。回测（scratchpad band_bt.py，今天 8 个龙头 2000–2026，101 轮击穿）：
//   · 比下沿低 20%：只有 19% 的轮次到得了；当时 VIX ≥ 30 的 9 轮，2 倍杠杆一年后中位 +184%、12% 亏，但 33% 买后又腰斩；
//   · 同样买法放在 2000 年代 12 个龙头上，2 倍杠杆 38% 亏 —— 龙头也会倒，所以杠杆只给最后、金额最小的几笔。
// 回测（scratchpad，2026-12-07）：
//   · 18 只大科技 / 半导体 2017–2025：击穿下沿的日子 12 个月后中位 +35%、23% 亏，所有日子 +24%、27% 亏；
//     但击穿后中位还会再跌 17%，所以首笔只买 5%，留子弹。（样本都是大赢家，有幸存者偏差）
//   · QQQ 2000–2026：碰下沿就买，36% 的日子 12 个月后是亏的；照这个买 TQQQ，一半的日子之后又跌 50% 以上；
//     SPY 跌 ≥10% 且 VIX ≥30（第 2 档）只有 11% 亏。所以通道下沿对指数只当参考线，不当买点。
import type { DecisionAction } from './decisionAction';
import type { SmartMoneyBlock } from './fedWatch';
import { reviewedZ } from './decisionSignals';
import type { Holding, QuantChannelAlert } from './types';

export const CHANNEL_ENTRY_RULES = {
  /** 收盘 Z ≤ −1.5 = 击穿通道下沿 */
  breakZ: -1.5,
  /** 首笔建仓占总资产 % */
  firstBuyPct: 5,
  /** 击穿后历史上中位还会再跌多少 %（提醒留子弹） */
  furtherDropPct: 17,
  /** 2026-12-08 用户定的分档：收盘比下沿低多少 % → 这一档可以加什么。第 3、4 档要 VIX ≥ leverVix（真的崩盘）才开 */
  ladder: [
    { tier: 1, belowPct: 0, add: '正股 5%' },
    { tier: 2, belowPct: 10, add: '再加正股 5%' },
    { tier: 3, belowPct: 20, add: '可加 2 倍杠杆 5%' },
    { tier: 4, belowPct: 30, add: '可加期权，最多 2%' },
  ],
  leverVix: 30,
} as const;

/** 指数、ETF、杠杆 ETF：不走个股建仓锁 */
const FUND_SYMBOLS = new Set([
  'QQQ', 'QQQM', 'TQQQ', 'SQQQ', 'SPY', 'VOO', 'IVV', 'VTI', 'DIA', 'UDOW', 'IWM', 'XLK', 'XLF', 'MAGS', 'SOXX', 'SMH', 'SOXL', 'SOXS',
  'TECL', 'FAS', 'FNGS', 'FNGU', 'NAIL', 'NVDL', 'TSLL', 'GDX', 'GLD', 'GLDM', 'COPX', 'IGV', 'SGOV', 'BIL', 'TLT', 'ARKK',
  'NDX', 'SPX', 'SOX',
]);

/** 杠杆 / 反向 ETF：债券报警时恐慌期也不买 */
const LEVERAGED_FUNDS = new Set(['TQQQ', 'SQQQ', 'UDOW', 'SOXL', 'SOXS', 'TECL', 'FAS', 'FNGU', 'NAIL', 'NVDL', 'TSLL', 'QLD', 'SSO', 'UPRO', 'SPXL']);

export function isLeveragedFund(symbol: string, holdings: readonly Holding[] = []): boolean {
  const upper = symbol.trim().toUpperCase();
  return LEVERAGED_FUNDS.has(upper) || holdings.some((item) => item.symbol.trim().toUpperCase() === upper && item.assetType === 'leveraged_etf');
}

export function isFundSymbol(symbol: string, holdings: readonly Holding[] = []): boolean {
  const upper = symbol.trim().toUpperCase();
  if (FUND_SYMBOLS.has(upper)) return true;
  // 期权持仓的代码可能就是正股代码，所以只认明确标成基金的
  return holdings.some((item) => item.symbol.trim().toUpperCase() === upper && ['etf', 'leveraged_etf', 'fund'].includes(item.assetType ?? ''));
}

export interface StockLadderStep {
  /** 1–4 档；按收盘比下沿低多少算，第 3/4 档还要 VIX ≥ 30 */
  tier: 1 | 2 | 3 | 4;
  /** 收盘比下沿低多少 %（正数） */
  belowPct: number;
  /** 价格够到了更深一档，但 VIX 不到 30 → 杠杆 / 期权不开，按第 2 档 */
  leverBlocked: boolean;
}

/** 个股分档：比下沿低 0 / 10 / 20 / 30%；第 3 档起要 VIX ≥ 30 */
export function stockLadderStep(close: number, lower: number, vix: number | null | undefined): StockLadderStep {
  const belowPct = Math.max(0, (1 - close / lower) * 100);
  let tier: 1 | 2 | 3 | 4 = 1;
  for (const step of CHANNEL_ENTRY_RULES.ladder) if (belowPct + 1e-9 >= step.belowPct) tier = step.tier;
  const panic = typeof vix === 'number' && Number.isFinite(vix) && vix >= CHANNEL_ENTRY_RULES.leverVix;
  if (tier >= 3 && !panic) return { tier: 2, belowPct, leverBlocked: true };
  return { tier, belowPct, leverBlocked: false };
}

const money = (value: number) => `$${value.toFixed(2)}`;

/** 总仓位和上限（positionGuard.ts）；capPct 为 null = 上限读不到 */
export interface EntryPositionCap { positionPct: number; capPct: number | null }

type EntryOptions = {
  symbol: string; held: boolean; fund: boolean; alert?: QuantChannelAlert; vix?: number | null; position?: EntryPositionCap | null;
  /** 聪明钱报警（fedWatch.smartMoneyBlock）：个股一律不买（恐慌期也只准买指数） */
  fedBlock?: SmartMoneyBlock | null;
  /** 杠杆 / 反向 ETF */
  leveraged?: boolean;
};

/**
 * 原来的规则说可以买时，个股还要收盘击穿下沿；没击穿 → 等；击穿了 → 按比下沿低多少分档。
 * 再过债券报警（用户 2026-12-08）：押加息 ≥ 75bp → 个股不准买；恐慌期也只准买指数，不买个股。
 * 最后再过总仓位上限（用户 2026-12-08）：总仓位已到或超过上限 → 不加，只说明档位到了哪里。
 */
export function applyChannelEntryGate(action: DecisionAction, options: EntryOptions): DecisionAction {
  // 指数 / ETF 不走通道锁，但债券报警也管：平时不买；恐慌期只准买不带杠杆的指数
  if (options.fund) {
    const fed = options.fedBlock;
    if (action.kind !== 'buy' || !fed || (!fed.noBuy && !options.leveraged)) return action;
    return {
      kind: 'wait',
      label: options.leveraged ? '债券报警 · 不加杠杆' : '债券报警 · 不买指数',
      reason: fed.text,
      next: fed.noBuy ? '等押加息回落到 50bp 以下再按阶梯买' : '恐慌期只准小额买不带杠杆的指数（QQQM / VOO）',
      detail: action.detail,
    };
  }
  const gated = channelLadderAction(action, options);
  if (options.fund || gated.kind !== 'buy') return gated;
  if (options.fedBlock) {
    return {
      kind: 'wait',
      label: options.fedBlock.noBuy ? `债券报警 · 不${options.held ? '加仓' : '建仓'}` : '债券报警 · 恐慌期只买指数',
      reason: `通道档位到了（${gated.label}），但${options.fedBlock.text}`,
      next: options.fedBlock.noBuy ? '等押加息回落到 50bp 以下，再按这一档买' : '这时候先买指数（QQQM / VOO）；等押加息回落到 50bp 以下，个股再按这一档买',
      detail: gated.detail,
    };
  }
  const position = options.position;
  const cap = position?.capPct;
  if (!position || typeof cap !== 'number' || !Number.isFinite(position.positionPct) || position.positionPct + 1e-9 < cap) return gated;
  const verb = options.held ? '加仓' : '建仓';
  return {
    kind: 'wait',
    label: `总仓位超上限 · 不${verb}`,
    reason: `通道档位到了（${gated.label}），但总仓位 ${position.positionPct.toFixed(1)}% 已到上限 ${cap.toFixed(0)}%`,
    next: `先等总仓位降到 ${cap.toFixed(0)}% 以下，或恐慌窗口放宽上限，再按这一档买`,
    detail: gated.detail,
  };
}

function channelLadderAction(action: DecisionAction, options: EntryOptions): DecisionAction {
  if (options.fund || action.kind !== 'buy') return action;
  const z = reviewedZ(options.alert);
  const band = options.alert?.lower_band;
  const hasBand = typeof band === 'number' && Number.isFinite(band) && band > 0;
  const bandText = hasBand ? ` ${money(band)}` : '';
  const verb = options.held ? '加仓' : '建仓';
  if (z === null) {
    return { kind: 'wait', label: `通道数据缺失 · 不${verb}`, reason: '个股要收盘击穿通道下沿才能买，现在读不到通道', next: '等通道数据补齐再看', detail: action.detail };
  }
  if (z > CHANNEL_ENTRY_RULES.breakZ) {
    return {
      kind: 'wait',
      label: `没击穿下沿 · 不${verb}`,
      reason: `回撤条件到了，但收盘还在通道下沿上面（Z ${z.toFixed(2)}）`,
      next: `等收盘跌破下沿${bandText}（Z ≤ ${CHANNEL_ENTRY_RULES.breakZ}）再动手`,
      detail: action.detail,
    };
  }
  const close = options.alert?.close;
  const reason = `收盘击穿通道下沿${bandText}（Z ${z.toFixed(2)}），原买入条件也通过`;
  const vix = options.vix;
  const vixText = typeof vix === 'number' && Number.isFinite(vix) ? `VIX ${vix.toFixed(1)}` : 'VIX 读不到';
  const step = hasBand && typeof close === 'number' && Number.isFinite(close) ? stockLadderStep(close, band, vix) : null;
  const at = (pct: number) => (hasBand ? `（${money(band * (1 - pct / 100))}）` : '');
  const { ladder, leverVix, firstBuyPct, furtherDropPct } = CHANNEL_ENTRY_RULES;
  if (!options.held) {
    const where = step && step.belowPct >= ladder[1].belowPct ? `（现在比下沿低 ${step.belowPct.toFixed(0)}%，也先从第 1 笔开始）` : '';
    return {
      kind: 'buy',
      label: `已击穿下沿 · 可建仓 ${firstBuyPct}%`,
      reason,
      next: `首笔只买正股 ${firstBuyPct}%，不加杠杆${where}；击穿后历史上中位还会再跌 ${furtherDropPct}%，留子弹分批加`,
      detail: action.detail,
    };
  }
  if (!step) {
    return { kind: 'buy', label: `已击穿下沿 · 第 1 档：${ladder[0].add}`, reason, next: '读不到收盘价，只按第 1 档：正股 5%，不加杠杆', detail: action.detail };
  }
  const below = step.belowPct.toFixed(0);
  const blocked = step.leverBlocked ? `价格已经到第 3 档，但 ${vixText} 不到 ${leverVix}，杠杆不开；` : '';
  const byTier: Record<1 | 2 | 3 | 4, { label: string; next: string }> = {
    1: { label: `已击穿下沿 · 第 1 档：${ladder[0].add}`, next: `不加杠杆。比下沿再低 ${ladder[1].belowPct}%${at(ladder[1].belowPct)}才到第 2 档` },
    2: {
      label: `比下沿低 ${below}% · 第 2 档：${ladder[1].add}`,
      next: `${blocked}正股累计最多 10%，不加杠杆。比下沿低 ${ladder[2].belowPct}%${at(ladder[2].belowPct)}而且 VIX ≥ ${leverVix} 才能加 2 倍杠杆`,
    },
    3: {
      label: `比下沿低 ${below}% · 第 3 档：${ladder[2].add}`,
      next: `${vixText}，已经恐慌。正股累计 10% + 2 倍杠杆 5%；比下沿低 ${ladder[3].belowPct}%${at(ladder[3].belowPct)}才到期权档`,
    },
    4: { label: `比下沿低 ${below}% · 第 4 档：${ladder[3].add}`, next: `${vixText}。期权可能亏到 0，这是最小的一笔；正股、杠杆不再加` },
  };
  return { kind: 'buy', ...byTier[step.tier], reason, detail: action.detail };
}

/**
 * TQQQ 的 QQQ 通道上限（2026-12-08 用户定）：
 *   · QQQ 收盘击穿下沿（Z ≤ −1.5），而且标普确认（SPY 也击穿下沿，或 SPY 跌 ≥10% 且 VIX ≥30）→ TQQQ 最多 10%；
 *   · QQQ 收盘比下沿再低 5%，而且 SPY 跌 ≥10% 或 SPY 击穿下沿 → 最多 20%，这时才能加期权；
 *   · 标普只跌 5% 左右、也没击穿：TQQQ 不能到 20%。
 * 这是额外一把锁，和原来的 SPY + VIX 分档、总仓位、Beta 一起取最小。
 * 回测（scratchpad ladder_bt3.py，QQQ 2000–2026 共 18 轮击穿，TQQQ 按 3 倍模拟）：只看 QQQ 击穿，一年后中位 +62%、33% 亏，
 * 2000/2002/2008/2022 六轮亏 30% 以上；加上 SPY 也击穿下沿 → 10 轮、+73%、20% 亏；加上 SPY 跌 10% 且 VIX ≥30 → 8 轮、+87%、25% 亏。
 */
export const TQQQ_CHANNEL_RULES = { breakZ: -1.5, secondBelowPct: 5, firstCapPct: 10, secondCapPct: 20, spyFallPct: 10, spyVix: 30 } as const;

export interface TqqqChannelCap {
  /** TQQQ 最多占总资产 % */
  capPct: number;
  /** 0 = 不开；1 = 第一笔；2 = 第二笔（可以加期权） */
  step: 0 | 1 | 2;
  optionsOk: boolean;
  /** 一句话：为什么是这个上限、下一步看什么 */
  text: string;
  /** 买入状态格子里的短句 */
  short: string;
  qqq: { band: number; close: number; gapPct: number; z: number; asOf: string } | null;
}

export function tqqqChannelCap({ qqq, spy, spyDrawdownPct, vix }: {
  qqq: QuantChannelAlert | null | undefined;
  spy: QuantChannelAlert | null | undefined;
  /** SPY 离一年高点 %（正负都行，按绝对值算） */
  spyDrawdownPct: number | null | undefined;
  vix: number | null | undefined;
}): TqqqChannelCap {
  const R = TQQQ_CHANNEL_RULES;
  const note = qqqChannelNote(qqq);
  const off = (text: string, short: string): TqqqChannelCap => ({ capPct: 0, step: 0, optionsOk: false, text, short, qqq: note });
  if (!note) return off('QQQ 通道读不到，先不开', 'QQQ 通道读不到');
  if (note.z > R.breakZ) return off(`QQQ 还没收盘击穿下沿 $${note.band.toFixed(2)}（还差 ${note.gapPct.toFixed(1)}%）`, '等 QQQ 击穿下沿');
  const spyZ = reviewedZ(spy ?? undefined);
  const spyBroken = spyZ !== null && spyZ <= R.breakZ;
  const fall = typeof spyDrawdownPct === 'number' && Number.isFinite(spyDrawdownPct) ? Math.abs(spyDrawdownPct) : null;
  const fell10 = fall !== null && fall >= R.spyFallPct;
  const panic = typeof vix === 'number' && Number.isFinite(vix) && vix >= R.spyVix;
  if (!spyBroken && !(fell10 && panic)) {
    const fallText = fall === null ? '读不到' : `${fall.toFixed(1)}%`;
    return off(`QQQ 已击穿，但标普还没确认（要 SPY 也击穿下沿，或跌 ≥${R.spyFallPct}% 且 VIX ≥${R.spyVix}；现在 SPY 跌 ${fallText}${spyZ !== null ? `、Z ${spyZ.toFixed(2)}` : ''}）`, '等标普确认');
  }
  const secondBand = note.band * (1 - R.secondBelowPct / 100);
  if (note.close <= secondBand && (fell10 || spyBroken)) {
    return { capPct: R.secondCapPct, step: 2, optionsOk: true, text: `QQQ 比下沿低 ${(-note.gapPct).toFixed(1)}%，标普也确认 → TQQQ 最多 ${R.secondCapPct}%，可以加 QQQ 期权`, short: `最多 ${R.secondCapPct}%`, qqq: note };
  }
  return { capPct: R.firstCapPct, step: 1, optionsOk: false, text: `QQQ 击穿 + 标普确认 → TQQQ 最多 ${R.firstCapPct}%；QQQ 收盘到 $${secondBand.toFixed(2)}（比下沿低 ${R.secondBelowPct}%）、SPY 跌 ≥${R.spyFallPct}% 或击穿，才到 ${R.secondCapPct}% 和期权`, short: `最多 ${R.firstCapPct}%`, qqq: note };
}

/** QQQ 离通道下沿还有多远 */
export function qqqChannelNote(alert: QuantChannelAlert | null | undefined): { band: number; close: number; gapPct: number; z: number; asOf: string } | null {
  const z = reviewedZ(alert ?? undefined);
  if (z === null || !alert || typeof alert.lower_band !== 'number' || typeof alert.close !== 'number' || !(alert.lower_band > 0)) return null;
  return { band: alert.lower_band, close: alert.close, gapPct: (alert.close / alert.lower_band - 1) * 100, z, asOf: alert.as_of ?? '' };
}
