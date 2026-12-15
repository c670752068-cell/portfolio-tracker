import { useMemo, useState } from 'react';
import { formatDisplayMoney } from '../displayCurrency';
import { buyTrials, OUTLOOK_RULES, portfolioOutlook, type BuyZone, type OutlookCase } from '../futureOutlook';
import type { DisplayCurrency, ExchangeRates, PortfolioMetrics, QuantChannelAlert } from '../types';

interface Props {
  metrics: PortfolioMetrics;
  alerts: Record<string, QuantChannelAlert> | null;
  displayCurrency: DisplayCurrency;
  rates: ExchangeRates;
  /** 债券报警时，通道下方也先别买 */
  blocked?: boolean;
}

const ZONE: Record<BuyZone, { label: string; pill: string; row: string }> = {
  top: { label: '通道上方 · 别买', pill: 'bg-loss text-white', row: 'border-l-loss' },
  middle: { label: '通道中间', pill: 'bg-neutral/60 text-ink-primary', row: 'border-l-neutral' },
  bottom: { label: '通道下方 · 按阶梯买', pill: 'bg-gain text-white', row: 'border-l-gain' },
};

const signedPct = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1)}%`;
const usd = (value: number) => `${value < 0 ? '-' : ''}$${Math.round(Math.abs(value)).toLocaleString('en-US')}`;

function CaseTile({ label, hint, item, tone, money }: { label: string; hint: string; item: OutlookCase; tone: 'gain' | 'loss'; money: (value: number) => string }) {
  return (
    <div className={`rounded-xl border border-neutral/40 border-l-4 ${tone === 'gain' ? 'border-l-gain' : 'border-l-loss'} p-3`}>
      <div className="text-xs text-ink-secondary">{label}</div>
      <div className="mt-0.5 text-xl font-black tabular-nums text-ink-primary md:text-2xl">{money(item.total)}</div>
      <div className={`text-sm font-bold tabular-nums ${item.pnl > 0 ? 'text-gain' : item.pnl < 0 ? 'text-loss' : 'text-ink-secondary'}`}>
        {item.pnl > 0 ? '+' : ''}{money(item.pnl)}（{signedPct(item.pct)}）
      </div>
      <div className="mt-1 text-[11px] text-ink-muted">{hint}</div>
    </div>
  );
}

// 未来预期（用户 2026-12-14）：涨回 +1 线 / 跌回下沿时总资产是多少；现在买入，之后会赚 / 亏多少
export function FutureOutlookCard({ metrics, alerts, displayCurrency, rates, blocked = false }: Props) {
  const [mode, setMode] = useState<'holding' | 'fixed'>('holding');
  const outlook = useMemo(() => portfolioOutlook({ holdings: metrics.holdingsMetrics, alerts, totalAssets: metrics.totalValue }), [metrics, alerts]);
  const trials = useMemo(() => buyTrials({ holdings: metrics.holdingsMetrics, alerts, amountMode: mode, blocked }), [metrics, alerts, mode, blocked]);
  if (!outlook && !trials.length) return null;
  const money = (value: number) => formatDisplayMoney(value, displayCurrency, rates);
  const signedMoney = (value: number) => `${value > 0 ? '+' : ''}${money(value)}`;

  return (
    <section aria-label="未来预期" className="rounded-2xl border border-neutral/50 bg-surface-raised p-3 md:p-5" data-future-outlook>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold text-ink-primary">🔮 未来预期</h2>
        {outlook && <span className="text-xs text-ink-muted tabular-nums">现在总资产 {money(outlook.totalAssets)}</span>}
      </div>

      {outlook && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2" data-outlook-cases>
          <CaseTile label="涨回 +1 线时，总资产" hint="没到 +1 线的持仓都涨回各自通道的 +1 线" item={outlook.up} tone="gain" money={money} />
          <CaseTile label="跌回通道下沿时，总资产" hint="还在下沿上面的持仓都跌回各自通道的下沿" item={outlook.down} tone="loss" money={money} />
        </div>
      )}

      {trials.length > 0 && (
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-ink-primary">现在买入会怎样</h3>
            <div className="flex overflow-hidden rounded-lg border border-neutral/50 text-xs" role="group" aria-label="按多少钱算">
              {([['holding', '按当前持仓'], ['fixed', `都按 $${OUTLOOK_RULES.defaultAmount / 1000}k`]] as const).map(([key, label]) => (
                <button key={key} type="button" onClick={() => setMode(key)} aria-pressed={mode === key}
                  className={`px-2.5 py-1 font-semibold ${mode === key ? 'bg-ink-primary text-surface-raised' : 'text-ink-secondary'}`}>{label}</button>
              ))}
            </div>
          </div>
          <ul className="mt-2 space-y-1.5">
            {trials.map((trial) => {
              const zone = trial.zone === 'bottom' && blocked ? { ...ZONE.bottom, label: '通道下方 · 债券报警先别买', pill: 'bg-trim text-white' } : ZONE[trial.zone];
              return (
                <li key={trial.symbol} className={`rounded-lg border border-neutral/30 border-l-4 ${zone.row} px-3 py-2`} data-buy-trial={trial.symbol} data-zone={trial.zone}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold tabular-nums text-ink-primary">{trial.symbol}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${zone.pill}`}>{zone.label}</span>
                    <span className="text-xs tabular-nums text-ink-muted">Z {trial.z.toFixed(2)} · 现价 {trial.spot.toFixed(2)} · +1 线 {trial.plusOne.toFixed(2)} · 下沿 {trial.lower.toFixed(2)}</span>
                  </div>
                  <p className="mt-1 text-sm font-semibold text-ink-primary">{trial.title}</p>
                  <p className="text-xs tabular-nums text-ink-secondary">
                    {trial.fromHolding ? '按当前持仓算' : '没持有，按 10 万算'} · 涨回 +1 <span className="font-bold text-gain">{trial.upPnl > 0 ? `+${usd(trial.upPnl)}` : '已在上面'}</span> · 跌回下沿 <span className="font-bold text-loss">{trial.downPnl < 0 ? usd(trial.downPnl) : '已在下面'}</span>
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {outlook && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-semibold text-ink-secondary">每只怎么算的</summary>
          <div className="mt-1 overflow-x-auto">
            <table className="w-full min-w-[30rem] text-xs tabular-nums">
              <thead><tr className="text-left text-ink-muted"><th className="py-1 pr-2 font-normal">代码</th><th className="pr-2 font-normal">Z</th><th className="pr-2 font-normal">持仓市值</th><th className="pr-2 font-normal">涨回 +1</th><th className="font-normal">跌回下沿</th></tr></thead>
              <tbody>
                {outlook.families.map((row) => (
                  <tr key={row.symbol} className="border-t border-neutral/20">
                    <td className="py-1 pr-2 font-semibold">{row.symbol}</td>
                    <td className="pr-2">{row.z.toFixed(2)}</td>
                    <td className="pr-2">{money(row.value)}</td>
                    <td className="pr-2 text-gain">{row.upPnl ? signedMoney(row.upPnl) : '—'}</td>
                    <td className="text-loss">{row.downPnl ? signedMoney(row.downPnl) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {outlook.missing.length > 0 && <p className="mt-1 text-[11px] text-ink-muted">没有通道数据、按不变算：{outlook.missing.join('、')}</p>}
            {outlook.excluded.length > 0 && <p className="mt-1 text-[11px] text-ink-muted">期权缺 Delta、没算进去：{outlook.excluded.join('、')}</p>}
          </div>
        </details>
      )}
      <p className="mt-2 text-[11px] text-ink-muted">
        通道 = 200 日均线 ± 1.5σ；+1 线 = 均线 + 1σ。均线和 σ 按今天不动算，杠杆 ETF 按倍数放大，期权按 Delta 估。只是「如果回到那里」的算术，不是预测，也不是投资建议。
      </p>
    </section>
  );
}
