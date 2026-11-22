import { useState } from 'react';
import { formatDisplayMoney } from '../displayCurrency';
import { SEVERITY_LABEL, SEVERITY_STYLE, betaSeverity, spySeverity, trendSeverity, vixSeverity, type Severity } from '../marketSeverity';
import type { PortfolioBeta } from '../portfolioBeta';
import { regimeScenario, type Regime } from '../regimeScenarios';
import { gateIsOpen, tqqqRoom, type TqqqGate, type TqqqTier } from '../tqqqGate';
import type { TqqqLimits } from '../tqqqLimits';
import type { DisplayCurrency, ExchangeRates, PortfolioMetrics } from '../types';

const FALLBACK_TIERS: TqqqTier[] = [
  { tier: 0, name: '平时', spyDrawdownMinPct: 0, vixCloseMin: null, tqqqCapPct: 0, qqqm: '只做定投', optionsShare: 0 },
  { tier: 1, name: '回调', spyDrawdownMinPct: 5, vixCloseMin: null, tqqqCapPct: 0, qqqm: '可以加', optionsShare: 0 },
  { tier: 2, name: '恐慌', spyDrawdownMinPct: 10, vixCloseMin: 30, tqqqCapPct: 15, qqqm: '可以加', optionsShare: 0.5 },
  { tier: 3, name: '深度恐慌', spyDrawdownMinPct: 15, vixCloseMin: 36, tqqqCapPct: 20, qqqm: '可以加', optionsShare: 1 },
  { tier: 4, name: '极端', spyDrawdownMinPct: 20, vixCloseMin: 45, tqqqCapPct: 30, qqqm: '可以加', optionsShare: 1 },
];

function tierCondition(level: TqqqTier): string {
  if (level.tier === 0) return 'SPY 跌不到 5%';
  if (level.vixCloseMin === null) return `SPY 跌 ${level.spyDrawdownMinPct}–10%`;
  return `SPY 跌 ≥ ${level.spyDrawdownMinPct}% 且 VIX ≥ ${level.vixCloseMin}`;
}

function signed(value: number, digits = 1) {
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`;
}

function heldValue(metrics: PortfolioMetrics | null, symbol: string): number {
  return metrics?.holdingsMetrics
    .filter((m) => m.holding.assetType !== 'option' && m.holding.symbol.trim().toUpperCase() === symbol)
    .reduce((sum, m) => sum + Math.abs(m.marketValue), 0) ?? 0;
}

/**
 * TQQQ 分档卡片（放在 VIX 卡片下面）：现在第几档、还能不能买、卡在哪；
 * 牛 / 熊两种情况下你会再亏多少。细节（五档条件、规则）折叠起来。只提醒，不下单。
 */
export function TqqqGateBanner({ gate, metrics, displayCurrency, rates, limits: limitsProp = null, beta = null, regime = 'bull', regimeAuto = true, onRegimeChange, optionBudgetOver = false }: {
  gate: TqqqGate | null;
  metrics: PortfolioMetrics | null;
  displayCurrency: DisplayCurrency;
  rates: ExchangeRates;
  limits?: TqqqLimits | null;
  beta?: PortfolioBeta | null;
  regime?: Regime;
  /** true = 没手动选过，按 200 日线自动判断 */
  regimeAuto?: boolean;
  onRegimeChange?: (regime: Regime | null) => void;
  /** 期权预算（按成本，总资产 5%）已经超了：任何一档都不能再买期权 */
  optionBudgetOver?: boolean;
}) {
  const money = (value: number) => formatDisplayMoney(value, displayCurrency, rates);
  const room = tqqqRoom(gate, metrics);
  const open = gateIsOpen(gate);
  // 总仓位 / Beta 还没算出来时，先只按分档
  const limits: TqqqLimits | null = limitsProp ?? (room ? {
    room: room.roomValue,
    binding: 'ladder',
    lines: [{ kind: 'ladder', label: '分档', room: room.roomValue, text: `这一档 TQQQ 最多 ${room.allowedPct.toFixed(0)}%，现在 ${room.heldPct.toFixed(1)}%` }],
    pending: false,
  } : null);
  const tiers = gate?.config?.tiers ?? FALLBACK_TIERS;
  const tier = gate?.tier;
  const gap = gate?.config?.batchGapSessions ?? 5;
  const hardCap = gate?.config?.maxWeightPct ?? 30;
  const pending = gate?.marketTier !== undefined && tier !== undefined && gate.marketTier > tier;
  const nextConditions = (gate?.conditions ?? []).filter((item) => item.id !== 'trend');
  const trend = gate?.conditions?.find((item) => item.id === 'trend');
  const atTop = tier !== undefined && tier >= tiers[tiers.length - 1].tier;
  const canBuy = open && limits !== null && limits.room > 0;
  const toneText = canBuy ? 'text-gain' : open ? 'text-trim' : 'text-loss';
  const binding = limits?.lines.find((line) => line.kind === limits.binding);

  let title: string;
  if (gate === null) title = 'TQQQ 分档读取中…';
  else if (gate.state === 'unknown' || tier === undefined) title = 'TQQQ 分档读不到 · 按不开处理';
  else title = `第 ${tier} 档 · ${gate.tierName}`;

  let verdict: string;
  if (gate === null || gate.state === 'unknown' || tier === undefined) verdict = '不开 TQQQ';
  else if (!open) verdict = `不开 TQQQ · QQQM ${gate.qqqm}`;
  else if (limits?.pending) verdict = 'TQQQ 先别买 · 总仓位和 Beta 核对中';
  else if (canBuy) verdict = `TQQQ 还能买 ${money(limits!.room)}`;
  else verdict = `现在不能买 TQQQ · ${binding?.label ?? ''}卡住`;

  const scenario = regimeScenario(regime, {
    spy: null, qqqm: null, tqqq: null,
    tqqqHeld: heldValue(metrics, 'TQQQ'), qqqmHeld: heldValue(metrics, 'QQQM'), roomValue: 0,
  });
  const bear = regime === 'bear';

  // 四个读数，按严重程度上色：平静（灰）→ 紧张（黄）→ 恐慌（橙）→ 深度恐慌（红）→ 极端（深红）
  const trendLevel = trendSeverity(trend?.met);
  const betaLevel = beta ? betaSeverity(beta.beta, beta.cap) : null;
  const chips: Array<{ key: string; label: string; value: string; level: Severity; mood: string }> = gate?.spy && gate.vix ? [
    { key: 'spy', label: 'SPY 回撤', value: `${signed(gate.spy.drawdownPct)}%`, level: spySeverity(gate.spy.drawdownPct), mood: SEVERITY_LABEL[spySeverity(gate.spy.drawdownPct)] },
    { key: 'vix', label: 'VIX 收盘', value: gate.vix.close.toFixed(2), level: vixSeverity(gate.vix.close), mood: SEVERITY_LABEL[vixSeverity(gate.vix.close)] },
    { key: 'trend', label: '200 日线', value: trend?.met === false ? '下坡' : '向上', level: trendLevel.level, mood: trendLevel.label },
    { key: 'beta', label: 'Beta / 上限', value: beta ? `${beta.beta.toFixed(2)} / ${beta.cap !== null ? beta.cap.toFixed(2) : '—'}` : '—', level: betaLevel?.level ?? 0, mood: betaLevel?.label ?? '计算中' },
  ] : [];
  // 点哪一档就展开那一档：条件、现在差多少、到了能买多少
  const [openTier, setOpenTier] = useState<number | null>(null);
  // 你现在的仓位（占总资产）：TQQQ 正股（分档管的就是它）、TQQQ 期权、QQQM
  const nav = metrics?.totalValue ?? 0;
  const tqqqOptionValue = metrics?.holdingsMetrics
    .filter((m) => m.holding.assetType === 'option' && (m.holding.option?.underlying ?? m.holding.symbol).trim().toUpperCase().startsWith('TQQQ'))
    .reduce((sum, m) => sum + Math.abs(m.marketValue), 0) ?? 0;
  const held = nav > 0 ? {
    tqqqPct: (heldValue(metrics, 'TQQQ') / nav) * 100,
    tqqqOptionPct: (tqqqOptionValue / nav) * 100,
    qqqmPct: (heldValue(metrics, 'QQQM') / nav) * 100,
  } : null;
  const shownTier = openTier === null ? null : tiers.find((level) => level.tier === openTier) ?? null;

  return (
    <section
      data-tqqq-gate={gate?.state ?? 'loading'}
      data-tqqq-tier={tier ?? ''}
      data-regime={regime}
      className="relative z-20 rounded-2xl border border-neutral/50 bg-surface-raised p-3 text-sm leading-relaxed md:p-4"
    >
      <div className="flex items-baseline justify-between gap-x-3">
        <h2 className="text-sm font-semibold text-ink-secondary md:text-base">TQQQ 分档 · <span className="text-ink-primary">{title}</span></h2>
        <span className="flex items-baseline gap-2">
          {gate?.asOf && <span className="text-[11px] text-ink-muted tabular-nums">{gate.asOf.slice(5)} 收盘</span>}
          {/* 规则说明：鼠标移上去显示，手机点一下显示 */}
          <span className="group relative">
            <button type="button" aria-label="规则说明" data-rules-trigger className="min-h-0 rounded-full px-1 text-ink-muted hover:text-ink-primary focus:text-ink-primary">ⓘ</button>
            <div role="tooltip" data-rules className="invisible absolute right-0 top-6 z-30 w-72 max-w-[85vw] rounded-xl border border-neutral/50 bg-surface-overlay p-3 text-xs leading-relaxed text-ink-secondary opacity-0 shadow-lg transition-opacity group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
              <div className="space-y-1.5 tabular-nums">
                {!atTop && nextConditions.length > 0 && gate?.targetTier !== undefined && (
                  <p>
                    进第 {gate.targetTier} 档还差：{nextConditions.map((item) => (
                      <span key={item.id} data-gate-condition={item.id} data-met={item.met} className="mr-2 inline-block">
                        <span className={item.met ? 'text-gain' : 'text-loss'}>{item.met ? '✓' : '✗'}</span> {item.text}
                      </span>
                    ))}
                  </p>
                )}
                {limits?.lines.map((line) => <p key={line.kind}>{line.label}：{line.text}</p>)}
                <p>
                  亏损按历史 {scenario.stat.count} 次{bear ? '熊市' : '牛市回调'}（{scenario.stat.episodes.map((d) => d.slice(0, 4)).join('、')}）从进第 2 档起又跌的中位 / 最坏幅度算：
                  TQQQ {scenario.stat.tqqqFurther.median}% / {scenario.stat.tqqqFurther.worst}%，QQQM {scenario.stat.qqqFurther.median}% / {scenario.stat.qqqFurther.worst}%。
                  {regimeAuto ? `现在按 200 日线自动选的${bear ? '熊市' : '牛市回调'}。` : <>你手动选的。<button type="button" className="underline" onClick={() => onRegimeChange?.(null)}>改回自动</button></>}
                </p>
                <p>
                  规则：一档只买一批，两次升档至少隔 {gap} 个交易日；200 日线走下坡降一档；第 4 档前最多 20%，硬顶 {hardCap}%；
                  总仓位和 Beta 上限{beta?.capSetOn ? `（${beta.capSetOn} 定为 ${beta.cap?.toFixed(2)}）` : ''}优先于分档。按收盘判定，只提醒不下单。
                </p>
              </div>
            </div>
          </span>
        </span>
      </div>

      <p className={`mt-1 text-lg font-bold md:text-xl ${toneText}`} data-tqqq-verdict>{verdict}</p>

      {/* 五档条：颜色从平静到极端，当前档加粗描边；点一下看那一档的情况 */}
      <ol className="mt-2 grid grid-cols-5 gap-1" aria-label="TQQQ 分档">
        {tiers.map((level) => {
          const current = level.tier === tier;
          const style = SEVERITY_STYLE[Math.min(4, Math.max(0, level.tier)) as Severity];
          return (
            <li key={level.tier} data-tier={level.tier} aria-current={current ? 'true' : undefined}>
              <button
                type="button"
                data-tier-button={level.tier}
                title={`${tierCondition(level)} · 点一下看详情`}
                aria-expanded={openTier === level.tier}
                onClick={() => setOpenTier(openTier === level.tier ? null : level.tier)}
                className={`min-h-0 w-full rounded-lg px-1 py-1 text-center text-[11px] leading-tight tabular-nums ${current ? `${style.tierCurrent} font-bold` : style.tier} ${openTier === level.tier ? 'outline outline-2 outline-offset-1 outline-ink-muted' : ''}`}
              >
                <span className="block">{current ? '▶ ' : ''}{level.tier} {level.name}</span>
                <span className="block">{level.tqqqCapPct > 0 ? `≤${level.tqqqCapPct}%` : '不开'}</span>
                {held && level.tqqqCapPct > 0 && (
                  // 你现在的 TQQQ 正股占这一档上限多少
                  <span className="mt-0.5 block h-1 overflow-hidden rounded-full bg-black/10 dark:bg-white/15" data-tier-held={level.tier}>
                    <span
                      className={`block h-full rounded-full ${held.tqqqPct > level.tqqqCapPct ? 'bg-red-600' : 'bg-ink-primary/60'}`}
                      style={{ width: `${Math.min(100, (held.tqqqPct / level.tqqqCapPct) * 100)}%` }}
                    />
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
      {held && (
        <p className="mt-1 text-[11px] text-ink-secondary tabular-nums" data-held-line>
          你现在：<strong className="text-ink-primary">TQQQ {held.tqqqPct.toFixed(1)}%</strong>
          {held.tqqqOptionPct > 0 && <> · TQQQ 期权 {held.tqqqOptionPct.toFixed(1)}%</>}
          {' '}· QQQM {held.qqqmPct.toFixed(1)}%
          {' '}· 期权{optionBudgetOver
            ? <strong className="text-loss">预算已超，不能买</strong>
            : (tiers.find((level) => level.tier === tier)?.optionsShare ?? 0) > 0
              ? <strong className="text-gain">可以（只买 QQQ 深实值）</strong>
              : <strong className="text-loss">现在不买</strong>}
          <span className="text-ink-muted">（占总资产；横条 = TQQQ 占各档上限）</span>
        </p>
      )}
      {shownTier && gate?.spy && gate.vix && (
        <TierDetail level={shownTier} current={tier ?? null} drawdownPct={gate.spy.drawdownPct} vix={gate.vix.close} trendOk={trend?.met !== false} gap={gap}
          heldPct={held?.tqqqPct ?? null} nav={nav} money={money} />
      )}

      {chips.length > 0 && (
        <ul className="mt-2 grid grid-cols-4 gap-1 text-center text-[11px] tabular-nums">
          {chips.map((chip) => (
            <li key={chip.key} data-chip={chip.key} data-level={chip.level} {...(chip.key === 'beta' ? { 'data-portfolio-beta': beta ? beta.beta.toFixed(2) : '' } : {})} className={`rounded-lg px-1 py-1 ${SEVERITY_STYLE[chip.level].chip}`}>
              <span className={`block ${chip.level === 4 ? 'text-white/80' : 'text-ink-muted'}`}>{chip.label}</span>
              <strong className={`block text-xs md:text-sm ${SEVERITY_STYLE[chip.level].text}`}>{chip.value}</strong>
              <span className={`block text-[10px] font-semibold ${SEVERITY_STYLE[chip.level].text}`}>{chip.mood}</span>
            </li>
          ))}
        </ul>
      )}

      {/* 三个上限，一行 */}
      {open && limits && (
        <p className="mt-2 flex flex-wrap gap-1 text-[11px] tabular-nums" data-tqqq-room={Math.round(limits.room)} data-binding={limits.binding ?? ''}>
          {limits.lines.map((line) => (
            <span
              key={line.kind}
              data-limit={line.kind}
              title={line.text}
              className={`rounded-full px-2 py-0.5 ${line.room === null ? 'bg-surface-base/50 text-ink-muted' : line.room > 0 ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss'}`}
            >
              {line.room === null ? '·' : line.room > 0 ? '✓' : '✗'} {line.label}{line.room !== null && line.room > 0 ? ` ${money(line.room)}` : ''}
            </span>
          ))}
        </p>
      )}

      {pending && (
        <p className="mt-1 text-xs font-semibold text-trim">
          收盘已到第 {gate!.marketTier} 档，{gate!.nextBatchInSessions != null ? `再过 ${gate!.nextBatchInSessions} 个交易日` : '满间隔后'}才放开。
        </p>
      )}
      {gate?.preview?.wouldOpen && (
        <p className="mt-1 text-xs font-semibold text-trim">
          ⏳ 盘中已到{gate.preview.tier !== undefined ? `第 ${gate.preview.tier} 档` : '更高一档'}，等收盘确认，现在不要买。
        </p>
      )}

      {/* 牛 / 熊：只显示会再亏多少 */}
      {gate !== null && gate.state !== 'unknown' && (
        <div className="mt-3 border-t border-neutral/40 pt-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-ink-secondary">如果这一轮是</span>
            <div className="inline-flex rounded-full bg-surface-base/70 p-0.5" role="group" aria-label="按牛市回调或熊市看">
              {(['bull', 'bear'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={regime === value}
                  data-regime-button={value}
                  onClick={() => onRegimeChange?.(value)}
                  className={`min-h-8 rounded-full px-3 text-xs font-semibold ${regime === value
                    ? value === 'bear' ? 'bg-loss text-white' : 'bg-gain text-white'
                    : 'text-ink-secondary'}`}
                >
                  {value === 'bull' ? '牛市回调' : '熊市'}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 tabular-nums">
            <div data-scenario-loss="TQQQ" className="rounded-xl bg-surface-base/50 px-2 py-1.5">
              <span className="block text-[11px] text-ink-muted">TQQQ 再亏</span>
              <strong className="text-base text-loss md:text-lg">{money(scenario.tqqqLoss[0])}</strong>
              <span className="block text-[11px] text-ink-muted">最坏 {money(scenario.tqqqLoss[1])}</span>
            </div>
            <div data-scenario-loss="QQQM" className="rounded-xl bg-surface-base/50 px-2 py-1.5">
              <span className="block text-[11px] text-ink-muted">QQQM 再亏</span>
              <strong className="text-base text-loss md:text-lg">{money(scenario.qqqmLoss[0])}</strong>
              <span className="block text-[11px] text-ink-muted">最坏 {money(scenario.qqqmLoss[1])}</span>
            </div>
          </div>
          <p className={`mt-1.5 text-xs ${bear ? 'font-semibold text-loss' : 'text-ink-secondary'}`}>
            {bear ? '熊市：TQQQ 不开，只加 QQQM。' : '牛长熊短，但分不清时，多买 QQQM、不买 TQQQ。'}
          </p>
        </div>
      )}

    </section>
  );
}

/** 点开某一档：这一档要什么条件、现在离它多远、到了以后能买多少。 */
/** 每档的期权规则，一句话。 */
function optionsText(share: number): string {
  if (share <= 0) return '不买（第 2 档起才买，只买 QQQ 深实值；远虚值、TQQQ、个股期权都不买）';
  if (share < 1) return '最多用期权预算的一半，只买 QQQ 深实值（Delta≈0.8、15 个月以上）；分两批，第二批等 VIX 回落到 30 以下';
  return '可以用全部期权预算，只买 QQQ 深实值（Delta≈0.8、15 个月以上）；远虚值、TQQQ、个股期权都不买';
}

export function TierDetail({ level, current, drawdownPct, vix, trendOk, gap, heldPct = null, nav = 0, money = (v: number) => `$${Math.round(v).toLocaleString('en-US')}` }: {
  level: TqqqTier; current: number | null; drawdownPct: number; vix: number; trendOk: boolean; gap: number;
  heldPct?: number | null; nav?: number; money?: (value: number) => string;
}) {
  const depth = -drawdownPct;
  const style = SEVERITY_STYLE[Math.min(4, Math.max(0, level.tier)) as Severity];
  const spyNeed = level.spyDrawdownMinPct;
  const spyMet = level.tier === 0 ? depth < 5 : depth >= spyNeed;
  const vixMet = level.vixCloseMin === null || vix >= level.vixCloseMin;
  let status: string;
  if (current === level.tier) status = '现在就在这一档';
  else if (current !== null && current > level.tier) status = '已经越过这一档';
  else status = '还没到';
  return (
    <div data-tier-detail={level.tier} className={`mt-1.5 rounded-xl p-2 text-xs leading-relaxed tabular-nums ${style.chip}`}>
      <p className="flex items-baseline justify-between gap-2">
        <strong className={level.tier === 4 ? 'text-white' : 'text-ink-primary'}>第 {level.tier} 档 · {level.name}</strong>
        <span className={`font-semibold ${style.text}`}>{status}</span>
      </p>
      <ul className={`mt-1 space-y-0.5 ${level.tier === 4 ? 'text-white/90' : 'text-ink-secondary'}`}>
        {level.tier === 0 ? (
          <li>{spyMet ? '✓' : '✗'} SPY 跌不到 5%（现在 {drawdownPct.toFixed(1)}%）</li>
        ) : (
          <li>
            {spyMet ? '✓' : '✗'} SPY 跌 ≥ {spyNeed}%：现在 {drawdownPct.toFixed(1)}%
            {!spyMet && <strong>，还差 {(spyNeed - depth).toFixed(1)} 个点</strong>}
          </li>
        )}
        {level.vixCloseMin !== null && (
          <li>
            {vixMet ? '✓' : '✗'} VIX 收盘 ≥ {level.vixCloseMin}：现在 {vix.toFixed(2)}
            {!vixMet && <strong>，还差 {(level.vixCloseMin - vix).toFixed(2)}</strong>}
          </li>
        )}
        {!trendOk && level.tier >= 2 && <li>⚠ 200 日线在走下坡：条件到了也会降一档</li>}
        {heldPct !== null && (
          <li data-tier-held-detail>
            你现在 TQQQ {heldPct.toFixed(1)}%：
            {level.tqqqCapPct === 0
              ? (heldPct > 0 ? '这一档不能再加，现有的可以拿着' : '这一档不开 TQQQ')
              : heldPct >= level.tqqqCapPct
                ? <strong>已经超过这一档的 {level.tqqqCapPct}%，到了也不能再加</strong>
                : <>到这一档最多再加 <strong>{(level.tqqqCapPct - heldPct).toFixed(1)}%</strong>{nav > 0 && `（约 ${money(((level.tqqqCapPct - heldPct) / 100) * nav)}）`}</>}
          </li>
        )}
        <li data-tier-options={level.optionsShare ?? 0}>
          期权：{optionsText(level.optionsShare ?? 0)}
        </li>
        <li>
          到了以后：{level.tqqqCapPct > 0 ? `TQQQ 最多到总资产 ${level.tqqqCapPct}%` : '不开 TQQQ'}，QQQM {level.qqqm}
          {level.tqqqCapPct > 0 && `；比上一档至少再隔 ${gap} 个交易日，总仓位和 Beta 上限优先`}
        </li>
      </ul>
    </div>
  );
}
