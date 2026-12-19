import { useMemo, useRef, useState, type ReactNode } from 'react';
import { formatDisplayMoney } from '../displayCurrency';
import { PrincipalPanel } from './PrincipalPanel';
import { useStickyTop } from '../useStickyTop';
import { WatchlistTrials } from './WatchlistTrials';
import { buyTrials, costVerdict, type LineMode, OUTLOOK_RULES, portfolioOutlook, zLabel, type OptionTiming, type BuyZone, type CostVerdict, type OutlookCase } from '../futureOutlook';
import type { DisplayCurrency, ExchangeRates, PortfolioMetrics, QuantChannelAlert } from '../types';

interface Props {
  metrics: PortfolioMetrics;
  alerts: Record<string, QuantChannelAlert> | null;
  displayCurrency: DisplayCurrency;
  rates: ExchangeRates;
  /** 债券报警时，通道下方也先别买 */
  blocked?: boolean;
  /** 放进分页里的期权试算、资产与等效敞口（用户 2026-12-17：右上角直接切换，少滑） */
  optionTrial?: ReactNode;
  allocation?: ReactNode;
  /** 每只的 200 日均线年化斜率（%）：「按斜率推算」时用 */
  slopes?: Record<string, number | null | undefined>;
}

const MODE_STORE = 'future-outlook-line-mode';
const readMode = (): LineMode => {
  try { return localStorage.getItem(MODE_STORE) === 'slope' ? 'slope' : 'fixed'; } catch { return 'fixed'; }
};

type TabKey = 'overview' | 'stocks' | 'options' | 'buy' | 'watch' | 'trial' | 'allocation';
const TAB_STORE = 'future-outlook-tab';
const readTab = (): TabKey => {
  try {
    const value = localStorage.getItem(TAB_STORE);
    return (['overview', 'stocks', 'options', 'buy', 'watch', 'trial', 'allocation'] as string[]).includes(value ?? '') ? value as TabKey : 'overview';
  } catch { return 'overview'; }
};

const ZONE: Record<BuyZone, { label: string; pill: string; row: string }> = {
  top: { label: '通道上方 · 别买', pill: 'bg-loss text-white', row: 'border-l-loss' },
  middle: { label: '通道中间', pill: 'bg-neutral/60 text-ink-primary', row: 'border-l-neutral' },
  bottom: { label: '通道下方 · 按阶梯买', pill: 'bg-gain text-white', row: 'border-l-gain' },
};

const signedPct = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1)}%`;
const usd = (value: number) => `${value < 0 ? '-' : ''}$${Math.round(Math.abs(value)).toLocaleString('en-US')}`;

function CaseTile({ label, hint, item, tone, money, split }: { label: string; hint: string; item: OutlookCase; tone: 'gain' | 'loss'; money: (value: number) => string; split?: string }) {
  return (
    <div className={`rounded-xl border border-neutral/40 border-l-4 ${tone === 'gain' ? 'border-l-gain' : 'border-l-loss'} p-3`}>
      <div className="text-xs text-ink-secondary">{label}</div>
      <div className="mt-0.5 text-xl font-black tabular-nums text-ink-primary md:text-2xl">{money(item.total)}</div>
      <div className={`text-sm font-bold tabular-nums ${item.pnl > 0 ? 'text-gain' : item.pnl < 0 ? 'text-loss' : 'text-ink-secondary'}`}>
        {item.pnl > 0 ? '+' : ''}{money(item.pnl)}（{signedPct(item.pct)}）
      </div>
      {split && <div className="mt-0.5 text-xs tabular-nums text-ink-secondary">{split}</div>}
      <div className="mt-1 text-[11px] text-ink-muted">{hint}</div>
    </div>
  );
}

/** 统一的小节：标题 + 一句说明 + 右侧控件 */
function Section({ title, hint, right, children, ...rest }: { title: string; hint?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode } & Record<`data-${string}`, string | boolean>) {
  return (
    <section className="rounded-xl border border-neutral/40 bg-surface-raised p-3 md:p-4" {...rest}>
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-neutral/25 pb-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-ink-primary">{title}</h3>
          {hint && <p className="mt-0.5 text-[11px] leading-relaxed text-ink-muted">{hint}</p>}
        </div>
        {right}
      </header>
      {children}
    </section>
  );
}

const TH = 'py-2 pr-3 text-[11px] font-medium text-ink-muted whitespace-nowrap';
const TD = 'py-2.5 pr-3 align-top';

const VERDICT: Record<CostVerdict, { text: string; cls: string }> = {
  gain: { text: '赚', cls: 'bg-gain text-white' },
  even: { text: '只回本', cls: 'bg-trim text-white' },
  loss: { text: '还亏', cls: 'bg-loss text-white' },
};

/** 成本 → 现在：现在是浮盈还是浮亏 */
function NowVsCost({ value, cost, money, units }: { value: number; cost: number | null; money: (value: number) => string; units?: number }) {
  if (cost === null) return <div><div>现在 {money(value)}</div><div className="text-[10px] text-ink-muted">成本读不到</div></div>;
  const diff = value - cost;
  return (
    <div>
      <div className="whitespace-nowrap text-ink-muted">成本 {money(cost)}{units ? <span className="text-[10px]"> · {(cost / units).toFixed(2)}/股</span> : null}</div>
      <div className="whitespace-nowrap font-semibold text-ink-primary">现在 {money(value)}{units ? <span className="text-[10px] font-normal text-ink-muted"> · {(value / units).toFixed(2)}/股</span> : null}</div>
      <div className={`whitespace-nowrap text-[11px] font-semibold ${diff >= 0 ? 'text-gain' : 'text-loss'}`}>{diff >= 0 ? '浮盈 +' : '浮亏 '}{money(Math.abs(diff))}（{signedPct(diff / cost * 100)}）</div>
    </div>
  );
}

/** 到了那个位置：值多少，跟成本比赚 / 只回本 / 还亏 */
function AfterVsCost({ after, cost, money, units }: { after: number; cost: number | null; money: (value: number) => string; units?: number }) {
  const each = units ? <div className="whitespace-nowrap text-[10px] text-ink-muted">{(after / units).toFixed(2)}/股</div> : null;
  if (cost === null) return <div><div className="whitespace-nowrap font-semibold">{money(after)}</div>{each}</div>;
  const verdict = VERDICT[costVerdict(after, cost)];
  const diff = after - cost;
  return (
    <div>
      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <span className="font-semibold text-ink-primary">{money(after)}</span>
        <span className={`rounded px-1 py-px text-[10px] font-black leading-none ${verdict.cls}`}>{verdict.text}</span>
      </div>
      {each}
      <div className={`whitespace-nowrap text-[11px] font-semibold ${diff >= 0 ? 'text-gain' : 'text-loss'}`}>{diff >= 0 ? '+' : ''}{money(diff)}（{signedPct(diff / cost * 100)}）</div>
    </div>
  );
}

// 未来预期（用户 2026-12-14）：涨回所选的线（0 / +0.5 / +0.8 / +1 / +1.3）/ 跌回下沿时总资产是多少；现在买入，之后会赚 / 亏多少
export function FutureOutlookCard({ metrics, alerts, displayCurrency, rates, blocked = false, optionTrial, allocation, slopes }: Props) {
  const [lineMode, setLineModeState] = useState<LineMode>(readMode);
  const setLineMode = (next: LineMode) => { setLineModeState(next); try { localStorage.setItem(MODE_STORE, next); } catch { /* 隐私模式 */ } };
  const [tab, setTabState] = useState<TabKey>(readTab);
  const cardRef = useRef<HTMLElement>(null);
  // 分页栏贴在网站顶栏下面
  const stickyTop = useStickyTop();
  const setTab = (next: TabKey) => {
    setTabState(next);
    try { localStorage.setItem(TAB_STORE, next); } catch { /* 隐私模式 */ }
    // 已经往下滑过了卡片顶部：切换后回到卡片开头，不用自己往回滑
    const card = cardRef.current;
    if (card && card.getBoundingClientRect().top < stickyTop) {
      window.scrollTo({ top: window.scrollY + card.getBoundingClientRect().top - stickyTop - 8, behavior: 'smooth' });
    }
  };
  const [mode, setMode] = useState<'holding' | 'fixed'>('holding');
  const [targetZ, setTargetZ] = useState<number>(OUTLOOK_RULES.upZ);
  const [timing, setTiming] = useState<OptionTiming>('normal');
  const outlook = useMemo(() => portfolioOutlook({ holdings: metrics.holdingsMetrics, alerts, totalAssets: metrics.totalValue, targetZ, timing, slopes, lineMode }), [metrics, alerts, targetZ, timing, slopes, lineMode]);
  const trials = useMemo(() => buyTrials({ holdings: metrics.holdingsMetrics, alerts, amountMode: mode, blocked, targetZ, slopes, lineMode }), [metrics, alerts, mode, blocked, targetZ, slopes, lineMode]);
  const line = zLabel(targetZ);
  const tabs: { key: TabKey; label: string; show: boolean }[] = [
    { key: 'overview', label: '总览', show: Boolean(outlook) },
    { key: 'stocks', label: '正股', show: Boolean(outlook) },
    { key: 'options', label: '期权', show: Boolean(outlook?.options.rows.length) },
    { key: 'buy', label: '买入 / 持仓', show: trials.length > 0 },
    { key: 'watch', label: '常驻嘉宾', show: true },
    { key: 'trial', label: '期权试算', show: Boolean(optionTrial) },
    { key: 'allocation', label: '资产等效', show: Boolean(allocation) },
  ];
  const visible = tabs.filter((item) => item.show);
  const active: TabKey = visible.some((item) => item.key === tab) ? tab : visible[0].key;
  const usesLine = active !== 'trial' && active !== 'allocation';
  const money = (value: number) => formatDisplayMoney(value, displayCurrency, rates);
  const signedMoney = (value: number) => `${value > 0 ? '+' : ''}${money(value)}`;

  return (
    <section ref={cardRef} aria-label="未来预期" className="rounded-2xl border border-neutral/50 bg-surface-raised p-3 md:p-5" data-future-outlook>
      <div className="sticky z-30 -mx-3 -mt-3 flex flex-col gap-2 rounded-t-2xl border-b border-neutral/25 bg-surface-raised/95 px-3 pb-2 pt-3 backdrop-blur md:-mx-5 md:-mt-5 md:px-5 md:pt-5 lg:flex-row lg:items-center lg:justify-between"
        style={{ top: stickyTop }} data-outlook-header>
        <div className="flex items-baseline justify-between gap-3 lg:justify-start">
          <h2 className="whitespace-nowrap text-base font-bold text-ink-primary">🔮 未来预期</h2>
          {outlook && <span className="whitespace-nowrap text-xs text-ink-muted tabular-nums">现在总资产 {money(outlook.totalAssets)}</span>}
        </div>
        <nav className="-mx-3 overflow-x-auto px-3 [scrollbar-width:none] lg:mx-0 lg:px-0" aria-label="未来预期分页">
          <div className="flex w-max gap-1 rounded-xl bg-neutral/15 p-1" role="tablist" data-outlook-tabs>
            {visible.map((item) => (
              <button key={item.key} type="button" role="tab" aria-selected={active === item.key} onClick={() => setTab(item.key)} data-outlook-tab={item.key}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${active === item.key ? 'bg-surface-raised text-ink-primary shadow-sm' : 'text-ink-secondary hover:text-ink-primary'}`}>
                {item.label}
              </button>
            ))}
          </div>
        </nav>
      </div>
      {outlook && active === 'overview' && (
        <PrincipalPanel metrics={metrics} rates={rates} money={money}
          scenarios={[{ label: '现在', total: outlook.totalAssets }, { label: `涨回 ${line} 线`, total: outlook.up.total }, { label: '跌回下沿', total: outlook.down.total }]} />
      )}
      {usesLine && <div className="mt-3 rounded-xl bg-neutral/10 p-2.5" data-line-toolbar>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-xs font-semibold text-ink-secondary">涨回到哪条线</span>
          <div className="flex overflow-hidden rounded-lg border border-neutral/50 bg-surface-raised text-xs" role="group" aria-label="涨回到哪条线" data-target-z={targetZ}>
            {OUTLOOK_RULES.zLevels.map((z) => (
              <button key={z} type="button" onClick={() => setTargetZ(z)} aria-pressed={targetZ === z} data-z-button={z}
                className={`px-3 py-1 font-bold tabular-nums ${targetZ === z ? 'bg-ink-primary text-surface-raised' : 'text-ink-secondary hover:bg-neutral/20'}`}>{z === 0 ? '0 均线' : zLabel(z)}</button>
            ))}
          </div>
          <span className="text-xs font-semibold text-ink-secondary lg:ml-3">线的位置</span>
          <div className="flex overflow-hidden rounded-lg border border-neutral/50 bg-surface-raised text-xs" role="group" aria-label="线的位置" data-line-mode={lineMode}>
            {([['fixed', '今天不动'], ['slope', '按斜率推算']] as const).map(([key, label]) => (
              <button key={key} type="button" onClick={() => setLineMode(key)} aria-pressed={lineMode === key} data-line-mode-button={key}
                className={`px-3 py-1 font-bold ${lineMode === key ? 'bg-ink-primary text-surface-raised' : 'text-ink-secondary hover:bg-neutral/20'}`}>{label}</button>
            ))}
          </div>
        </div>
        <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">
          0 = 200 日均线，每天都在变 · {lineMode === 'slope'
            ? <b className="text-ink-secondary">按斜率推算：均线按它现在的斜率挪到「大约涨到那条线的时候」（+1 线约半年后，近的线早到）；跌回下沿按半年后。假设斜率不变，只是推算</b>
            : '今天不动：各条线都按今天的位置算'} · 「常驻嘉宾」也跟着这里切换
        </p>
      </div>}

      {outlook && active === 'overview' && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2" data-outlook-cases>
          <CaseTile label={`涨回 ${line} 线时，总资产`} hint={`没到 ${line} 线的持仓都涨回各自通道的 ${line} 线`} item={outlook.up} tone="gain" money={money}
            split={outlook.options.rows.length ? `正股 ${signedMoney(outlook.stocks.up)} · 期权（到那条线时）${signedMoney(outlook.options.up - outlook.options.value)}` : undefined} />
          <CaseTile label="跌回通道下沿时，总资产" hint="还在下沿上面的持仓都跌回各自通道的下沿" item={outlook.down} tone="loss" money={money}
            split={outlook.options.rows.length ? `正股 ${signedMoney(outlook.stocks.down)} · 期权（半年后）${signedMoney(outlook.options.down - outlook.options.value)}` : undefined} />
        </div>
      )}

      {outlook && (
        <div className="mt-3 space-y-3">
          {active === 'stocks' && <Section data-outlook-stocks title="正股 / ETF · 跟成本比" hint={`涨回去不一定赚：买贵了、买多了，涨回 ${line} 可能只是回本，甚至还亏`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[34rem] text-xs tabular-nums">
                <thead><tr className="border-b border-neutral/25 text-left"><th className={TH}>代码</th><th className={TH}>成本 → 现在</th><th className={`${TH} text-ink-primary`}>涨回 {line} 线</th><th className={TH}>跌回下沿</th></tr></thead>
                <tbody>
                  {outlook.families.map((row) => (
                    <tr key={row.symbol} className="border-t border-neutral/15" data-stock-row={row.symbol}>
                      <td className={TD}>
                        <div className="whitespace-nowrap font-bold text-ink-primary">{row.symbol} <span className="ml-1 rounded bg-neutral/20 px-1 text-[10px] font-semibold text-ink-secondary">Z {row.z.toFixed(2)}</span></div>
                        <div className="text-[10px] tabular-nums text-ink-muted" data-line-prices>
                          <div className="mt-0.5 whitespace-nowrap">现价 {row.spot.toFixed(2)} → <b className="text-ink-secondary">{line} 线 {row.plusOne.toFixed(2)}</b></div>
                          <div className="whitespace-nowrap">下沿 {row.lower.toFixed(2)}{row.costPrice !== null && ` · 成本价 ${row.costPrice.toFixed(2)}`}</div>
                        </div>
                        {row.boughtHigh && <span className="mt-0.5 inline-block rounded bg-loss px-1.5 text-[10px] font-black text-white" data-bought-high>买贵了：成本价比 {line} 线还高</span>}
                      </td>
                      <td className={TD}><NowVsCost value={row.value} cost={row.cost} money={money} /></td>
                      <td className={`${TD} bg-neutral/5`}><AfterVsCost after={row.value + row.upPnl} cost={row.cost} money={money} /></td>
                      <td className={TD}><AfterVsCost after={row.value + row.downPnl} cost={row.cost} money={money} /></td>
                    </tr>
                  ))}
                  {(() => {
                    const value = outlook.families.reduce((sum, row) => sum + row.value, 0);
                    const cost = outlook.families.every((row) => row.cost !== null) ? outlook.families.reduce((sum, row) => sum + row.cost!, 0) : null;
                    return (
                      <tr className="border-t-2 border-neutral/40 bg-neutral/10">
                        <td className={`${TD} pl-2 font-bold`}>合计</td>
                        <td className={TD}><NowVsCost value={value} cost={cost} money={money} /></td>
                        <td className={TD}><AfterVsCost after={value + outlook.stocks.up} cost={cost} money={money} /></td>
                        <td className={TD}><AfterVsCost after={value + outlook.stocks.down} cost={cost} money={money} /></td>
                      </tr>
                    );
                  })()}
                </tbody>
              </table>
              {outlook.missing.length > 0 && <p className="mt-2 text-[11px] text-ink-muted">没有通道数据、按不变算：{outlook.missing.join('、')}</p>}
            </div>
          </Section>}
          {active === 'options' && outlook.options.rows.length > 0 && (
            <Section data-outlook-options title="期权 · 跟成本比" hint="标的到了那条线时，期权还值多少（已经扣掉这段时间的损耗），再跟当初买的钱比。不动 / 跌回下沿按半年">
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-neutral/10 p-2">
                <span className="text-xs font-semibold text-ink-secondary">回得多快</span>
                <div className="flex overflow-hidden rounded-lg border border-neutral/50 bg-surface-raised text-xs" role="group" aria-label="期权回得多快" data-option-timing={timing}>
                  {([['normal', '正常：按距离'], ['slow', '极端：半年起步']] as const).map(([key, label]) => (
                    <button key={key} type="button" onClick={() => setTiming(key)} aria-pressed={timing === key} data-timing-button={key}
                      className={`px-2.5 py-1 font-semibold ${timing === key ? (key === 'slow' ? 'bg-loss text-white' : 'bg-ink-primary text-surface-raised') : 'text-ink-secondary'}`}>{label}</button>
                  ))}
                </div>
                <span className="text-[11px] text-ink-muted">{timing === 'slow' ? '极端：回得慢，0 / +0.5 / +0.8 / +1 都要至少半年才到，损耗更多' : '正常：到 +1 算半年，近的线早到（3–4 个月）'}</span>
              </div>
              {outlook.options.rows.some((row) => row.upBelowCost) && (
                <div className="mt-2 rounded-lg border border-loss/40 bg-loss/10 p-2 text-xs leading-relaxed text-ink-primary" data-option-cost-warning>
                  <strong className="text-loss">⚠️ 要买期权，先回来看这里：</strong>
                  就算正股涨回 {line} 线，标「还亏」的期权扣掉时间损耗后还是回不到买入价。正股回到原位就回本，期权不会——这就是期权比正股多出来的风险。
                </div>
              )}
              <div className="mt-1 overflow-x-auto">
                <table className="w-full min-w-[46rem] text-xs tabular-nums">
                  <thead><tr className="border-b border-neutral/25 text-left"><th className={TH}>合约</th><th className={TH}>成本 → 现在</th><th className={TH}>半年后不动</th><th className={`${TH} text-ink-primary`}>涨回 {line} 线</th><th className={TH}>跌回下沿</th></tr></thead>
                  <tbody>
                    {outlook.options.rows.map((row) => (
                      <tr key={row.id} className="border-t border-neutral/15" data-option-row={row.symbol} data-option-cost={row.cost === null ? 'unknown' : row.upBelowCost ? 'below' : 'ok'}>
                        <td className={`${TD} min-w-[13rem] max-w-[16rem]`}>
                          <div className="font-bold text-ink-primary">{row.label}{row.daysLeftAfter === 0 && <span className="ml-1 font-normal text-loss">半年内到期</span>}</div>
                          <div className="text-[10px] text-ink-muted">{row.underlying} 现在 {row.underlyingNow.toFixed(2)} → {line} 线 {row.underlyingAtPlusOne.toFixed(2)}（约 {row.upMonth}）· 行权价 {row.strike}</div>
                          <div className="text-[10px] tabular-nums text-ink-muted" data-option-cost-price>{row.costPerShare !== null ? <>成本价 <b className="text-ink-secondary">{row.costPerShare.toFixed(2)}</b>/股 → </> : null}现价 {(row.value / row.units).toFixed(2)}/股</div>
                          {row.cost !== null && (
                            <div className={`text-[10px] font-semibold ${row.upBelowCost ? 'text-loss' : 'text-ink-secondary'}`} data-break-even-z={row.breakEvenZ ?? 'none'}>
                              {row.breakEvenZ === null
                                ? '涨到 +3 线也回不了本'
                                : `涨到 ${row.breakEvenZ >= 0 ? '+' : '−'}${Math.abs(row.breakEvenZ).toFixed(2)} 线（${row.underlying} ${row.breakEven!.toFixed(2)}，约 ${row.breakEvenMonth}）就回本`}
                            </div>
                          )}
                        </td>
                        <td className={TD}><NowVsCost value={row.value} cost={row.cost} money={money} units={row.units} /></td>
                        <td className={TD}><AfterVsCost after={row.flat} cost={row.cost} money={money} units={row.units} /></td>
                        <td className={`${TD} bg-neutral/5`}><AfterVsCost after={row.up} cost={row.cost} money={money} units={row.units} /></td>
                        <td className={TD}><AfterVsCost after={row.down} cost={row.cost} money={money} units={row.units} /></td>
                      </tr>
                    ))}
                    <tr className="border-t-2 border-neutral/40 bg-neutral/10">
                      <td className={`${TD} pl-2 font-bold`}>合计</td>
                      <td className={TD}><NowVsCost value={outlook.options.value} cost={outlook.options.cost} money={money} /></td>
                      <td className={TD}><AfterVsCost after={outlook.options.flat} cost={outlook.options.cost} money={money} /></td>
                      <td className={TD}><AfterVsCost after={outlook.options.up} cost={outlook.options.cost} money={money} /></td>
                      <td className={TD}><AfterVsCost after={outlook.options.down} cost={outlook.options.cost} money={money} /></td>
                    </tr>
                  </tbody>
                </table>
                <h4 className="mt-5 text-xs font-bold text-ink-primary">五条线一起看：涨到哪条线能回本、先走</h4>
                <table className="mt-1 w-full min-w-[34rem] text-xs tabular-nums" data-option-ladder>
                  <thead><tr className="border-b border-neutral/25 text-left"><th className={TH}>合约</th>{OUTLOOK_RULES.zLevels.map((z) => <th key={z} className={`${TH} pl-2 ${z === targetZ ? 'rounded-t-md bg-ink-primary/10 font-bold text-ink-primary' : ''}`}>{z === 0 ? '0 线（均线）' : `${zLabel(z)} 线`}</th>)}</tr></thead>
                  <tbody>
                    {outlook.options.rows.map((row) => (
                      <tr key={row.id} className="border-t border-neutral/15" data-ladder-row={row.symbol}>
                        <td className={`${TD} whitespace-nowrap font-bold text-ink-primary`}>{row.label}{row.costPerShare !== null && <div className="text-[10px] font-normal tabular-nums text-ink-muted">成本价 {row.costPerShare.toFixed(2)}/股</div>}</td>
                        {row.ladder.map((step) => (
                          <td key={step.z} className={`${TD} pl-2 ${step.z === targetZ ? 'bg-ink-primary/5' : ''}`}>
                            <div className="whitespace-nowrap text-[10px] text-ink-muted">约 {step.month} · {step.underlying.toFixed(2)}</div>
                            <AfterVsCost after={step.value} cost={row.cost} money={money} units={row.units} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {outlook.options.skipped.length > 0 && <p className="mt-2 text-[11px] text-ink-muted">缺行权价 / 到期日 / 通道、没算进去：{outlook.options.skipped.join('、')}</p>}
              </div>
            </Section>
          )}
        </div>
      )}

      {active === 'buy' && trials.length > 0 && (
        <div className="mt-3">
          <Section title="现在买入会怎样 · 你的持仓" hint={`按通道位置：上方别买、中间等、下方按阶梯买。涨回 ${line} 线赚多少、跌回下沿亏多少`} right={
            <div className="flex overflow-hidden rounded-lg border border-neutral/50 text-xs" role="group" aria-label="按多少钱算">
              {([['holding', '按当前持仓'], ['fixed', `都按 $${OUTLOOK_RULES.defaultAmount / 1000}k`]] as const).map(([key, label]) => (
                <button key={key} type="button" onClick={() => setMode(key)} aria-pressed={mode === key}
                  className={`px-2.5 py-1 font-semibold ${mode === key ? 'bg-ink-primary text-surface-raised' : 'text-ink-secondary hover:bg-neutral/20'}`}>{label}</button>
              ))}
            </div>
          }>
          <ul className="mt-3 space-y-2">
            {trials.map((trial) => {
              const zone = trial.zone === 'bottom' && blocked ? { ...ZONE.bottom, label: '通道下方 · 债券报警先别买', pill: 'bg-trim text-white' } : ZONE[trial.zone];
              return (
                <li key={trial.symbol} className={`rounded-lg border border-neutral/30 border-l-4 ${zone.row} px-3 py-2`} data-buy-trial={trial.symbol} data-zone={trial.zone}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold tabular-nums text-ink-primary">{trial.symbol}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${zone.pill}`}>{zone.label}</span>
                    <span className="text-xs tabular-nums text-ink-muted">Z {trial.z.toFixed(2)} · 现价 {trial.spot.toFixed(2)} · {line} 线 {trial.plusOne.toFixed(2)} · 下沿 {trial.lower.toFixed(2)}{trial.costPrice !== null && <> · <b className="text-ink-secondary" data-trial-cost-price>成本价 {trial.costPrice.toFixed(2)}</b></>}</span>
                  </div>
                  <p className="mt-1 text-sm font-semibold text-ink-primary">{trial.title}</p>
                  <p className="text-xs tabular-nums text-ink-secondary">
                    {trial.fromHolding ? '按当前持仓算' : '没持有，按 10 万算'} · 涨回 {line} <span className="font-bold text-gain">{trial.upPnl > 0 ? `+${usd(trial.upPnl)}` : '已在上面'}</span> · 跌回下沿 <span className="font-bold text-loss">{trial.downPnl < 0 ? usd(trial.downPnl) : '已在下面'}</span>
                  </p>
                </li>
              );
            })}
          </ul>
          </Section>
        </div>
      )}

      {/* 常驻嘉宾一直挂着（藏起来也在后台取数），切过去马上有数字 */}
      <div className={active === 'watch' ? '' : 'hidden'}><WatchlistTrials upZ={targetZ} blocked={blocked} lineMode={lineMode} /></div>
      {active === 'trial' && <div className="mt-3">{optionTrial}</div>}
      {active === 'allocation' && <div className="mt-3 rounded-xl border border-neutral/40 p-3 md:p-4" data-outlook-allocation><h3 className="mb-2 text-sm font-bold text-ink-primary">资产与等效敞口</h3>{allocation}</div>}

      {usesLine && active !== 'watch' && <p className="mt-2 text-[11px] text-ink-muted">
        通道 = 200 日均线 ± 1.5σ；+0.8 线 = 均线 + 0.8σ，以此类推。均线和 σ 按今天不动算，杠杆 ETF 按倍数放大。期权到那条线时重新定价（Black-Scholes，波动率从现在的期权价格反推、之后不变）；时间按距离算：从现在涨到 +1 线算半年。只是「如果回到那里」的算术，不是预测，也不是投资建议。
      </p>}
    </section>
  );
}
