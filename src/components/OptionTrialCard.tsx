import { useMemo, useState } from 'react';
import { channelGeometry, historicalVol, optionTrial, OUTLOOK_RULES, zLabel, type BuyZone, type ChannelGeometry, type CostVerdict, type OptionTiming } from '../futureOutlook';
import { fetchMaSlopeDashboard } from '../maSlopeQuery';
import { getServerMaSlopeUrl } from '../runtimeConfig';
import type { QuantChannelAlert } from '../types';

// 期权试算（用户 2026-12-14）：还没买的期权先算一算——输入 代码 / 到期日 / 行权价（/ 权利金），
// 看标的回到各条线时这张期权值多少、赚还是亏、盈亏比多少。通道和历史波动从「斜率查询」接口拿。

interface Loaded { symbol: string; geometry: ChannelGeometry; histVol: number | null; asOf: string | null }

const usd = (value: number) => `${value < 0 ? '-' : ''}$${Math.round(Math.abs(value)).toLocaleString('en-US')}`;
const signedUsd = (value: number) => `${value > 0 ? '+' : ''}${usd(value)}`;
const signedPct = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(0)}%`;

const VERDICT: Record<CostVerdict, { text: string; cls: string }> = {
  gain: { text: '赚', cls: 'bg-gain text-white' },
  even: { text: '只回本', cls: 'bg-trim text-white' },
  loss: { text: '亏', cls: 'bg-loss text-white' },
};

const ZONE: Record<BuyZone, { text: string; cls: string }> = {
  top: { text: '通道上方：现在买 = 手欠', cls: 'border-loss bg-loss/10 text-loss' },
  middle: { text: '通道中间', cls: 'border-neutral/50 text-ink-secondary' },
  bottom: { text: '通道下方（跌破下沿）', cls: 'border-gain bg-gain/10 text-gain' },
};

function oneYearLater(): string {
  const date = new Date();
  date.setFullYear(date.getFullYear() + 1);
  return date.toISOString().slice(0, 10);
}

/** 斜率查询返回 → 通道几何；没有通道提醒就用最后一根 K 线的 band200 */
function geometryFrom(alert: QuantChannelAlert | null | undefined, last: { close: number; band200?: [number, number] | null; date: string } | undefined): ChannelGeometry | null {
  const direct = channelGeometry(alert);
  if (direct) return direct;
  if (!last?.band200) return null;
  return channelGeometry({
    available: true, state: 'neutral', signal: 'neutral', label: '', as_of: last.date, close: last.close,
    lower_band: last.band200[0], upper_band: last.band200[1], boundary_sigma: 1.5,
    complete_close: true, decision_use: false, buy_veto: false, reason: '',
  });
}

export function OptionTrialCard({ blocked = false, embedded = false }: { blocked?: boolean; embedded?: boolean }) {
  const [symbol, setSymbol] = useState('NVDA');
  const [optionType, setOptionType] = useState<'call' | 'put'>('call');
  const [strike, setStrike] = useState('');
  const [expiry, setExpiry] = useState(oneYearLater);
  const [premium, setPremium] = useState('');
  const [contracts, setContracts] = useState('1');
  const [targetZ, setTargetZ] = useState<number>(OUTLOOK_RULES.upZ);
  const [timing, setTiming] = useState<OptionTiming>('normal');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchMaSlopeDashboard(getServerMaSlopeUrl() || '/api/portfolio/ma-slope', symbol, { range: '1y', slopeWindow: 8 });
      const series = result.dashboard?.series ?? [];
      const geometry = geometryFrom(result.dashboard?.channel_alert, series[series.length - 1]);
      if (!result.available || !geometry) throw new Error(result.reason || `${result.symbol} 读不到通道（日线不够 200 天？）`);
      setLoaded({ symbol: result.symbol, geometry, histVol: historicalVol(series.map((p) => p.close)), asOf: geometry.asOf ?? result.as_of });
    } catch (err) {
      setLoaded(null);
      setError(err instanceof Error ? err.message : '查询失败');
    } finally {
      setLoading(false);
    }
  };

  const trial = useMemo(() => {
    if (!loaded || !(Number(strike) > 0)) return null;
    return optionTrial({
      geometry: loaded.geometry, optionType, strike: Number(strike), expiry,
      premium: premium.trim() ? Number(premium) : null, contracts: Number(contracts) || 1,
      histVol: loaded.histVol, timing, targetZ,
    });
  }, [loaded, optionType, strike, expiry, premium, contracts, timing, targetZ]);

  const line = zLabel(targetZ);
  const input = 'min-h-9 w-full rounded-lg border border-neutral/45 bg-surface-overlay px-2 text-sm font-semibold tabular-nums text-ink-primary outline-none focus:border-buy';
  const label = 'text-[11px] font-semibold text-ink-secondary';

  return (
    <section aria-label="期权试算" className={embedded ? 'rounded-xl border border-neutral/40 p-3 md:p-4' : 'rounded-2xl border border-neutral/50 bg-surface-raised p-3 md:p-5'} data-option-trial>
      <h2 className={embedded ? 'text-sm font-bold text-ink-primary' : 'text-base font-bold text-ink-primary'}>{embedded ? '期权试算 · 还没买的先算一算' : '🧮 期权试算 · 还没买的先算一算'}</h2>
      <p className="text-[11px] text-ink-muted">输入代码、到期日、行权价，算标的回到各条线时这张期权值多少、赚还是亏</p>

      <form className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-7" onSubmit={(e) => { e.preventDefault(); void load(); }}>
        <label className="flex flex-col gap-0.5"><span className={label}>代码</span>
          <input className={input} value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} data-trial-symbol /></label>
        <div className="flex flex-col gap-0.5"><span className={label}>类型</span>
          <div className="flex overflow-hidden rounded-lg border border-neutral/50 text-sm" role="group" aria-label="看涨还是看跌">
            {(['call', 'put'] as const).map((t) => (
              <button key={t} type="button" onClick={() => setOptionType(t)} aria-pressed={optionType === t}
                className={`flex-1 px-2 py-1 font-bold ${optionType === t ? 'bg-ink-primary text-surface-raised' : 'text-ink-secondary'}`}>{t === 'call' ? '看涨 C' : '看跌 P'}</button>
            ))}
          </div></div>
        <label className="flex flex-col gap-0.5"><span className={label}>行权价</span>
          <input className={input} inputMode="decimal" placeholder="比如 150" value={strike} onChange={(e) => setStrike(e.target.value)} data-trial-strike /></label>
        <label className="flex flex-col gap-0.5"><span className={label}>到期日</span>
          <input className={input} type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} data-trial-expiry /></label>
        <label className="flex flex-col gap-0.5"><span className={label}>权利金 / 股</span>
          <input className={input} inputMode="decimal" placeholder="不填就估算" value={premium} onChange={(e) => setPremium(e.target.value)} data-trial-premium /></label>
        <label className="flex flex-col gap-0.5"><span className={label}>张数</span>
          <input className={input} inputMode="numeric" value={contracts} onChange={(e) => setContracts(e.target.value)} data-trial-contracts /></label>
        <div className="flex flex-col justify-end">
          <button type="submit" disabled={loading} className="rounded-lg bg-ink-primary px-3 py-1.5 text-sm font-bold text-surface-raised disabled:opacity-50" data-trial-run>
            {loading ? '查询中…' : loaded && loaded.symbol === symbol.trim().toUpperCase() ? '重新查询' : '查询通道'}
          </button></div>
      </form>

      {error && <p className="mt-2 text-sm font-semibold text-loss">{error}</p>}
      {loaded && !(Number(strike) > 0) && <p className="mt-2 text-sm text-ink-secondary">{loaded.symbol} 通道已读到，填上行权价就出结果</p>}
      {trial && !trial.ok && <p className="mt-2 text-sm font-semibold text-loss" data-trial-error>{trial.reason}</p>}

      {loaded && trial?.ok && (
        <div className="mt-3 space-y-2" data-trial-result>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-ink-secondary">涨回到哪条线</span>
            <div className="flex overflow-hidden rounded-lg border border-neutral/50 text-xs" role="group" aria-label="试算涨回到哪条线">
              {OUTLOOK_RULES.zLevels.map((z) => (
                <button key={z} type="button" onClick={() => setTargetZ(z)} aria-pressed={targetZ === z} data-trial-z={z}
                  className={`px-3 py-1 font-bold tabular-nums ${targetZ === z ? 'bg-ink-primary text-surface-raised' : 'text-ink-secondary'}`}>{z === 0 ? '0 均线' : zLabel(z)}</button>
              ))}
            </div>
            <div className="flex overflow-hidden rounded-lg border border-neutral/50 text-xs" role="group" aria-label="期权时间">
              {([['normal', '正常：按距离'], ['slow', '极端：半年起步']] as const).map(([key, text]) => (
                <button key={key} type="button" onClick={() => setTiming(key)} aria-pressed={timing === key} data-trial-timing={key}
                  className={`px-3 py-1 font-bold ${timing === key ? 'bg-ink-primary text-surface-raised' : 'text-ink-secondary'}`}>{text}</button>
              ))}
            </div>
          </div>

          <div className="text-xs tabular-nums text-ink-secondary">
            {loaded.symbol} 现在 ${trial.spot.toFixed(2)}（Z {trial.z.toFixed(2)}，{loaded.asOf ?? ''}）· 均线 ${loaded.geometry.mid.toFixed(2)} · 下沿 ${loaded.geometry.lower.toFixed(2)}
            <br />
            这张 {expiry.slice(0, 7)} {strike}{optionType === 'call' ? 'C' : 'P'} × {trial.contracts}：每股 ${trial.premium.toFixed(2)}
            {trial.premiumEstimated ? <span className="font-semibold text-trim">（估算：按过去一年波动 {(trial.vol * 100).toFixed(0)}%，真实报价可能更贵）</span> : `（波动率 ${(trial.vol * 100).toFixed(0)}%）`}
            ，总成本 <b className="text-ink-primary">{usd(trial.cost)}</b>，最多亏这么多
          </div>

          <div className={`rounded-lg border px-2 py-1 text-xs font-bold ${ZONE[trial.zone].cls}`} data-trial-zone={trial.zone}>
            {ZONE[trial.zone].text}
            {trial.zone === 'top' && `：跌回下沿这张会亏 ${usd(-trial.down.pnl)}（${signedPct(trial.down.pct)}）`}
            {blocked && ' · 债券报警中，先别买'}
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-xl border border-neutral/40 border-l-4 border-l-gain p-3" data-trial-up>
              <div className="text-xs text-ink-secondary">涨回 {line} 线（${trial.target.underlying.toFixed(2)}，约 {trial.target.month}）</div>
              <div className={`text-xl font-black tabular-nums ${trial.target.pnl >= 0 ? 'text-gain' : 'text-loss'}`}>{signedUsd(trial.target.pnl)}</div>
              <div className="text-xs tabular-nums text-ink-secondary">期权值 {usd(trial.target.value)}（{signedPct(trial.target.pct)}）</div>
            </div>
            <div className="rounded-xl border border-neutral/40 border-l-4 border-l-loss p-3" data-trial-down>
              <div className="text-xs text-ink-secondary">{trial.down.label}（${trial.down.underlying.toFixed(2)}，半年后）</div>
              <div className={`text-xl font-black tabular-nums ${trial.down.pnl >= 0 ? 'text-gain' : 'text-loss'}`}>{signedUsd(trial.down.pnl)}</div>
              <div className="text-xs tabular-nums text-ink-secondary">期权值 {usd(trial.down.value)}（{signedPct(trial.down.pct)}）</div>
            </div>
            <div className="rounded-xl border border-neutral/40 p-3" data-trial-ratio>
              <div className="text-xs text-ink-secondary">盈亏比（涨回 {line} 赚 ÷ {trial.down.label}亏）</div>
              <div className="text-xl font-black tabular-nums text-ink-primary">{trial.ratio === null ? '—' : `${trial.ratio.toFixed(1)} : 1`}</div>
              <div className="text-xs text-ink-secondary">{trial.ratio === null ? (trial.target.pnl <= 0 ? `涨回 ${line} 也不赚，谈不上盈亏比` : `${trial.down.label}也不亏`) : trial.ratio >= 2 ? '赚的是亏的 2 倍以上' : trial.ratio >= 1 ? '赚的比亏的多，但不到 2 倍' : '亏的比赚的多'}</div>
            </div>
          </div>

          <p className="text-xs font-semibold text-ink-primary" data-trial-break-even>
            {trial.breakEvenZ === null
              ? '涨到 +3 线也回不了本'
              : `涨到 ${zLabel(Number(trial.breakEvenZ.toFixed(2)))} 线（${loaded.symbol} $${trial.breakEven!.toFixed(2)}，约 ${trial.breakEvenMonth}）就回本`}
            <span className="font-normal text-ink-secondary"> · 拿到到期：{loaded.symbol} 要{optionType === 'call' ? '高于' : '低于'} ${trial.expiryBreakEven.toFixed(2)} 才回本</span>
          </p>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[30rem] text-xs tabular-nums" data-trial-table>
              <thead><tr className="text-left text-ink-muted"><th className="py-1 pr-2 font-normal">情况</th><th className="pr-2 font-normal">大约时间</th><th className="pr-2 font-normal">{loaded.symbol}</th><th className="pr-2 font-normal">期权值</th><th className="font-normal">跟成本 {usd(trial.cost)} 比</th></tr></thead>
              <tbody>
                {trial.rows.map((row) => (
                  <tr key={row.key} className={`border-t border-neutral/20 ${row.key === trial.target.key ? 'font-bold' : ''}`} data-trial-row={row.key}>
                    <td className="py-1 pr-2">{row.key === 'down' || row.key === 'flat' ? row.label : `回到 ${row.label}`}</td>
                    <td className="pr-2">{row.month}</td>
                    <td className="pr-2">${row.underlying.toFixed(2)}</td>
                    <td className="pr-2">{usd(row.value)}</td>
                    <td><span className={`mr-1 rounded px-1 text-[10px] font-black ${VERDICT[row.verdict].cls}`}>{VERDICT[row.verdict].text}</span>
                      <span className={row.pnl >= 0 ? 'text-gain' : 'text-loss'}>{signedUsd(row.pnl)}（{signedPct(row.pct)}）</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-ink-muted">只是假设：均线和 σ 按今天不动算，波动率按现在不变算，时间是假设的。不是投资建议，我也不是持牌投资顾问。</p>
        </div>
      )}
    </section>
  );
}
