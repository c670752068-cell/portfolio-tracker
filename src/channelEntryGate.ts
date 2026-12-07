// 个股建仓锁（用户 2026-12-07 定的）：个股一定要收盘击穿通道下沿（200 日均线 − 1.5σ，Z ≤ −1.5）才允许买，
// 首笔 5% 起步。这是在原来的买入规则（回撤到位 + 正式裁决 BUY）上再加一把锁，不替代它。
// 指数 / ETF（QQQ、TQQQ 等）不走这把锁：它们仍按 SPY + VIX 分档。
// 回测（scratchpad，2026-12-07）：
//   · 18 只大科技 / 半导体 2017–2025：击穿下沿的日子 12 个月后中位 +35%、23% 亏，所有日子 +24%、27% 亏；
//     但击穿后中位还会再跌 17%，所以首笔只买 5%，留子弹。（样本都是大赢家，有幸存者偏差）
//   · QQQ 2000–2026：碰下沿就买，36% 的日子 12 个月后是亏的；照这个买 TQQQ，一半的日子之后又跌 50% 以上；
//     SPY 跌 ≥10% 且 VIX ≥30（第 2 档）只有 11% 亏。所以通道下沿对指数只当参考线，不当买点。
import type { DecisionAction } from './decisionAction';
import { reviewedZ } from './decisionSignals';
import type { Holding, QuantChannelAlert } from './types';

export const CHANNEL_ENTRY_RULES = {
  /** 收盘 Z ≤ −1.5 = 击穿通道下沿 */
  breakZ: -1.5,
  /** 首笔建仓占总资产 % */
  firstBuyPct: 5,
  /** 击穿后历史上中位还会再跌多少 %（提醒留子弹） */
  furtherDropPct: 17,
} as const;

/** 指数、ETF、杠杆 ETF：不走个股建仓锁 */
const FUND_SYMBOLS = new Set([
  'QQQ', 'QQQM', 'TQQQ', 'SQQQ', 'SPY', 'VOO', 'IVV', 'VTI', 'DIA', 'UDOW', 'IWM', 'XLK', 'XLF', 'MAGS', 'SOXX', 'SMH', 'SOXL', 'SOXS',
  'TECL', 'FAS', 'FNGS', 'FNGU', 'NAIL', 'NVDL', 'TSLL', 'GDX', 'GLD', 'GLDM', 'COPX', 'IGV', 'SPCX', 'SGOV', 'BIL', 'TLT', 'ARKK',
  'NDX', 'SPX', 'SOX',
]);

export function isFundSymbol(symbol: string, holdings: readonly Holding[] = []): boolean {
  const upper = symbol.trim().toUpperCase();
  if (FUND_SYMBOLS.has(upper)) return true;
  // 期权持仓的代码可能就是正股代码，所以只认明确标成基金的
  return holdings.some((item) => item.symbol.trim().toUpperCase() === upper && ['etf', 'leveraged_etf', 'fund'].includes(item.assetType ?? ''));
}

/** 原来的规则说可以买时，个股还要收盘击穿下沿；没击穿 → 等；击穿了 → 首笔 5% */
export function applyChannelEntryGate(action: DecisionAction, options: { symbol: string; held: boolean; fund: boolean; alert?: QuantChannelAlert }): DecisionAction {
  if (options.fund || action.kind !== 'buy') return action;
  const z = reviewedZ(options.alert);
  const band = options.alert?.lower_band;
  const bandText = typeof band === 'number' && Number.isFinite(band) ? ` $${band.toFixed(2)}` : '';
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
  return {
    kind: 'buy',
    label: options.held ? '已击穿下沿 · 可按计划加仓' : `已击穿下沿 · 可建仓 ${CHANNEL_ENTRY_RULES.firstBuyPct}%`,
    reason: `收盘击穿通道下沿${bandText}（Z ${z.toFixed(2)}），原买入条件也通过`,
    next: options.held
      ? action.next
      : `首笔 ${CHANNEL_ENTRY_RULES.firstBuyPct}% 仓位起步；击穿后历史上中位还会再跌 ${CHANNEL_ENTRY_RULES.furtherDropPct}%，留子弹分批加`,
    detail: action.detail,
  };
}

/** TQQQ 面板的参考线：QQQ 离通道下沿还有多远（只做参考，不当买点） */
export function qqqChannelNote(alert: QuantChannelAlert | null | undefined): { band: number; close: number; gapPct: number; z: number; asOf: string } | null {
  const z = reviewedZ(alert ?? undefined);
  if (z === null || !alert || typeof alert.lower_band !== 'number' || typeof alert.close !== 'number' || !(alert.lower_band > 0)) return null;
  return { band: alert.lower_band, close: alert.close, gapPct: (alert.close / alert.lower_band - 1) * 100, z, asOf: alert.as_of ?? '' };
}
