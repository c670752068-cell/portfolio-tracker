// TQQQ 分档与仓位（2026-11-22 按 ChatGPT 设计稿重做，取代原来的 TqqqGateBanner）。
// 四块：买入状态 → 当前总仓位 → 市场位置（SPY / VIX 刻度尺 + 五档）→ 情景亏损。字少、数字大、规则收进 ⓘ。
import { useState, type ReactNode } from 'react';
import { formatDisplayMoney } from '../displayCurrency';
import { regimeScenario, type Regime } from '../regimeScenarios';
import { TIER_COLORS, tierDetail, type LadderModel, type RulerTick } from '../tqqqLadderModel';
import type { DisplayCurrency, ExchangeRates } from '../types';

const card = 'rounded-2xl border border-neutral/40 bg-surface-raised p-3.5 shadow-sm md:p-5';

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
      <div className="flex h-2 overflow-hidden rounded-full bg-neutral/30">
        {segments.map((seg, i) => (
          <span key={i} className={i ? 'border-l-2 border-surface-raised' : ''} style={{ width: `${seg.to - seg.from}%`, background: seg.color }} />
        ))}
      </div>
      <span
        className="absolute -top-1 h-4 w-2 -translate-x-1/2 rounded-md border-2 border-surface-raised bg-ink-primary shadow"
        style={{ left: `${marker}%` }}
        data-ruler-marker={marker.toFixed(1)}
      />
      <div className="relative mt-1 h-9">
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

export function TqqqLadderPanel({ model, displayCurrency, rates, regime = 'bull', onRegimeChange }: {
  model: LadderModel;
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
  const tierColor = TIER_COLORS[Math.max(0, Math.min(4, model.tier ?? 0))];
  const scenario = regimeScenario(regime, {
    spy: null, qqqm: null, tqqq: null,
    tqqqHeld: position?.tqqqValue ?? 0,
    qqqmHeld: position ? (position.qqqmPct / 100) * position.nav : 0,
    roomValue: 0,
  });
  const worstScale = Math.max(1, scenario.tqqqLoss[1], scenario.qqqmLoss[1]);

  return (
    <section data-tqqq-ladder={model.tier ?? ''} data-regime={regime} className="space-y-2.5 md:space-y-3">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-base font-bold tracking-tight text-ink-primary md:text-lg">TQQQ 分档与仓位</h2>
        {model.asOf && <span className="text-[11px] text-ink-muted tabular-nums">{model.asOf} 收盘</span>}
      </div>

      {/* ① 买入状态 */}
      <div className={card} data-ladder-card="decisions">
        <Heading icon="🛡" title="买入状态" />
        <div className="grid grid-cols-3 gap-1.5 md:gap-2.5">
          {model.decisions.map((d) => (
            <article key={d.key} data-decision={d.key} data-allowed={d.allowed} className="min-w-0 rounded-xl border border-neutral/40 bg-surface-base/50 p-2 md:p-3">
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
        {model.pauseNote && (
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
                  <strong className="text-4xl font-extrabold tracking-tighter text-ink-primary md:text-[40px]" data-position-pct>{position.pct.toFixed(1)}%</strong>
                  <span className="whitespace-nowrap text-xs text-ink-secondary">/ <b className="text-ink-primary">{position.capPct}%</b> 上限</span>
                </div>
                <div className="whitespace-nowrap text-right tabular-nums">
                  <span className="block text-[11px] text-ink-muted">{position.over ? '超出金额' : '仓位余量'}</span>
                  <strong className={`text-base font-bold md:text-lg ${position.over ? 'text-loss' : 'text-gain'}`}>
                    {position.over ? `约 ${money(position.overValue)}` : money(position.roomValue)}
                  </strong>
                </div>
              </div>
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
            <span>总资产 <b className="text-ink-primary">{money(position.nav)}</b></span>
            <span>TQQQ 正股 <b className="text-ink-primary">{position.tqqqPct.toFixed(1)}%</b></span>
            <span>QQQM <b className="text-ink-primary">{position.qqqmPct.toFixed(1)}%</b></span>
            <span>期权成本 <b className={position.optionOver ? 'text-loss' : 'text-ink-primary'}>{position.optionCostPct.toFixed(1)}% / {position.optionCapPct.toFixed(0)}%</b></span>
          </div>
        </div>
      )}

      {/* ③ 市场位置 */}
      {market && (
        <div className={`${card} relative z-20`} data-ladder-card="market">
          <Heading
            icon="📈"
            title="市场位置"
            right={(
              <div className="flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-bold" style={{ color: tierColor, background: `${tierColor}22` }} data-stage-pill>
                  <i className="h-1.5 w-1.5 rounded-full" style={{ background: tierColor }} />第 {model.tier} 档 · {model.tierName}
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
                <strong className="text-2xl font-bold tracking-tight text-ink-primary">${market.spy.toFixed(2)}</strong>
                <span className="text-xs font-bold" style={{ color: tierColor }}>−{market.drawdownPct.toFixed(1)}%</span>
                <span className="ml-auto text-[11px] text-ink-muted" title={`52 周高点 $${market.spyHigh.toFixed(2)}（${market.spyHighDate}）`}>距 52 周高点</span>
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
                <strong className="text-2xl font-bold tracking-tight text-ink-primary">{market.vix.toFixed(2)}</strong>
                <span className="text-xs font-bold" style={{ color: tierColor }}>{model.tierName}</span>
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
                  className={`min-h-11 rounded-lg border px-0.5 py-1 text-center leading-tight transition-colors md:rounded-xl ${selected ? 'border-buy bg-buy/10' : 'border-neutral/40 bg-surface-base/50 hover:border-buy/60'}`}
                >
                  <span className="flex items-center justify-center gap-1 text-[10px] font-bold text-ink-primary md:text-xs">
                    <i className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: TIER_COLORS[t.tier] }} />{t.name}
                  </span>
                  <small className={`text-[9px] md:text-[10px] ${current ? 'font-bold text-ink-primary' : 'text-ink-muted'}`}>第 {t.tier} 档{current ? ' · 当前' : ''}</small>
                </button>
              );
            })}
          </div>

          {shown && (
            <div
              data-tier-detail={shown.index}
              className={`mt-2 rounded-xl p-2.5 md:p-3 ${shown.role === 'next' ? 'bg-orange-500/10' : shown.role === 'current' && shown.tqqqRoom > 0 ? 'bg-gain/10' : 'border border-neutral/40 bg-surface-base/50'}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <strong className={`text-xs font-bold ${shown.role === 'next' ? 'text-orange-600 dark:text-orange-300' : shown.role === 'current' && shown.tqqqRoom > 0 ? 'text-gain' : 'text-ink-primary'}`}>
                  {shown.role === 'next' ? `距第 ${shown.index} 档` : `第 ${shown.index} 档 · ${shown.name}`}
                </strong>
                <small className="text-[10px] text-ink-muted">{shown.role === 'current' ? '当前档' : '按现仓估算'}</small>
              </div>
              <div className="mt-1.5 grid grid-cols-3 divide-x divide-neutral/40 tabular-nums">
                <div className="pr-2">
                  <span className="block text-[10px] text-ink-muted md:text-[11px]">SPY</span>
                  <b className="block text-base font-bold tracking-tight text-ink-primary md:text-xl" data-tier-spy>{shown.spyGap}</b>
                  <small className="block text-[9px] text-ink-muted md:text-[10px]">{shown.spyTarget}</small>
                </div>
                <div className="px-2">
                  <span className="block text-[10px] text-ink-muted md:text-[11px]">VIX</span>
                  <b className="block text-base font-bold tracking-tight text-ink-primary md:text-xl" data-tier-vix>{shown.vixGap}</b>
                  <small className="block text-[9px] text-ink-muted md:text-[10px]">{shown.vixTarget}</small>
                </div>
                <div className="pl-2">
                  <span className="block text-[10px] text-ink-muted md:text-[11px]">TQQQ 还能买</span>
                  <b className={`block text-base font-bold tracking-tight md:text-xl ${shown.tqqqRoom > 0 ? 'text-gain' : 'text-ink-primary'}`} data-tier-room>{shown.tqqqRoom > 0 ? money(shown.tqqqRoom) : '$0'}</b>
                  <small className="block text-[9px] text-ink-muted md:text-[10px]">{shown.tqqqNote}</small>
                </div>
              </div>
            </div>
          )}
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
          {regime === 'bear' ? '熊市：TQQQ、期权都不开，只加 QQQM。' : '牛熊难辨时，多买 QQQM、不买 TQQQ。'}
        </p>
      </div>
    </section>
  );
}
