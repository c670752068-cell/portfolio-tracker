// 美联储鹰鸽指数卡片（用户 2026-12-17，参照 driven.ai 鹰鸽看板）：数字 + 三个分项 + 走势图 + 每次读数变化 + 议息对照 + 月度热力。
// 颜色按我们的习惯：偏鹰 = 红（对股市是逆风），偏鸽 = 绿。规则和取数在 src/fedHawkDove.ts。
import { useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  DECISION_LABEL, HAWK_DOVE_RANGES, HAWK_DOVE_RULES, hawkDoveChart, hawkDoveSummary, meetingHistory, monthlyHeat, recentChanges, stanceOf,
  useFedHawkDove, type HawkDoveData, type HawkDoveDecision, type HawkDoveMetric, type HawkDoveRange, type HawkDoveStance,
} from '../fedHawkDove';

const signed = (value: number | null | undefined) => (value == null ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(2)}`);
const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const tick = (t: number) => new Date(t).toISOString().slice(2, 7);

const STANCE_CLASS: Record<HawkDoveStance, string> = {
  鹰: 'bg-loss text-white',
  鸽: 'bg-gain text-white',
  中性: 'bg-neutral/60 text-ink-primary',
};
const DECISION_CLASS: Record<HawkDoveDecision, string> = { hike: 'text-loss', cut: 'text-gain', hold: 'text-ink-secondary' };

/** 变化小牌子：正 = 更鹰（红），负 = 更鸽（绿） */
function Change({ value, suffix = '' }: { value: number | null; suffix?: string }) {
  if (value === null) return <span className="text-[11px] text-ink-muted">—</span>;
  const cls = value > 0 ? 'bg-loss/15 text-loss' : value < 0 ? 'bg-gain/15 text-gain' : 'bg-neutral/30 text-ink-secondary';
  return <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${cls}`}>{value > 0 ? '▲' : value < 0 ? '▼' : '●'} {signed(value)}{suffix}</span>;
}

function MetricRow({ label, hint, metric, plain = false }: { label: string; hint: string; metric: HawkDoveMetric; plain?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 border-t border-neutral/20 py-1.5 text-xs">
      <div><div className="font-semibold text-ink-secondary">{label}</div><div className="text-[10px] text-ink-muted">{hint}</div></div>
      <div className="flex items-center gap-1.5 tabular-nums">
        <span className="font-bold text-ink-primary">{plain ? metric.value?.toFixed(2) ?? '—' : signed(metric.value)}</span>
        <Change value={metric.change} />
      </div>
    </div>
  );
}

/** 热力格子的底色：偏鹰红、偏鸽绿，越极端越深（±4 封顶） */
function heatColor(value: number | null): string {
  if (value === null) return 'transparent';
  const alpha = Math.min(1, Math.abs(value) / 4) * 0.85 + 0.1;
  if (Math.abs(value) < HAWK_DOVE_RULES.hawkLine) return 'rgb(var(--neutral) / 0.35)';
  return value > 0 ? `rgb(var(--loss) / ${alpha.toFixed(2)})` : `rgb(var(--gain) / ${alpha.toFixed(2)})`;
}

const LINES = [
  { key: 'index', label: '鹰鸽指数', color: 'var(--viz-1)', width: 2.5 },
  { key: 'flow', label: '近期讲话倾向', color: 'var(--viz-2)', width: 1.5 },
  { key: 'fomcMeeting', label: 'FOMC 会议指数', color: 'var(--viz-3)', width: 1.5 },
  { key: 'officialRiskBalance', label: '官员风险侧重', color: 'var(--viz-4, #9b6cd8)', width: 1.5 },
] as const;
type LineKey = (typeof LINES)[number]['key'];

export function HawkDoveCard({ data, loading, error }: { data: HawkDoveData | null; loading: boolean; error: string }) {
  const [range, setRange] = useState<HawkDoveRange>('3Y');
  const [shown, setShown] = useState<LineKey[]>(['index']);
  const [picked, setPicked] = useState<string | null>(null);
  const summary = useMemo(() => (data ? hawkDoveSummary(data) : null), [data]);
  const chart = useMemo(() => (data ? hawkDoveChart(data.series, range) : []), [data, range]);
  const changes = useMemo(() => (data ? recentChanges(data.series) : []), [data]);
  const meetings = useMemo(() => (data ? meetingHistory(data.series, undefined, data.latest?.lastMeeting) : []), [data]);
  const heat = useMemo(() => (data ? monthlyHeat(data.series) : []), [data]);

  if (!data || !summary) {
    return (
      <section className="rounded-2xl border border-neutral/40 bg-surface-raised p-4 text-sm text-ink-secondary" data-hawk-dove>
        🦅🕊 美联储鹰鸽指数：{loading ? '读取中…' : `${error || '暂时取不到'}，稍后再看`}
      </section>
    );
  }
  const maxChange = Math.max(0.05, ...changes.map((row) => Math.abs(row.change)));
  const decisions = chart.filter((point) => point.decision && point.index !== null);
  const pickedCell = picked ? heat.flatMap((row) => row.cells.map((cell) => ({ ...cell, year: row.year }))).find((cell) => `${cell.year}-${cell.month}` === picked) : null;

  return (
    <section className="space-y-3 rounded-2xl border border-neutral/40 bg-surface-raised p-3 md:p-5" data-hawk-dove>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-black text-ink-primary md:text-xl">🦅🕊 美联储鹰鸽指数</h2>
        <span className="text-[11px] text-ink-muted">截至 {summary.date} · −10 到 +10，正 = 偏鹰（倾向加息），负 = 偏鸽（倾向降息）</span>
      </div>

      <p className="text-sm text-ink-primary" data-hawk-dove-summary>
        官员语气<b>{summary.stance === '中性' ? '中性' : `偏${summary.stance}`} {signed(summary.index)}</b>
        {summary.change !== null && <>，较上次会议 <Change value={summary.change} /></>}
        {summary.lastMeeting && <>；上次会议 {md(summary.lastMeeting.date)} <b className={DECISION_CLASS[summary.lastMeeting.decision]}>{DECISION_LABEL[summary.lastMeeting.decision]}{summary.lastMeeting.bp ? ` ${summary.lastMeeting.bp}bp` : ''}</b></>}
        {summary.nextMeeting && <>；下次议息 {md(summary.nextMeeting)}</>}
        。{summary.year.year} 年 {summary.year.hike + summary.year.cut + summary.year.hold} 次会议：加息 {summary.year.hike}、降息 {summary.year.cut}、不动 {summary.year.hold}。
      </p>

      <div className="grid gap-3 lg:grid-cols-[16rem_1fr]">
        <div>
          <div className="flex items-center gap-2">
            <span className={`text-4xl font-black tabular-nums md:text-5xl ${summary.index > 0 ? 'text-loss' : summary.index < 0 ? 'text-gain' : 'text-ink-primary'}`} data-hawk-dove-index>{signed(summary.index)}</span>
            <span className={`rounded-full px-2.5 py-1 text-sm font-black ${STANCE_CLASS[summary.stance]}`}>{summary.stance === '鹰' ? '🦅 鹰' : summary.stance === '鸽' ? '🕊 鸽' : '中性'}</span>
          </div>
          <div className="mb-1 mt-1 text-[11px] text-ink-muted">{summary.lastMeeting ? `较 ${md(summary.lastMeeting.date)} 会议` : ''} <Change value={summary.change} /></div>
          <MetricRow label="官员分歧度" hint="越高 = 官员立场越分散" metric={summary.dispersion} plain />
          <MetricRow label="近期讲话倾向" hint="只看最新讲话" metric={summary.flow} />
          <MetricRow label="官员风险侧重" hint="正 = 更担心通胀，负 = 更担心就业" metric={summary.risk} />
          <p className="mt-1 text-[10px] text-ink-muted">小牌子 = 较上次会议：▲ 红 = 更鹰，▼ 绿 = 更鸽，只表示方向。</p>
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex overflow-hidden rounded-lg border border-neutral/50 text-xs" role="group" aria-label="时间范围">
              {HAWK_DOVE_RANGES.map((item) => (
                <button key={item.key} type="button" onClick={() => setRange(item.key)} aria-pressed={range === item.key} data-hawk-range={item.key}
                  className={`px-2.5 py-1 font-semibold ${range === item.key ? 'bg-ink-primary text-surface-raised' : 'text-ink-secondary'}`}>{item.label}</button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1 text-[11px]" role="group" aria-label="显示哪些线">
              {LINES.map((line) => {
                const on = shown.includes(line.key);
                return (
                  <button key={line.key} type="button" aria-pressed={on} data-hawk-line={line.key}
                    onClick={() => setShown((prev) => (on ? (prev.length > 1 ? prev.filter((k) => k !== line.key) : prev) : [...prev, line.key]))}
                    className={`flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold ${on ? 'border-ink-primary text-ink-primary' : 'border-neutral/40 text-ink-muted'}`}>
                    <span className="inline-block h-0.5 w-3" style={{ background: line.color }} />{line.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="mt-2 h-56 md:h-64" data-hawk-chart>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeOpacity={0.5} vertical={false} />
                <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} scale="time" tickFormatter={tick} tick={{ fontSize: 10 }} minTickGap={24} />
                <YAxis tick={{ fontSize: 10 }} domain={['auto', 'auto']} />
                <ReferenceLine y={0} stroke="var(--chart-axis)" strokeDasharray="4 4" />
                <ReferenceLine y={HAWK_DOVE_RULES.hawkLine} stroke="rgb(var(--loss))" strokeOpacity={0.35} strokeDasharray="2 4" />
                <ReferenceLine y={HAWK_DOVE_RULES.doveLine} stroke="rgb(var(--gain))" strokeOpacity={0.35} strokeDasharray="2 4" />
                <Tooltip
                  labelFormatter={(t) => new Date(Number(t)).toISOString().slice(0, 10)}
                  formatter={(value, name) => [signed(Number(value)), String(name)]}
                  contentStyle={{ fontSize: 12 }}
                />
                {LINES.filter((line) => shown.includes(line.key)).map((line) => (
                  <Line key={line.key} name={line.label} dataKey={line.key} stroke={line.color} strokeWidth={line.width} dot={false}
                    type={line.key === 'fomcMeeting' ? 'stepAfter' : 'linear'} connectNulls isAnimationActive={false} />
                ))}
                {shown.includes('index') && decisions.map((point) => (
                  <ReferenceDot key={point.date} x={point.t} y={point.index!} r={point.decision === 'hold' ? 2.5 : 3.5}
                    fill={point.decision === 'hike' ? 'rgb(var(--loss))' : point.decision === 'cut' ? 'rgb(var(--gain))' : 'var(--color-surface-raised)'}
                    stroke={point.decision === 'hold' ? 'var(--chart-axis)' : 'var(--color-surface-raised)'} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="text-[10px] text-ink-muted">圆点 = 议息决议：红 = 加息，绿 = 降息，空心 = 不动。虚线 ±0.5 以外算偏鹰 / 偏鸽。两次读数之间沿用上一次。</p>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-xl border border-neutral/30 p-3" data-hawk-changes>
          <h3 className="text-sm font-bold text-ink-primary">每次新读数的变化</h3>
          <p className="text-[11px] text-ink-muted">最近 {changes.length} 次，和上一次比 · 正 = 更鹰</p>
          <div className="mt-2 space-y-1">
            {changes.map((row) => {
              const width = Math.abs(row.change) / maxChange * 50;
              return (
                <div key={row.date} className="grid grid-cols-[3rem_1fr_3.5rem] items-center gap-2 text-xs tabular-nums" data-hawk-change={row.date}>
                  <span className="text-ink-secondary">{md(row.date)}</span>
                  <div className="relative h-2 rounded bg-neutral/20">
                    <div className="absolute inset-y-0 left-1/2 w-px bg-ink-muted/60" />
                    <div className={`absolute inset-y-0 rounded ${row.change > 0 ? 'bg-loss' : 'bg-gain'}`}
                      style={row.change >= 0 ? { left: '50%', width: `${width}%` } : { right: '50%', width: `${width}%` }} />
                  </div>
                  <span className={`text-right font-bold ${row.change > 0 ? 'text-loss' : row.change < 0 ? 'text-gain' : 'text-ink-secondary'}`}>{signed(row.change)}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-xl border border-neutral/30 p-3" data-hawk-meetings>
          <h3 className="text-sm font-bold text-ink-primary">议息决议对照</h3>
          <p className="text-[11px] text-ink-muted">最近 {meetings.length} 次会议：决议和当天的鹰鸽指数</p>
          <table className="mt-1 w-full text-xs tabular-nums">
            <thead><tr className="text-left text-ink-muted"><th className="py-1 font-normal">会议日</th><th className="font-normal">决议</th><th className="text-right font-normal">指数</th><th className="text-right font-normal">较上次</th></tr></thead>
            <tbody>
              {meetings.map((row) => (
                <tr key={row.date} className="border-t border-neutral/20" data-hawk-meeting={row.date}>
                  <td className="py-1">{row.date}</td>
                  <td className={`font-bold ${DECISION_CLASS[row.decision]}`}>{DECISION_LABEL[row.decision]}{row.bp ? ` ${row.bp}bp` : ''}</td>
                  <td className="text-right font-semibold">{signed(row.index)}</td>
                  <td className="text-right"><Change value={row.change} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-xl border border-neutral/30 p-3" data-hawk-heat>
        <h3 className="text-sm font-bold text-ink-primary">月度热力</h3>
        <p className="text-[11px] text-ink-muted">每格 = 当月最后一个读数，点格子看数值 · 红 = 偏鹰，绿 = 偏鸽，灰 = 中性，虚框 = 当月没新读数（沿用上一次）</p>
        <div className="mt-2 overflow-x-auto">
          <table className="border-separate border-spacing-0.5 text-[10px] tabular-nums">
            <thead><tr><th />{Array.from({ length: 12 }, (_, i) => <th key={i} className="w-6 font-normal text-ink-muted">{i + 1}</th>)}</tr></thead>
            <tbody>
              {heat.map((row) => (
                <tr key={row.year}>
                  <td className="pr-1 text-ink-muted">{row.year}</td>
                  {row.cells.map((cell) => {
                    const id = `${row.year}-${cell.month}`;
                    return (
                      <td key={cell.month} className="p-0">
                        <button type="button" disabled={cell.value === null} onClick={() => setPicked(id)} data-heat-cell={id}
                          aria-label={cell.value === null ? `${row.year} 年 ${cell.month} 月 没有数据` : `${row.year} 年 ${cell.month} 月 ${signed(cell.value)}`}
                          className={`block h-4 w-6 rounded-sm ${cell.carried ? 'border border-dashed border-ink-muted/60' : ''} ${picked === id ? 'ring-2 ring-ink-primary' : ''}`}
                          style={{ background: heatColor(cell.value) }} />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pickedCell && pickedCell.value !== null && (
          <p className="mt-1 text-xs text-ink-primary" data-heat-picked>
            {pickedCell.year} 年 {pickedCell.month} 月：鹰鸽指数 <b>{signed(pickedCell.value)}</b> · {stanceOf(pickedCell.value)}（读数日期 {pickedCell.date}{pickedCell.carried ? '，当月没新读数' : ''}）
          </p>
        )}
      </div>

      <div className="text-[11px] leading-relaxed text-ink-muted">
        <p>👉 鹰鸽指数是<b>官员说话的倾向</b>，不是对利率决议的预测，也不是买卖信号；买不买还是看上面「现在买，是在跟美联储作对吗？」那张卡。</p>
        <p>按官员讲话、访谈、证词和记者会逐句打分，按票权和职务加权；分歧度 = 各官员读数的标准差。研究版，标注由 AI 辅助完成。</p>
        <p>{data.attribution}，<a className="underline" href={data.page} target="_blank" rel="noreferrer">原始页面</a>；服务器 3 小时取一次。</p>
      </div>
    </section>
  );
}

/** 自己取数的版本，放在美联储页面里 */
export function HawkDoveSection() {
  const { data, loading, error } = useFedHawkDove();
  return <HawkDoveCard data={data} loading={loading} error={error} />;
}
