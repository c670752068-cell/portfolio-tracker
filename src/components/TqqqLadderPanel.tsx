// TQQQ 分档与仓位（2026-11-22 按 ChatGPT 设计稿重做，取代原来的 TqqqGateBanner）。
// 四块：买入状态 → 当前总仓位 → 市场位置（SPY / VIX 刻度尺 + 五档）→ 情景亏损。字少、数字大、规则收进 ⓘ。
import type { TqqqChannelCap } from '../channelEntryGate';
import type { PositionBreakdown } from '../positionBreakdown';
import { BreakdownBar, BreakdownList } from './PositionBreakdownView';
import { useState, type ReactNode } from 'react';
import { formatDisplayMoney } from '../displayCurrency';
import type { FedLadderNote } from '../fedWatch';
import { regimeScenario, type Regime } from '../regimeScenarios';
import { TIER_COLORS, spyLevel, tierDetail, vixLevel, type LadderModel, type RulerTick, type TierPlan } from '../tqqqLadderModel';
import type { SellWatch } from '../sellWatch';
import type { DisplayCurrency, ExchangeRates } from '../types';

const VIX_MOOD = ['平静', '紧张', '恐慌', '深度恐慌', '极端'] as const;

const card = 'rounded-2xl border border-neutral/40 bg-surface-raised p-3.5 shadow-sm md:p-5';

/** 市场位置卡片按当前档位染色：档位越深越红，第 4 档外圈一阵阵闪（2026-11-22 用户：要有恐慌感） */
const MARKET_CARD_TONE = [
  'border-2 border-teal-600/80 bg-teal-600/[0.06]',
  'border-2 border-amber-400/80 bg-amber-500/[0.06]',
  'border-2 border-orange-500 bg-orange-500/[0.09] shadow-[0_0_0_4px_rgba(234,88,12,0.12)]',
  'border-2 border-red-600 bg-red-600/[0.10] shadow-[0_0_0_5px_rgba(220,38,38,0.16)]',
  'alert-pulse border-2 border-red-900 bg-red-900/[0.16] shadow-[0_0_0_6px_rgba(127,29,29,0.22)]',
] as const;

function Badge({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-bold ${ok ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss'}`}>
      {ok ? '✓' : '🔒'} {children}
    </span>
  );
}

function Heading({ icon, title, right }: { icon: string; title: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex min-h-7 items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-[15px] font-bold text-ink-primary md:text-base">
        <span aria-hidden="true" className="text-buy">{icon}</span>{title}
      </h3>
      {right}
    </div>
  );
}

/** 刻度尺：分段上色 + 当前位置指针 + 刻度（可带价格）。 */
function Ruler({ ticks, segments, marker, label }: { ticks: RulerTick[]; segments: Array<{ from: number; to: number; color: string }>; marker: number; label: string }) {
  return (
    <div className="relative mt-3" role="img" aria-label={label}>
      {/* 底层：整条刻度，淡色 */}
      <div className="flex h-3 overflow-hidden rounded-full bg-neutral/30 opacity-30">
        {segments.map((seg, i) => (
          <span key={i} className={i ? 'border-l-2 border-surface-raised' : ''} style={{ width: `${seg.to - seg.from}%`, background: seg.color }} />
        ))}
      </div>
      {/* 上层：从 0 到现在的位置，满色（像温度计） */}
      <div className="absolute left-0 top-0 h-3 overflow-hidden rounded-full" style={{ width: `${marker}%` }} data-ruler-fill>
        <div className="flex h-3" style={{ width: marker > 0 ? `${10000 / marker}%` : '100%' }}>
          {segments.map((seg, i) => (
            <span key={i} className={i ? 'border-l-2 border-surface-raised' : ''} style={{ width: `${seg.to - seg.from}%`, background: seg.color }} />
          ))}
        </div>
      </div>
      <span
        className="absolute -top-1.5 h-6 w-2.5 -translate-x-1/2 rounded-md border-2 border-surface-raised bg-ink-primary shadow-md"
        style={{ left: `${marker}%` }}
        data-ruler-marker={marker.toFixed(1)}
      />
      <div className="relative mt-1.5 h-9">
        {ticks.map((tick) => (
          <div
            key={`${tick.at}-${tick.label}`}
            className={`absolute whitespace-nowrap text-[10px] text-ink-secondary md:text-[11px] ${tick.at <= 0 ? '' : tick.at >= 100 ? '-translate-x-full text-right' : '-translate-x-1/2 text-center'}`}
            style={{ left: `${tick.at}%` }}
          >
            {tick.label}
            {tick.price && <small className="block text-[9px] text-ink-muted md:text-[10px]">{tick.price}</small>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function TqqqLadderPanel({ model, displayCurrency, rates, regime = 'bull', onRegimeChange, breakdown = null, fedNote = null, qqqChannel = null }: {
  model: LadderModel;
  /** QQQ 通道那把锁：QQQ 击穿 + 标普确认 → TQQQ 10%，再低 5% → 20%（见 channelEntryGate.ts） */
  qqqChannel?: TqqqChannelCap | null;
  /** 美联储利率逆风灯对这一档说的话（见 fedWatch.ts）；不逆风就是 null */
  fedNote?: FedLadderNote | null;
  /** 当前总仓位拆开看（期权 → 3 倍 → 2 倍 → 正股 → 现金） */
  breakdown?: PositionBreakdown | null;
  displayCurrency: DisplayCurrency;
  rates: ExchangeRates;
  regime?: Regime;
  onRegimeChange?: (regime: Regime | null) => void;
}) {
  const money = (value: number) => formatDisplayMoney(value, displayCurrency, rates);
  const [openTier, setOpenTier] = useState<number | null>(null);
  const shown = tierDetail(model, openTier ?? model.defaultTier);

  if (!model.ready) {
    return <section data-tqqq-ladder="loading" className={`${card} text-sm text-ink-muted`}>TQQQ 分档读取中…（读到之前按不能买处理）</section>;
  }
  const { position, beta, market } = model;
  const tierTqqqCap = model.tier !== null ? model.tiers.find((t) => t.tier === model.tier)?.tqqqCapPct ?? null : null;
  // 实时读数（和日志同源）算出来的档位和收盘确认的不一样
  const liveDiffers = market !== null && market.liveLabel !== null && market.liveTier !== market.closeTier;
  const tierColor = TIER_COLORS[Math.max(0, Math.min(4, model.tier ?? 0))];
  const scenario = regimeScenario(regime, {
    spy: null, qqqm: null, tqqq: null,
    tqqqHeld: position?.tqqqValue ?? 0,
    qqqmHeld: position?.qqqmValue ?? 0,
    roomValue: 0,
  });
  const worstScale = Math.max(1, scenario.tqqqLoss[1], scenario.qqqmLoss[1]);
  const allBlocked = model.decisions.every((d) => !d.allowed);
  const spyColor = market ? TIER_COLORS[spyLevel(market.drawdownPct)] : tierColor;
  const vixColor = market ? TIER_COLORS[vixLevel(market.vix)] : tierColor;

  return (
    <section data-tqqq-ladder={model.tier ?? ''} data-regime={regime} className="space-y-2.5 md:space-y-3">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-base font-bold tracking-tight text-ink-primary md:text-lg">TQQQ 分档与仓位</h2>
        {model.asOf && <span className="text-[11px] text-ink-muted tabular-nums">{model.asOf} 收盘</span>}
      </div>

      {/* ① 买入状态 */}
      <div
        className={allBlocked ? 'rounded-2xl border-2 border-loss bg-loss/[0.07] p-3.5 shadow-sm md:p-5' : card}
        data-ladder-card="decisions"
        data-all-blocked={allBlocked}
      >
        {allBlocked && (
          <div className="alert-pulse -mx-1 mb-3 flex items-center gap-2 rounded-xl bg-loss px-3 py-2.5 text-white md:-mx-2 md:px-4" role="alert" data-block-banner>
            <span className="text-xl leading-none md:text-2xl" aria-hidden="true">🚫</span>
            <div className="min-w-0">
              <strong className="block text-base font-extrabold tracking-tight md:text-lg">禁止加仓</strong>
              <span className="block text-[11px] font-semibold text-white/90 md:text-xs">
                {model.pauseNote && position ? `总仓位超 ${position.deltaPts.toFixed(1)} 个点（约 ${money(position.overValue)}）· 反弹先减仓，下次恐慌性下跌再加` : `${model.blocked || '额度用尽'} · 现在什么都不买`}
              </span>
            </div>
          </div>
        )}
        <Heading icon="🛡" title="买入状态" />
        <div className="grid grid-cols-3 gap-1.5 md:gap-2.5">
          {model.decisions.map((d) => (
            <article key={d.key} data-decision={d.key} data-allowed={d.allowed} className={`min-w-0 rounded-xl border p-2 md:p-3 ${d.allowed ? 'border-gain/50 bg-gain/10' : 'border-loss/40 bg-loss/10'}`}>
              <div className="flex flex-col items-start gap-1 md:flex-row md:items-center md:justify-between">
                <span className="text-sm font-bold text-ink-primary md:text-base">{d.key}</span>
                <Badge ok={d.allowed}>{d.allowed ? '能买' : '不能买'}</Badge>
              </div>
              <p className="mt-1 text-[10px] text-ink-secondary tabular-nums md:text-xs">
                {d.detail}{d.amount !== null && <> <strong className="text-ink-primary">{money(d.amount)}</strong></>}
              </p>
            </article>
          ))}
        </div>
        {fedNote && (
          <p className={`mt-2 rounded-xl px-3 py-2 text-xs font-bold md:text-sm ${fedNote.level === 'fight' ? 'alert-pulse bg-loss text-white' : fedNote.level === 'buy' ? 'bg-gain/10 text-gain' : 'bg-trim/10 text-trim'}`} data-fed-note={fedNote.level}>
            🏦 {fedNote.text}
          </p>
        )}
        {model.pauseNote && !allBlocked && (
          <p className="mt-3 flex items-start gap-1.5 text-[11px] text-ink-secondary md:text-xs" data-pause-note>
            <span className="text-loss">⚠</span>
            <span><strong className="mr-1 text-loss">暂停加仓</strong>反弹先减仓，下次恐慌性下跌再加。</span>
          </p>
        )}
      </div>

      {/* ② 当前总仓位 */}
      {position && position.capPct !== null && (
        <div className={card} data-ladder-card="position">
          <Heading
            icon="▥"
            title="当前总仓位"
            right={<Badge ok={!position.over}>{position.over ? '超' : '余'} {position.deltaPts.toFixed(1)} 个点</Badge>}
          />
          <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_190px] md:gap-6">
            <div className="min-w-0">
              <div className="flex items-end justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
                  <strong className={`text-4xl font-extrabold tracking-tighter md:text-[40px] ${position.over ? 'text-loss' : 'text-ink-primary'}`} data-position-pct>{position.pct.toFixed(1)}%</strong>
                  <span className="whitespace-nowrap text-xs text-ink-secondary">/ <b className="text-ink-primary">{position.capPct}%</b> 上限</span>
                </div>
                <div className="whitespace-nowrap text-right tabular-nums">
                  <span className="block text-[11px] text-ink-muted">{position.over ? '超出金额' : '仓位余量'}</span>
                  <strong className={`text-base font-bold md:text-lg ${position.over ? 'text-loss' : 'text-gain'}`}>
                    {position.over ? `约 ${money(position.overValue)}` : money(position.roomValue)}
                  </strong>
                </div>
              </div>
              {breakdown ? <BreakdownBar breakdown={breakdown} capPct={position.capPct} /> : (
              <div className="relative mt-3.5 h-3 rounded-full bg-neutral/30" role="img" aria-label={`总仓位 ${position.pct.toFixed(1)}%，上限 ${position.capPct}%`}>
                <span
                  className={`absolute inset-y-0 left-0 bg-gradient-to-r from-buy/60 to-buy ${position.over ? 'rounded-l-full' : 'rounded-full'}`}
                  style={{ width: `${Math.min(position.pct, position.capPct)}%` }}
                />
                {position.over && (
                  <span className="absolute inset-y-0 rounded-r-full bg-loss/80" style={{ left: `${position.capPct}%`, width: `${Math.min(100, position.pct) - position.capPct}%` }} data-position-excess />
                )}
                <span className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded bg-ink-primary ring-2 ring-surface-raised" style={{ left: `${position.capPct}%` }} />
              </div>
              )}
              <div className="relative mt-1.5 flex justify-between text-[10px] text-ink-muted">
                <span>0%</span>
                <strong className="absolute -translate-x-1/2 font-semibold text-ink-primary" style={{ left: `${position.capPct}%` }}>{position.capPct}% 上限</strong>
                <span>100%</span>
              </div>
            </div>
            {beta && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-neutral/40 bg-surface-base/50 px-3 py-2 md:block" data-ladder-beta>
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-ink-primary">
                  组合 Beta <Badge ok={!beta.atCap}>{beta.atCap ? '到上限' : '有余量'}</Badge>
                </div>
                <div className="flex items-baseline gap-1 tabular-nums md:mt-1.5">
                  <strong className="text-lg font-bold tracking-tight text-ink-primary md:text-2xl">{beta.value.toFixed(2)}</strong>
                  <span className="text-xs text-ink-secondary">/ {beta.cap !== null ? beta.cap.toFixed(2) : '—'}</span>
                </div>
              </div>
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-neutral/40 pt-2.5 text-[11px] text-ink-secondary tabular-nums">
            <span data-capital-base>本金 <b className="text-ink-primary">{money(position.base)}</b>{position.paperLoss > 0 ? <>（总资产 {money(position.nav)} + 浮亏 {money(position.paperLoss)}）</> : null}</span>
            <span>按成本：TQQQ 正股 <b className="text-ink-primary">{position.tqqqPct.toFixed(1)}%</b></span>
            <span>QQQM <b className="text-ink-primary">{position.qqqmPct.toFixed(1)}%</b></span>
            <span>期权成本 <b className={position.optionOver ? 'text-loss' : 'text-ink-primary'}>{position.optionCostPct.toFixed(1)}% / {position.optionCapPct.toFixed(0)}%</b></span>
          </div>
          {breakdown && (
            <BreakdownList
              breakdown={breakdown}
              money={money}
              limits={{
                option: {
                  text: `期权按成本占本金 ${position.optionCostPct.toFixed(1)}% / 上限 ${position.optionCapPct.toFixed(0)}%${position.optionOver ? `——超了 ${money(position.optionOverValue)}，一张都不能再买` : ''}`,
                  over: position.optionOver,
                },
                ...(tierTqqqCap !== null ? { lev3: {
                  text: `TQQQ 按成本占本金 ${position.tqqqPct.toFixed(1)}% / ${model.tierName || '本档'}上限 ${tierTqqqCap}%${position.tqqqPct > tierTqqqCap ? '——超了，这一档本来一股都不该有' : ''}`,
                  over: position.tqqqPct > tierTqqqCap,
                } } : {}),
              }}
            />
          )}
        </div>
      )}

      {/* ③ 市场位置 */}
      {market && (
        <div className={`relative z-20 rounded-2xl p-3.5 md:p-5 ${MARKET_CARD_TONE[Math.max(0, Math.min(4, model.tier ?? 0))]}`} data-ladder-card="market" data-tone={model.tier ?? 0}>
          <Heading
            icon="📈"
            title="市场位置"
            right={(
              <div className="flex items-center gap-1.5">
                {liveDiffers && (
                  <span className="alert-pulse inline-flex items-center rounded-lg px-2 py-1 text-[11px] font-extrabold text-white shadow-sm md:text-xs" style={{ background: TIER_COLORS[market.liveTier] }} data-live-pill={market.liveTier}>
                    {market.liveLabel} 第 {market.liveTier} 档
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-extrabold text-white shadow-sm md:text-sm" style={{ background: tierColor }} data-stage-pill title="按 SPY、VIX 收盘确认的档位">
                  {(model.tier ?? 0) >= 2 ? '⚠ ' : ''}第 {model.tier} 档 · {model.tierName}{liveDiffers ? ' · 收盘' : ''}
                </span>
                <span className="group relative">
                  <button type="button" aria-label="查看分档与仓位规则" data-rules-trigger className="grid h-8 w-8 min-h-0 place-items-center rounded-lg text-ink-muted hover:bg-buy/10 hover:text-buy focus:bg-buy/10 focus:text-buy">ⓘ</button>
                  <div role="tooltip" data-rules className="invisible absolute right-0 top-9 z-30 w-[min(360px,calc(100vw-48px))] space-y-1.5 rounded-xl border border-neutral/50 bg-surface-overlay p-3 text-xs leading-relaxed text-ink-secondary opacity-0 shadow-xl transition-opacity group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
                    <p><b className="mr-1 text-ink-primary">判定顺序</b>总仓位 → Beta → 分档。按 SPY、VIX 收盘判定，SPY 200 日线向下时降一档。</p>
                    <p><b className="mr-1 text-ink-primary">总仓位</b>现金和 SGOV 算空仓。平时上限 30%；恐慌性下跌且 CNN ≤ 20 才能超过 30%；再满足 VIX ≥ 25 可到 50%。</p>
                    <p><b className="mr-1 text-ink-primary">加仓间隔</b>一档只买一批，两次升档至少隔 5 个交易日。看其他档位时按现在的仓位估算额度。</p>
                    <p><b className="mr-1 text-ink-primary">期权</b>只买 QQQ 深实值长期期权（Delta≈0.8、15 个月以上），成本最多占总资产 5%。第 2 档最多用一半，第 3、4 档可用全部。</p>
                    {position && <p><b className="mr-1 text-ink-primary">持仓明细</b>TQQQ 正股 {money(position.tqqqValue)}，TQQQ 期权现值 {money(position.tqqqOptionValue)}，期权成本 {money(position.optionCost)}{position.optionOver ? `，超出 ${money(position.optionOverValue)}` : ''}。</p>}
                  </div>
                </span>
              </div>
            )}
          />
          <div className="grid gap-1.5 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] md:gap-6">
            <div data-market="spy">
              <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
                <span className="text-sm font-bold text-ink-primary">SPY</span>
                <SessionChip label={market.liveLabel} />
                <strong className="text-2xl font-extrabold tracking-tight md:text-3xl" style={{ color: spyColor }}>${market.spy.toFixed(2)}</strong>
                <span className="rounded-md px-1.5 py-0.5 text-xs font-extrabold text-white" style={{ background: spyColor }}>−{market.drawdownPct.toFixed(1)}%</span>
                <span className="ml-auto text-[11px] text-ink-muted" title={`52 周高点 ${market.spyHigh.toFixed(2)}（${market.spyHighDate}）`} data-spy-close>
                  {market.liveLabel ? `收盘 $${market.close.spy.toFixed(2)} · −${market.close.drawdownPct.toFixed(1)}%` : '距 52 周高点'}
                </span>
              </div>
              <Ruler
                ticks={market.spyTicks}
                segments={market.spyTicks.slice(1).map((t, i) => ({ from: market.spyTicks[i].at, to: t.at, color: TIER_COLORS[i] }))}
                marker={market.spyMarker}
                label={`SPY 回撤 ${market.drawdownPct.toFixed(1)}%`}
              />
            </div>
            <div data-market="vix">
              <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
                <span className="text-sm font-bold text-ink-primary">VIX</span>
                <SessionChip label={market.liveLabel} />
                <strong className="text-2xl font-extrabold tracking-tight md:text-3xl" style={{ color: vixColor }}>{market.vix.toFixed(2)}</strong>
                <span className="rounded-md px-1.5 py-0.5 text-xs font-extrabold text-white" style={{ background: vixColor }}>{VIX_MOOD[vixLevel(market.vix)]}</span>
                {market.liveLabel && Math.abs(market.vix - market.close.vix) >= 0.005 && <span className="text-[11px] text-ink-muted" data-vix-close>收盘 {market.close.vix.toFixed(2)}</span>}
                <span className={`ml-auto text-[11px] ${market.trendOk ? 'text-ink-muted' : 'font-semibold text-loss'}`}>
                  SPY 200 日线 {market.trendOk ? '↑' : '↓'} {market.slopePct >= 0 ? '+' : ''}{market.slopePct.toFixed(2)}%
                </span>
              </div>
              <Ruler
                ticks={market.vixTicks}
                segments={[[0, 14.3], [14.3, 42.9], [42.9, 60], [60, 85.7], [85.7, 100]].map(([from, to], i) => ({ from, to, color: TIER_COLORS[i] }))}
                marker={market.vixMarker}
                label={`VIX ${market.vix.toFixed(2)}，分界 20、30、36、45`}
              />
            </div>
          </div>
          {qqqChannel && (
            <p
              className="mt-1.5 text-[11px] tabular-nums text-ink-secondary md:text-xs"
              data-qqq-channel={qqqChannel.step}
              title="通道 = 200 日均线 ± 1.5 倍标准差。回测 2000–2026 共 18 轮 QQQ 击穿：只看 QQQ 击穿就买 TQQQ，33% 一年后是亏的；加上标普也确认，降到 20%–25%。所以要两个都满足，再和 SPY + VIX 分档取小的。"
            >
              📉 QQQ 通道
              {qqqChannel.qqq && <> 下沿 <b className="text-ink-primary">${qqqChannel.qqq.band.toFixed(2)}</b> · 收盘 ${qqqChannel.qqq.close.toFixed(2)}（Z {qqqChannel.qqq.z.toFixed(2)}）</>}
              {' · '}<b className={qqqChannel.capPct > 0 ? 'text-loss' : 'text-ink-primary'} data-qqq-channel-cap>TQQQ {qqqChannel.capPct > 0 ? `最多 ${qqqChannel.capPct}%` : '不开'}</b>
              <span className="block text-ink-muted">{qqqChannel.text}</span>
            </p>
          )}

          <div className="mt-1 grid grid-cols-5 gap-1 md:gap-1.5" role="group" aria-label="查看各档条件">
            {model.tiers.map((t) => {
              const selected = (openTier ?? model.defaultTier) === t.tier;
              const current = model.tier === t.tier;
              return (
                <button
                  key={t.tier}
                  type="button"
                  data-tier-button={t.tier}
                  aria-pressed={selected}
                  onClick={() => setOpenTier(t.tier)}
                  className={`min-h-11 rounded-lg border-2 px-0.5 py-1 text-center leading-tight transition-colors md:rounded-xl ${current ? 'text-white shadow-md' : selected ? 'bg-surface-raised' : 'border-neutral/40 bg-surface-base/60 hover:border-ink-muted'}`}
                  style={current ? { background: TIER_COLORS[t.tier], borderColor: TIER_COLORS[t.tier] } : selected ? { borderColor: TIER_COLORS[t.tier] } : undefined}
                >
                  <span className={`flex items-center justify-center gap-1 text-[10px] font-extrabold md:text-xs ${current ? 'text-white' : 'text-ink-primary'}`}>
                    {!current && <i className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: TIER_COLORS[t.tier] }} />}{t.name}
                  </span>
                  <small className={`text-[9px] md:text-[10px] ${current ? 'font-bold text-white/90' : t.tier === market.liveTier && liveDiffers ? 'font-bold text-ink-primary' : 'text-ink-muted'}`}>第 {t.tier} 档{current ? (liveDiffers ? ' · 收盘' : ' · 现在') : t.tier === market.liveTier && liveDiffers ? ` · ${market.liveLabel}` : ''}</small>
                </button>
              );
            })}
          </div>

          {shown && (shown.index === 0
            ? <SellZoneBox watch={model.sellWatch} current={model.tier === 0} money={money} />
            : <TierDetailBox d={shown} money={money} position={model.position} />)}
          {model.notes.map((note) => <p key={note} className="mt-1.5 text-[11px] font-semibold text-trim">⏳ {note}</p>)}
        </div>
      )}

      {/* ④ 情景亏损 */}
      <div className={card} data-ladder-card="scenario">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-[15px] font-bold text-ink-primary md:text-base">
            <span aria-hidden="true" className="text-buy">⟲</span>情景亏损
            <span className="text-[10px] font-normal text-ink-muted md:text-[11px]">第 2 档历史 · 各 6 次</span>
          </h3>
          <div className="flex gap-0.5 rounded-lg bg-neutral/30 p-0.5" role="group" aria-label="切换市场情景">
            {(['bull', 'bear'] as const).map((value) => (
              <button
                key={value}
                type="button"
                data-regime-button={value}
                aria-pressed={regime === value}
                onClick={() => onRegimeChange?.(value)}
                className={`min-h-8 whitespace-nowrap rounded-md px-2.5 text-[11px] font-bold ${regime === value ? 'bg-surface-raised text-buy shadow-sm' : 'text-ink-secondary'}`}
              >
                {value === 'bull' ? '牛市回调' : '熊市'}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-1.5 md:gap-2.5">
          {([['TQQQ', scenario.tqqqLoss], ['QQQM', scenario.qqqmLoss]] as const).map(([name, [loss, worst]]) => (
            <article key={name} data-scenario-loss={name} className="rounded-xl border border-neutral/40 bg-surface-base/50 p-2 md:px-3 md:py-2.5">
              <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
                <span className="text-sm font-bold text-ink-primary">{name}</span>
                <strong className="text-lg font-bold tracking-tight text-loss md:text-xl">−{money(loss)}</strong>
                <span className="w-full text-[10px] text-ink-muted md:ml-auto md:w-auto md:text-[11px]">最坏 −{money(worst)}</span>
              </div>
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-neutral/30" aria-hidden="true">
                <span className="block h-full rounded-full bg-loss/80" style={{ width: `${(loss / worstScale) * 100}%` }} />
              </div>
            </article>
          ))}
        </div>
        <p className={`mt-2.5 text-[11px] ${regime === 'bear' ? 'font-semibold text-loss' : 'text-ink-secondary'}`}>
          {regime === 'bear' ? '熊市：用熊市表，回调档不买，深档仓位减半。' : '牛熊难辨时，多买 QQQM、不买 TQQQ。'}
        </p>
      </div>
    </section>
  );
}

type Detail = NonNullable<ReturnType<typeof tierDetail>>;
type Position = LadderModel['position'];

/**
 * 这一档能买什么（档内台阶，muse 报告）：上面一排台阶「−5% 0% · −7.5% 5% · −10% 10%」，现在这一步实心；
 * 下面四格：合计 / QQQM / TQQQ / 期权各最多多少、你现在多少；再一行「先买 · 不买」。只写结论，不写原因。
 */
function PlanStrip({ plan, position, tqqqHeldPct, color }: { plan: TierPlan; position: Position; tqqqHeldPct: number; color: string }) {
  const { row } = plan;
  const pill = (ok: boolean) => (
    <span className={`ml-1 rounded px-1 py-px text-[9px] font-extrabold text-white md:text-[10px] ${ok ? 'bg-gain' : 'bg-loss'}`}>{ok ? '✓ 能买' : '✗ 不能买'}</span>
  );
  const qqqmHeld = position?.qqqmPct ?? null;
  const optionHeld = position?.optionCostPct ?? null;
  const sumHeld = qqqmHeld !== null && optionHeld !== null ? qqqmHeld + tqqqHeldPct + optionHeld : null;
  const now = (held: number | null, cap: number) => held === null ? null : (
    <small className={`block text-[10px] md:text-[11px] ${held > cap + 1e-9 ? 'font-bold text-loss' : 'text-ink-muted'}`}>你现在 {held.toFixed(1)}%</small>
  );
  const cell = 'bg-surface-raised px-3 py-2';
  const big = 'block text-lg font-extrabold tracking-tight md:text-2xl';
  return (
    <div className="border-t border-neutral/40" data-tier-plan>
      <div className="flex flex-wrap items-center gap-1 px-3 pt-2.5" data-plan-steps>
        <span className="mr-0.5 text-[10px] font-semibold text-ink-muted md:text-[11px]">档内台阶{plan.table === 'bear' ? '（熊市表）' : ''}</span>
        {plan.steps.map((st, i) => (
          <span
            key={st.at}
            data-plan-step={st.at}
            data-active={i === plan.active}
            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold tabular-nums md:text-[11px] ${i === plan.active ? 'text-white' : 'border-neutral/40 text-ink-secondary'}`}
            style={i === plan.active ? { background: color, borderColor: color } : undefined}
          >
            −{st.at}% · {st.total}%
          </span>
        ))}
      </div>
      <p className="px-3 pb-1.5 pt-2 text-[10px] font-bold text-ink-secondary md:text-[11px]" data-plan-mode={plan.mode}>
        {plan.mode === 'now' ? `这一步 · SPY 跌到 −${row.at}%` : '这一档最多（台阶给满）'}
      </p>
      <div className="grid grid-cols-2 gap-px border-y border-neutral/40 bg-neutral/40 tabular-nums md:grid-cols-4">
        <div className={cell}>
          <span className="block text-[10px] font-semibold text-ink-muted md:text-[11px]">合计（QQQM+TQQQ+期权）</span>
          <b className={`${big} ${row.total > 0 ? 'text-ink-primary' : 'text-loss'}`} data-plan-total>{row.total > 0 ? `≤ ${row.total}%` : '观望'}</b>
          {now(sumHeld, row.total)}
        </div>
        <div className={cell}>
          <span className="flex items-center text-[10px] font-semibold text-ink-muted md:text-[11px]">QQQM{row.qqqm > 0 && pill(true)}</span>
          <b className={`${big} ${row.qqqm > 0 ? 'text-gain' : 'text-ink-primary'}`} data-plan-qqqm>{row.qqqm > 0 ? `≤ ${row.qqqm}%` : '只定投'}</b>
          {now(qqqmHeld, row.qqqm > 0 ? row.qqqm : Infinity)}
        </div>
        <div className={cell}>
          <span className="flex items-center text-[10px] font-semibold text-ink-muted md:text-[11px]">TQQQ{pill(row.tqqq > 0)}</span>
          <b className={`${big} ${row.tqqq > 0 ? 'text-gain' : 'text-loss'}`} data-tier-cap>{row.tqqq > 0 ? `≤ ${row.tqqq}%` : '不能买'}</b>
          {now(tqqqHeldPct, row.tqqq)}
        </div>
        <div className={cell}>
          <span className="flex items-center text-[10px] font-semibold text-ink-muted md:text-[11px]">期权{pill(row.options > 0)}</span>
          <b className={`${big} ${row.options > 0 ? 'text-gain' : 'text-loss'}`} data-plan-options>{row.options > 0 ? `≤ ${row.options}%` : '不能买'}</b>
          {now(optionHeld, row.options)}
          {row.options > 0 && <small className="block text-[10px] font-bold text-ink-secondary md:text-[11px]">只买 QQQ 深实值</small>}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-1.5 px-3 py-2.5 text-xs md:text-sm">
        <p className="rounded-lg bg-gain/10 px-2 py-1.5" data-plan-first><span className="mr-1.5 text-[10px] font-bold text-gain md:text-[11px]">先买</span><b className="font-extrabold text-ink-primary">{row.first}</b></p>
        <p className="rounded-lg bg-loss/10 px-2 py-1.5" data-plan-avoid><span className="mr-1.5 text-[10px] font-bold text-loss md:text-[11px]">不买</span><b className="font-extrabold text-ink-primary">{row.avoid}</b></p>
      </div>
      {plan.liveStep && (
        <p className="px-3 pb-2.5 text-xs font-extrabold text-amber-600 dark:text-amber-400" data-plan-live-step={plan.liveStep.row.at}>
          ⏳ {plan.liveStep.label}已到 −{plan.liveStep.row.at}% 这一步（合计 ≤ {plan.liveStep.row.total}%），等收盘确认
        </p>
      )}
      {plan.note && <p className="px-3 pb-2.5 text-xs font-extrabold text-amber-600 dark:text-amber-400" data-plan-note>⚠ {plan.note}</p>}
    </div>
  );
}

/** 档位明细：上面两条条件（SPY 跌多少、VIX 多少），下面这一档能买 / 不能买什么，最后一行写现在实际能不能买。 */
function TierDetailBox({ d, money, position }: { d: Detail; money: (value: number) => string; position: Position }) {
  const color = TIER_COLORS[Math.max(0, Math.min(4, d.index))];
  const tick = (met: boolean | null) => (met === null ? '' : met ? '✓ ' : '✗ ');
  const tone = (met: boolean | null) => (met === null ? 'text-ink-muted' : met ? 'text-gain' : 'text-loss');
  const reached = d.spyMet && d.vixMet !== false;
  let verdict: { text: string; cls: string } | null;
  if (d.blockedBy) {
    verdict = { text: `🚫 ${d.role === 'current' ? '现在' : '到了也'}不能买 —— ${d.blockedBy}`, cls: 'bg-loss text-white' };
  } else if (!d.plan || d.plan.row.tqqq <= 0) {
    verdict = null;
  } else if (d.role === 'current') {
    verdict = d.tqqqRoom > 0
      ? { text: `本档实际能买 TQQQ ${money(d.tqqqRoom)}（只买这一批）`, cls: 'bg-gain text-white' }
      : { text: `本档实际能买 TQQQ $0 —— ${d.tqqqNote}`, cls: 'bg-loss text-white' };
  } else {
    verdict = { text: `到了以后 TQQQ 最多再加 ${d.tierAddPct.toFixed(1)}%（约 ${money(d.tierAddValue)}）`, cls: 'bg-amber-500 text-white' };
  }
  return (
    <div data-tier-detail={d.index} className="mt-2 overflow-hidden rounded-xl border-2 bg-surface-raised" style={{ borderColor: color }}>
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-white" style={{ background: color }}>
        <strong className="text-sm font-extrabold">第 {d.index} 档 · {d.name}</strong>
        <small className="text-[11px] font-bold text-white/90">
          {d.role === 'current' ? '现在就在这一档' : d.role === 'next' ? (reached ? '条件已到，等收盘 / 间隔' : '下一档 · 还没到') : reached ? '条件已满足' : '还没到'}
        </small>
      </div>
      <div className="grid grid-cols-2 divide-x divide-neutral/40 px-1 py-2.5 tabular-nums md:py-3">
        <div className="px-2">
          <span className="block text-[10px] font-semibold text-ink-muted md:text-[11px]">SPY 回撤</span>
          <b className="block text-lg font-extrabold tracking-tight text-ink-primary md:text-2xl" data-tier-spy-rule>{d.spyRule}</b>
          <small className="block text-[10px] text-ink-muted md:text-[11px]">{d.spyRulePrice}</small>
          <small className={`block text-[10px] font-bold md:text-[11px] ${tone(d.spyMet)}`} data-tier-spy>{tick(d.spyMet)}{d.spyNow}{d.spyMet ? '' : ` · ${d.spyGap}`}</small>
        </div>
        <div className="px-2">
          <span className="block text-[10px] font-semibold text-ink-muted md:text-[11px]">VIX 收盘</span>
          <b className="block text-lg font-extrabold tracking-tight text-ink-primary md:text-2xl" data-tier-vix-rule>{d.vixRule}</b>
          <small className="block text-[10px] text-ink-muted md:text-[11px]">{d.vixMet === null ? '这一档不看 VIX' : '按收盘判定'}</small>
          <small className={`block text-[10px] font-bold md:text-[11px] ${tone(d.vixMet)}`} data-tier-vix>{tick(d.vixMet)}{d.vixNow}{d.vixMet === false ? ` · ${d.vixGap}` : ''}</small>
        </div>
      </div>
      {d.plan && <PlanStrip plan={d.plan} position={position} tqqqHeldPct={d.heldPct} color={color} />}
      {verdict && <p className={`px-3 py-2 text-xs font-extrabold md:text-sm ${verdict.cls}`} data-tier-room={Math.round(d.tqqqRoom)}>{verdict.text}</p>}
    </div>
  );
}

/** 读数属于哪个时段：盘前 / 盘中 / 盘后 / 夜盘 / 休市；没有实时价写「收盘」 */
function SessionChip({ label }: { label: string | null }) {
  return (
    <span className={`rounded px-1 py-px text-[10px] font-bold ${label ? 'bg-buy/15 text-buy' : 'bg-neutral/30 text-ink-muted'}`} data-session-chip>
      {label ?? '收盘'}
    </span>
  );
}

const fmtShares = (n: number) => (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toFixed(2));

/**
 * 第 0 档 · 卖出档：这一档本来就不买，只写手里拿着的哪些该卖、卖多少（2026-11-23 用户要求）。
 * Z ≥ +1.5 平时卖一半（另一半留着），债券报警时卖完；+1 起算「快到了」。SPY、VIX、TQQQ 仓位都不写。
 */
function SellZoneBox({ watch, current, money }: { watch: SellWatch | null; current: boolean; money: (value: number) => string }) {
  const color = TIER_COLORS[0];
  const selling = watch?.items.filter((i) => i.action !== 'watch') ?? [];
  const near = watch?.items.filter((i) => i.action === 'watch') ?? [];
  const mood = watch?.sentiment;
  const moodCls = !mood ? '' : mood.level === 'hot' ? 'text-red-600 dark:text-red-400' : mood.level === 'warm' ? 'text-orange-600 dark:text-orange-400' : mood.level === 'fear' ? 'text-red-800 dark:text-red-300' : 'text-ink-primary';
  let verdict: { tone: string; text: string; cls: string } | null = null;
  if (watch && !current) verdict = { tone: 'wait', text: '还没到卖出档 · 先不卖', cls: 'bg-neutral/25 text-ink-primary' };
  else if (watch && selling.length > 0) verdict = { tone: 'sell', text: `要卖 ${selling.length} 只 · 合计约 ${money(watch.sellValue)}`, cls: 'bg-red-600 text-white' };
  else if (watch) verdict = { tone: 'calm', text: '拿着的都没到 Z +1.5 · 不用卖', cls: 'bg-teal-600 text-white' };
  const alarm = watch?.fedAlarm ?? null;
  return (
    <div data-tier-detail={0} data-sell-zone className="mt-2 overflow-hidden rounded-xl border-2 bg-surface-raised" style={{ borderColor: color }}>
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-white" style={{ background: color }}>
        <strong className="text-sm font-extrabold">第 0 档 · 卖出档</strong>
        <small className="text-[11px] font-bold text-white/90">{current ? '现在就在这一档' : '还没到'}</small>
      </div>
      <p className="border-b border-neutral/40 px-3 py-1.5 text-[11px] text-ink-muted" data-sell-rule>
        Z ≥ 1.5 <b className="text-amber-600 dark:text-amber-400">卖一半</b>（另一半留着不卖）· 债券同时报警才 <b className="text-red-600">卖完</b>
        {mood && <> · 情绪 <b className={moodCls} data-sell-mood>{mood.label}</b>{mood.cnn !== null ? `（CNN ${mood.cnn.toFixed(0)}）` : ''}</>}
      </p>
      <p className={`border-b border-neutral/40 px-3 py-1 text-[11px] font-bold ${alarm?.on ? 'text-red-600 dark:text-red-400' : 'text-ink-muted'}`} data-sell-fed-alarm={alarm ? String(alarm.on) : 'pending'}>
        {alarm ? (alarm.on ? `🚨 ${alarm.text} → 冲上沿的卖完` : '✅ 债券没报警 → 冲上沿的只卖一半') : '债券报警读取中 · 先按只卖一半'}
      </p>
      {!watch ? (
        <p className="px-3 py-3 text-xs text-ink-muted">通道数据读取中…</p>
      ) : (
        <>
          {selling.length > 0 && (
            <ul className={`divide-y divide-neutral/40 ${current ? '' : 'opacity-60'}`} data-sell-list>
              {selling.map((item) => (
                <li key={item.symbol} data-sell-item={item.symbol} className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 px-3 py-2 tabular-nums">
                  <span data-sell-action={item.action} className={`rounded-md px-2 py-0.5 text-xs font-extrabold text-white ${item.action === 'all' ? 'bg-red-600' : 'bg-amber-500'}`}>
                    {item.action === 'all' ? '卖完' : '卖一半'}
                  </span>
                  <b className="text-sm font-extrabold text-ink-primary">{item.symbol}</b>
                  <span className="text-[11px] text-ink-muted">{item.name !== item.symbol ? `${item.name} · ` : ''}Z +{item.z.toFixed(2)}</span>
                  <span className="ml-auto text-sm font-extrabold text-ink-primary" data-sell-amount>
                    {item.shares === null ? '持仓读取中' : `${fmtShares(item.sellShares)} 股 ≈ ${money(item.sellValue)}`}
                  </span>
                  {item.pnlPct !== null && <small className={`text-[11px] font-bold ${item.pnlPct >= 0 ? 'text-gain' : 'text-loss'}`}>{item.pnlPct >= 0 ? '+' : ''}{item.pnlPct.toFixed(0)}%</small>}
                </li>
              ))}
            </ul>
          )}
          {near.length > 0 && (
            <p className="px-3 py-2 text-[11px] text-ink-muted" data-sell-near>
              快到 Z +1.5：{near.map((i) => `${i.symbol} +${i.z.toFixed(2)}`).join('、')}
            </p>
          )}
        </>
      )}
      {verdict && <p className={`px-3 py-2 text-xs font-extrabold md:text-sm ${verdict.cls}`} data-sell-verdict={verdict.tone}>{verdict.text}</p>}
    </div>
  );
}
