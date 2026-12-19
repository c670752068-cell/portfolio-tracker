// 常驻嘉宾（用户 2026-12-17）：TQQQ、QQQ、七姊妹一直显示——实时斜率；现在买进去，涨到上面那条线赚多少、
// 跌到下面那条线（下沿 / −2 / −2.5 / −3）亏多少、盈亏比。金额默认 $5k / $10k，也能自己填。每分钟刷新一次（页面在前台时）。
import { useEffect, useState } from 'react';
import { geometryFromBar, lineTrial, WATCHLIST, zLabel, type ChannelGeometry, type LineMode } from '../futureOutlook';
import { fetchMaSlopeDashboard } from '../maSlopeQuery';
import { pollWhileVisible } from '../pollWhileVisible';
import { getServerMaSlopeUrl } from '../runtimeConfig';
import type { QuantMaSlopeTechnicalSummary } from '../types';

interface Quote { geometry: ChannelGeometry; slope: number | null; trend: string; live: boolean }

const PRESETS = [5_000, 10_000];
const usd = (value: number) => `${value < 0 ? '−' : ''}$${Math.round(Math.abs(value)).toLocaleString('en-US')}`;
const pct = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)}%`;

const segment = (active: boolean) => `px-2.5 py-1 font-semibold tabular-nums ${active ? 'bg-ink-primary text-surface-raised' : 'text-ink-secondary hover:bg-neutral/20'}`;

export function WatchlistTrials({ upZ, blocked, lineMode = 'fixed' }: { upZ: number; blocked: boolean; lineMode?: LineMode }) {
  const [quotes, setQuotes] = useState<Record<string, Quote | null>>({});
  const [updated, setUpdated] = useState<string | null>(null);
  const [downZ, setDownZ] = useState<number>(-3);
  const [preset, setPreset] = useState<number | null>(PRESETS[0]);
  const [custom, setCustom] = useState('');

  useEffect(() => {
    const endpoint = getServerMaSlopeUrl() || '/api/portfolio/ma-slope';
    let alive = true;
    const pull = () => {
      Promise.all(WATCHLIST.symbols.map(async (symbol) => {
        try {
          const result = await fetchMaSlopeDashboard(endpoint, symbol, { range: '1y', slopeWindow: 20 });
          const series = result.dashboard?.series ?? [];
          const last = series[series.length - 1];
          const geometry = geometryFromBar(last);
          const summary: QuantMaSlopeTechnicalSummary | null | undefined = result.dashboard?.summary;
          return [symbol, geometry ? { geometry, slope: summary?.ma200_slope_annualized_pct ?? null, trend: summary?.ma200_trend_label ?? '', live: last?.is_partial === true } : null] as const;
        } catch {
          return [symbol, undefined] as const;
        }
      })).then((rows) => {
        if (!alive) return;
        // 这次没取到的保留上次的
        setQuotes((old) => Object.fromEntries(rows.map(([symbol, quote]) => [symbol, quote === undefined ? old[symbol] ?? null : quote])));
        setUpdated(new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }));
      });
    };
    const stop = pollWhileVisible(pull, 60_000);
    return () => { alive = false; stop(); };
  }, []);

  const typed = Number(custom.replace(/,/g, ''));
  const amount = preset ?? (typed > 0 ? typed : PRESETS[0]);
  const upLine = upZ === 0 ? '0 线（均线）' : `${zLabel(upZ)} 线`;
  const downLine = downZ === -1.5 ? '下沿（−1.5）' : `${zLabel(downZ)} 线`;

  return (
    <section className="mt-3 rounded-xl border border-neutral/40 bg-surface-raised p-3 md:p-4" data-watchlist>
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-neutral/25 pb-2">
        <div>
          <h3 className="text-sm font-bold text-ink-primary">常驻嘉宾 · 现在买进去会怎样</h3>
          <p className="mt-0.5 text-[11px] text-ink-muted">TQQQ、QQQ、七姊妹一直在这里：实时价、斜率，买进去涨到 / 跌到某条线赚亏多少</p>
        </div>
        <span className="flex items-center gap-1.5 text-[11px] tabular-nums text-ink-muted"><span className={`h-1.5 w-1.5 rounded-full ${updated ? 'bg-gain' : 'bg-neutral'}`} />每分钟刷新{updated && ` · ${updated}`}</span>
      </header>

      <div className="mt-3 grid gap-2 rounded-lg bg-neutral/10 p-2.5 text-xs sm:grid-cols-[auto_1fr] sm:items-center sm:gap-x-3">
        <span className="font-semibold text-ink-secondary">跌到哪条线</span>
        <div className="flex w-fit overflow-hidden rounded-lg border border-neutral/50 bg-surface-raised" role="group" aria-label="跌到哪条线">
          {WATCHLIST.downLevels.map((z) => (
            <button key={z} type="button" onClick={() => setDownZ(z)} aria-pressed={downZ === z} data-down-z={z} className={segment(downZ === z)}>
              {z === -1.5 ? '下沿 −1.5' : zLabel(z)}
            </button>
          ))}
        </div>
        <span className="font-semibold text-ink-secondary">每只买多少</span>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex overflow-hidden rounded-lg border border-neutral/50 bg-surface-raised" role="group" aria-label="每只买多少">
            {PRESETS.map((value) => (
              <button key={value} type="button" onClick={() => { setPreset(value); setCustom(''); }} aria-pressed={preset === value} data-amount={value} className={segment(preset === value)}>
                ${(value / 1000).toFixed(0)}k
              </button>
            ))}
          </div>
          <input value={custom} onChange={(event) => { setCustom(event.target.value); setPreset(event.target.value.trim() ? null : PRESETS[0]); }}
            placeholder="自己填，如 20000" inputMode="decimal" aria-label="自己填金额（美元）" data-amount-custom
            className={`h-7 w-36 rounded-lg border bg-surface-raised px-2 tabular-nums ${preset === null ? 'border-ink-primary' : 'border-neutral/50'}`} />
          <span className="text-ink-muted tabular-nums">每只按 <b className="text-ink-secondary">{usd(amount)}</b> 算</span>
        </div>
      </div>
      <p className="mt-1.5 text-[11px] text-ink-muted">涨到哪条线跟上面的「涨回到哪条线」一起切换，现在是 <b className="text-ink-secondary">{upLine}</b>；跌到 <b className="text-ink-secondary">{downLine}</b>。</p>
      {blocked && <p className="mt-1 text-[11px] font-semibold text-loss">债券报警中：按规则现在不准买，下面只是算术。</p>}

      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[40rem] text-xs tabular-nums">
          <thead>
            <tr className="border-b border-neutral/25 text-[11px] text-ink-muted">
              <th className="py-1.5 pr-2 text-left font-normal">股票</th>
              <th className="px-2 text-right font-normal">现价 · Z</th>
              <th className="px-2 text-right font-normal">200 日斜率（年化）</th>
              <th className="px-2 text-right font-semibold text-ink-primary">涨到 {upLine}</th>
              <th className="px-2 text-right font-normal">跌到 {downLine}</th>
              <th className="pl-2 text-right font-normal">盈亏比</th>
            </tr>
          </thead>
          <tbody>
            {WATCHLIST.symbols.map((symbol) => {
              const quote = quotes[symbol];
              const name = WATCHLIST.names[symbol];
              if (!quote) {
                return (
                  <tr key={symbol} className="border-t border-neutral/15" data-watch-row={symbol}>
                    <td className="py-2 pr-2 font-bold text-ink-primary">{symbol}</td>
                    <td colSpan={5} className="px-2 text-right text-ink-muted">{quote === null ? '读不到通道' : '读取中…'}</td>
                  </tr>
                );
              }
              const t = lineTrial(quote.geometry, { amount, upZ, downZ, lineMode, slopePct: quote.slope });
              return (
                <tr key={symbol} className="border-t border-neutral/15 align-top hover:bg-neutral/5" data-watch-row={symbol}>
                  <td className="py-2 pr-2">
                    <div className="font-bold text-ink-primary">{symbol}</div>
                    {name !== symbol && <div className="text-[10px] text-ink-muted">{name}</div>}
                  </td>
                  <td className="px-2 py-2 text-right">
                    <div className="font-semibold text-ink-primary">{t.spot.toFixed(2)}{quote.live && <span className="ml-1 text-[9px] font-normal text-ink-muted">盘中</span>}</div>
                    <div className={`text-[10px] ${t.zone === 'bottom' ? 'text-gain' : t.zone === 'top' ? 'text-loss' : 'text-ink-muted'}`}>Z {t.z.toFixed(2)}</div>
                  </td>
                  <td className="px-2 py-2 text-right" data-slope>
                    <div className={`font-semibold ${quote.slope === null ? 'text-ink-muted' : quote.slope >= 0 ? 'text-gain' : 'text-loss'}`}>{quote.slope === null ? '—' : `${pct(quote.slope)}/年`}</div>
                    <div className="text-[10px] text-ink-muted">{quote.trend}</div>
                  </td>
                  <td className="px-2 py-2 text-right" data-up>
                    {t.upPnl > 0 ? (
                      <><div className="font-bold text-gain">+{usd(t.upPnl)}</div><div className="text-[10px] text-ink-muted">到 {t.upPrice.toFixed(2)}（{pct(t.upPct)}）</div></>
                    ) : <><div className="text-ink-muted">已在上面</div><div className="text-[10px] text-ink-muted">线在 {t.upPrice.toFixed(2)}</div></>}
                  </td>
                  <td className="px-2 py-2 text-right" data-down>
                    {t.downPnl < 0 ? (
                      <><div className="font-bold text-loss">{usd(t.downPnl)}</div><div className="text-[10px] text-ink-muted">到 {t.downPrice.toFixed(2)}（{pct(t.downPct)}）</div></>
                    ) : <><div className="text-ink-muted">已在下面</div><div className="text-[10px] text-ink-muted">线在 {t.downPrice.toFixed(2)}</div></>}
                  </td>
                  <td className="py-2 pl-2 text-right font-bold" data-ratio>
                    {t.ratio === null ? <span className="font-normal text-ink-muted">—</span>
                      : <span className={t.ratio >= 1 ? 'text-gain' : 'text-loss'}>{t.ratio.toFixed(1)} : 1</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 text-[11px] text-ink-muted">
        斜率 = 200 日均线最近 20 天的变化折成一年（正 = 均线在往上走）。线的价格 = 均线 + Z × σ，{lineMode === 'slope' ? '均线按斜率推算到大约涨到那条线的时候（下方的线按半年后），σ 不变；' : '均线和 σ 按今天不动算；'}TQQQ 用它自己的通道。盈亏比 = 涨到那条线赚的 ÷ 跌到那条线亏的。只是算术，不是预测，也不是投资建议。
      </p>
    </section>
  );
}
