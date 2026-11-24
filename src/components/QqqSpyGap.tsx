// QQQ vs SPY 年涨幅差（2026-11-23 用户要求）：总览一张卡片、日志一张走势图。
// 以 SPY 为基准：多 5 点超涨、多 10 点赶紧减 QQQ / TQQQ / 科技股；少 5 点才算超跌。只写结论。
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  GAP_TONE, declineText, episodeText, monthDay, signedPct, signedPts, useQqqSpyGap,
  type QqqSpyGap, type QqqSpyPoint,
} from '../qqqSpyGap';

const GAUGE_RANGE = 15;
/** 刻度条的区段：超跌深蓝 → 偏弱浅蓝 → 同步灰 → 偏强浅黄 → 超涨橙 → 严重超涨红 */
const GAUGE_ZONES: ReadonlyArray<[number, number, string]> = [
  [-15, -10, '#1e3a8a'], [-10, -5, '#2563eb'], [-5, -3, '#93c5fd'], [-3, 3, '#94a3b8'],
  [3, 5, '#fcd34d'], [5, 10, '#ea580c'], [10, 15, '#dc2626'],
];
const gaugePos = (value: number) => ((Math.max(-GAUGE_RANGE, Math.min(GAUGE_RANGE, value)) + GAUGE_RANGE) / (2 * GAUGE_RANGE)) * 100;

const CARD_TONE: Record<number, string> = {
  2: 'border-2 border-red-600/80 bg-red-600/[0.06]',
  1: 'border-2 border-orange-500/80 bg-orange-500/[0.05]',
  0: 'border border-neutral/40 bg-surface-raised',
  [-1]: 'border-2 border-blue-600/70 bg-blue-600/[0.05]',
  [-2]: 'border-2 border-blue-900/70 bg-blue-900/[0.06]',
};

/** 总览卡片：年涨幅差大字、刻度条、一句结论、上一轮 / 回落段各一行。 */
export function QqqSpyGapCard({ gap, failed = false }: { gap: QqqSpyGap | null; failed?: boolean }) {
  if (!gap) {
    return (
      <section data-qqq-spy-card="loading" className="rounded-2xl border border-neutral/40 bg-surface-raised p-3.5 text-[11px] text-ink-muted shadow-sm md:p-5">
        QQQ vs SPY 年涨幅{failed ? '暂时取不到，稍后自动重试' : '读取中…'}
      </section>
    );
  }
  const { ytd, episode, decline } = gap;
  const tone = GAP_TONE[ytd.tone] ?? GAP_TONE[0];
  const urgent = ytd.tone === 2;
  return (
    <section data-qqq-spy-card={ytd.level} aria-label="QQQ 和 SPY 年涨幅差" className={`rounded-2xl p-3.5 shadow-sm md:p-5 ${CARD_TONE[ytd.tone] ?? CARD_TONE[0]}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-2 text-[15px] font-bold text-ink-primary md:text-base">
          <span aria-hidden="true" className="text-buy">⇅</span><span className="shrink-0 whitespace-nowrap">QQQ vs SPY 年涨幅</span>
          <span className="min-w-0 truncate text-[10px] font-normal text-ink-muted md:text-[11px]">以 SPY 为基准 · {monthDay(gap.asOf)} 收盘</span>
        </h3>
        <span className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-extrabold ${ytd.tone === 0 ? 'bg-neutral/30 text-ink-primary' : tone.solid}`} data-gap-label>{ytd.label}</span>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 tabular-nums">
        <div>
          <span className="block text-[10px] font-semibold text-ink-muted md:text-[11px]">QQQ 比 SPY</span>
          <b className={`text-3xl font-extrabold tracking-tight md:text-4xl ${tone.text}`} data-gap-spread>{signedPts(ytd.spread)}</b>
        </div>
        <div className="flex gap-4 text-right">
          <div>
            <span className="block text-[10px] font-semibold text-ink-muted md:text-[11px]">QQQ 今年</span>
            <b className="text-lg font-bold text-ink-primary md:text-xl" data-gap-qqq>{signedPct(ytd.qqqPct, 2)}</b>
          </div>
          <div>
            <span className="block text-[10px] font-semibold text-ink-muted md:text-[11px]">SPY 今年</span>
            <b className="text-lg font-bold text-ink-primary md:text-xl" data-gap-spy>{signedPct(ytd.spyPct, 2)}</b>
          </div>
        </div>
      </div>

      {/* 刻度条：−15 ～ +15 点，±3 / ±5 / ±10 分段 */}
      <div className="relative mt-3 pb-4" aria-hidden="true">
        <div className="flex h-2 overflow-hidden rounded-full">
          {GAUGE_ZONES.map(([from, to, color]) => (
            <span key={from} className="h-full" style={{ width: `${((to - from) / (2 * GAUGE_RANGE)) * 100}%`, background: color, opacity: 0.55 }} />
          ))}
        </div>
        <span className="absolute top-[-3px] h-3.5 w-1 -translate-x-1/2 rounded-full bg-ink-primary ring-2 ring-surface-raised" style={{ left: `${gaugePos(ytd.spread)}%` }} data-gap-marker />
        {[-10, -5, 0, 5, 10].map((tick) => (
          <span key={tick} className="absolute top-3 -translate-x-1/2 text-[9px] tabular-nums text-ink-muted md:text-[10px]" style={{ left: `${gaugePos(tick)}%` }}>
            {tick > 0 ? `+${tick}` : tick === 0 ? '0' : `−${-tick}`}
          </span>
        ))}
      </div>

      <p
        className={`mt-1 rounded-lg px-3 py-2 text-xs font-extrabold md:text-sm ${ytd.tone === 0 ? 'bg-neutral/20 text-ink-primary' : tone.solid}${urgent ? ' alert-pulse' : ''}`}
        data-gap-verdict={ytd.level}
      >
        {urgent ? '🚨 ' : ytd.tone === 1 ? '⚠ ' : ''}{ytd.action}
      </p>

      <div className="mt-2 space-y-1 text-[11px] tabular-nums text-ink-secondary md:text-xs">
        {episode && episode.spread >= 3 && (
          <p data-gap-episode>
            <span className="mr-1 font-bold text-ink-primary">{episode.ongoing ? '本轮' : '上一轮'}</span>
            {episodeText(episode)}
            {!episode.ongoing && <span className="text-ink-muted"> · 现在 {signedPts(ytd.spread)}</span>}
          </p>
        )}
        {decline && (
          <p data-gap-decline>
            <span className="mr-1 font-bold text-ink-primary">回落</span>{declineText(decline)}
          </p>
        )}
      </div>
    </section>
  );
}

export function QqqSpyGapOverview() {
  const { gap, failed } = useQqqSpyGap();
  return <QqqSpyGapCard gap={gap} failed={failed} />;
}

const CHART_HEIGHT = 160;
const AXIS_TICK = { fill: 'var(--color-ink-muted)', fontSize: 10 };
const TOOLTIP_STYLE = {
  background: 'var(--color-surface-raised)',
  border: '1px solid color-mix(in srgb, var(--color-neutral) 55%, transparent)',
  borderRadius: 12, color: 'var(--color-ink-primary)', fontSize: 12,
} as const;
/** ±5 / ±10 的虚线：超涨橙 / 红，超跌蓝 / 深蓝 */
const GAP_LINES: ReadonlyArray<{ y: number; color: string; label: string }> = [
  { y: 10, color: '#dc2626', label: '+10 赶紧减' },
  { y: 5, color: '#ea580c', label: '+5 超涨' },
  { y: -5, color: '#2563eb', label: '−5 超跌' },
  { y: -10, color: '#1e3a8a', label: '−10' },
];

/** 日志页：今年每天的年涨幅差，±5 / ±10 虚线，上一轮的顶标一条竖线。 */
export function QqqSpyGapChart({ gap }: { gap: QqqSpyGap }) {
  const { series, episode, ytd } = gap;
  const peakInChart = episode && !episode.ongoing && series.some((row) => row.date === episode.peakDate) ? episode : null;
  return (
    <section data-qqq-spy-chart="true" aria-label="QQQ 和 SPY 年涨幅差走势" className="space-y-1.5 rounded-xl border border-neutral/35 bg-surface-overlay p-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 tabular-nums">
        <span className="text-[11px] font-bold text-ink-primary">QQQ − SPY 年涨幅差</span>
        <span className="text-[11px] text-ink-secondary">
          现在 <b className={(GAP_TONE[ytd.tone] ?? GAP_TONE[0]).text}>{signedPts(ytd.spread)} · {ytd.label}</b>
          <span className="text-ink-muted"> · QQQ {signedPct(ytd.qqqPct)} / SPY {signedPct(ytd.spyPct)}</span>
        </span>
      </div>
      {series.length === 0 ? (
        <p className="flex items-center justify-center text-[11px] text-ink-muted" style={{ height: CHART_HEIGHT }}>今年还没有完整收盘</p>
      ) : (
        <ResponsiveContainer width="100%" height={CHART_HEIGHT} initialDimension={{ width: 340, height: CHART_HEIGHT }}>
          <LineChart data={series} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--color-neutral)" strokeOpacity={0.18} vertical={false} />
            <XAxis dataKey="date" scale="point" tickFormatter={(value) => monthDay(String(value))} minTickGap={44} tick={AXIS_TICK} interval="preserveStartEnd" />
            <YAxis
              width={28} tick={AXIS_TICK}
              domain={[(min: number) => Math.min(-12, Math.floor(min) - 1), (max: number) => Math.max(12, Math.ceil(max) + 1)]}
              tickFormatter={(value) => Number(value).toFixed(0)}
            />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              formatter={(value, _name, entry) => {
                const row = entry?.payload as QqqSpyPoint | undefined;
                return [`${signedPts(Number(value))}${row ? `（QQQ ${signedPct(row.qqq)} / SPY ${signedPct(row.spy)}）` : ''}`, '差'];
              }}
              labelFormatter={(value) => `日期 ${value}`}
            />
            <ReferenceArea y1={5} y2={10} fill="#ea580c" fillOpacity={0.07} ifOverflow="hidden" />
            <ReferenceArea y1={10} y2={60} fill="#dc2626" fillOpacity={0.08} ifOverflow="hidden" />
            <ReferenceArea y1={-10} y2={-5} fill="#2563eb" fillOpacity={0.07} ifOverflow="hidden" />
            <ReferenceArea y1={-60} y2={-10} fill="#1e3a8a" fillOpacity={0.08} ifOverflow="hidden" />
            <ReferenceLine y={0} stroke="var(--color-neutral)" strokeOpacity={0.6} />
            {GAP_LINES.map((line) => (
              <ReferenceLine
                key={line.y} y={line.y} stroke={line.color} strokeDasharray="4 4" ifOverflow="extendDomain"
                label={{ value: line.label, fill: line.color, fontSize: 10, position: line.y > 0 ? 'insideTopLeft' : 'insideBottomLeft' }}
              />
            ))}
            {peakInChart && (
              <ReferenceLine
                x={peakInChart.peakDate} stroke="#ea580c" strokeDasharray="2 3"
                label={{ value: `${monthDay(peakInChart.peakDate)} 上一轮顶`, fill: '#ea580c', fontSize: 10, position: 'insideBottomLeft' }}
              />
            )}
            <Line type="linear" dataKey="spread" stroke="var(--color-ink-primary)" strokeWidth={1.5} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      )}
      <div className="space-y-0.5 text-[10px] tabular-nums text-ink-muted md:text-[11px]">
        {episode && episode.spread >= 3 && <p>{episode.ongoing ? '本轮' : '上一轮'} {episodeText(episode)}</p>}
        {gap.decline && <p>{declineText(gap.decline)}</p>}
        <p>以 SPY 为基准 · 复权收盘（含分红）· 年初 = {gap.baseDate} 收盘</p>
      </div>
    </section>
  );
}

export function QqqSpyGapSection() {
  const { gap, failed } = useQqqSpyGap();
  if (!gap) {
    return (
      <section data-qqq-spy-chart="loading" className="flex min-h-[6rem] items-center justify-center rounded-xl border border-neutral/35 bg-surface-overlay text-[11px] text-ink-muted">
        {failed ? 'QQQ / SPY 涨幅差读取失败，稍后自动重试' : 'QQQ / SPY 涨幅差读取中…'}
      </section>
    );
  }
  return <QqqSpyGapChart gap={gap} />;
}
