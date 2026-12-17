// 「美联储」tab：最上面只回答一个问题——现在买，是在跟美联储作对吗？其余（利率灯、押注、通胀、回放）折叠在「详细数据」里。规则在 src/fedWatch.ts。
import { useMemo, useState } from 'react';
import {
  CartesianGrid, Legend, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  BUY_BACKTEST, BUY_RULES, EXPECTATION_BACKTEST, FED_BACKTEST, FED_RULES, HAWK_TURN_BACKTEST, RATE_LIGHT_META, SMART_MONEY_BACKTEST, beijingTime, buyHistory, buyOutcome, buyText,
  PIVOT_HISTORY, fedPivot, fomcReleaseAt, meetingReaction, meetingsAround, smartMoneyLead, smartMoneyView, type PivotStage, type SmartMoneyLevel,
  type BuyAnswer, type BuyPoint, type ExpectationShift, type ExpectationView, type FedView, type FedWatchData, type RateLight,
} from '../fedWatch';
import { CatalystCard } from './CatalystCard';
import { HawkDoveSection } from './HawkDoveCard';

const TONE_CLASS: Record<string, string> = {
  loss: 'bg-loss text-white',
  trim: 'bg-trim text-white',
  neutral: 'bg-neutral/60 text-ink-primary',
  gain: 'bg-gain text-white',
};
const LIGHT_ICON: Record<RateLight, string> = { strong: '▲▲', headwind: '▲', neutral: '●', tailwind: '▼' };

const pct = (value: number | null | undefined, digits = 2) => (value == null ? '—' : `${value.toFixed(digits)}%`);
const bp = (value: number | null | undefined) => (value == null ? '—' : `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(0)}bp`);
const signedPct = (value: number) => `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(1)}%`;
const quarter = (start: string) => {
  const [y, m] = start.split('-').map(Number);
  return `${y} 年 ${m} 月起`;
};
const ts = (date: string) => Date.parse(`${date}T00:00:00Z`);
const dayLabel = (t: number) => new Date(t).toISOString().slice(2, 10).replace(/-/g, '/');
const monthTick = (t: number) => `${new Date(t).getUTCMonth() + 1}月`;

function Card({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <section className="elev-2 rounded-2xl border border-neutral/40 bg-surface-raised p-3 md:p-5">
      <h2 className="text-sm font-semibold md:text-base">{title}</h2>
      {note && <p className="mt-0.5 text-[11px] text-ink-muted">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function LightPill({ light, big = false }: { light: RateLight; big?: boolean }) {
  const meta = RATE_LIGHT_META[light];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full font-bold ${TONE_CLASS[meta.tone]} ${big ? 'px-3 py-1 text-lg' : 'px-2 py-0.5 text-[11px]'} ${light === 'strong' ? 'alert-pulse' : ''}`}>
      <span aria-hidden="true">{LIGHT_ICON[light]}</span>{meta.label}
    </span>
  );
}

function RateHero({ view }: { view: FedView }) {
  const rate = view.rate;
  if (!rate) return null;
  const meta = RATE_LIGHT_META[rate.light];
  const stats = FED_BACKTEST[rate.light];
  const moves = rate.spreadBp / 25;
  return (
    <section className="elev-2 rounded-2xl border-2 bg-surface-raised p-3 md:p-5" style={{ borderColor: `rgb(var(--${meta.tone === 'neutral' ? 'neutral' : meta.tone}))` }} data-fed-light={rate.light}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold text-ink-secondary">利率逆风灯</span>
        <LightPill light={rate.light} big />
        <span className="text-xs text-ink-muted">{rate.date} 收盘{view.strongSince && view.strongSince !== rate.date ? ` · ${view.strongSince} 起强逆风` : ''}</span>
      </div>
      <p className="mt-2 text-sm font-semibold text-ink-primary">{meta.meaning}</p>
      <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat label="2 年期国债" value={pct(rate.y2)} sub="市场对未来两年利率的押注" />
        <Stat label="政策利率" value={`${rate.lower.toFixed(2)}–${rate.upper.toFixed(2)}%`} sub="美联储现在定的" />
        <Stat label="押加息还是降息" value={bp(rate.spreadBp)} sub={`≈ ${Math.abs(moves).toFixed(1)} 次${moves >= 0 ? '加息' : '降息'}（2 年期 − 政策利率中值）`}
          warn={rate.spreadBp >= FED_RULES.headwindSpreadBp} />
        <Stat label="一个月改了多少" value={bp(rate.changeBp)} sub={`超过 +${FED_RULES.strongChangeBp}bp 且在押加息 = 强逆风`}
          warn={(rate.changeBp ?? 0) >= FED_RULES.strongChangeBp} />
      </div>
      <p className="mt-3 text-xs text-ink-secondary">
        历史上同样亮「{meta.label}」的日子（纳指 100，2017–2026），接下来 3 个月：中位数 <b className={stats.fwd3m < 0 ? 'text-loss' : 'text-gain'}>{signedPct(stats.fwd3m)}</b>，
        下跌的概率 <b>{stats.downOdds}%</b>，中途最大回撤中位数 <b className="text-loss">{stats.worstDrop.toFixed(1)}%</b>。
      </p>
    </section>
  );
}

const ANSWER_META: Record<BuyAnswer, { label: string; icon: string; pill: string; border: string; bar: string }> = {
  fight: { label: '在作对', icon: '✕', pill: 'bg-loss text-white', border: 'rgb(var(--loss))', bar: 'bg-loss' },
  wait: { label: '先别急', icon: '…', pill: 'bg-trim text-white', border: 'rgb(var(--trim))', bar: 'bg-trim' },
  hold: { label: '不动', icon: '●', pill: 'bg-neutral/60 text-ink-primary', border: 'rgb(var(--neutral))', bar: 'bg-neutral/50' },
  buy: { label: '可以买', icon: '✓', pill: 'bg-gain text-white', border: 'rgb(var(--gain))', bar: 'bg-gain' },
};
const READ_TEXT = { hawkish: '偏鹰（押更多加息）', dovish: '偏鸽（押更少加息）', inline: '符合预期' } as const;
const signed = (value: number | null, unit: string) => (value === null ? '—' : `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(unit === 'bp' ? 0 : 1)}${unit}`);

/** 美东今天（议息日按美东算） */
function todayInNewYork(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now);
}

function MeetingLine({ data, now }: { data: FedWatchData; now: Date }) {
  const { next, last } = meetingsAround(data.fomc, todayInNewYork(now));
  if (!next && !last) return null;
  const released = next ? fomcReleaseAt(next.end) <= now : false;
  const reaction = meetingReaction(data.mpt?.history, released ? next : last);
  const recent = released ? next : last && +now - +fomcReleaseAt(last.end) < 14 * 86_400_000 ? last : null;
  return (
    <div className="text-xs text-ink-secondary" data-fed-meeting>
      {next && !released && (
        <p>🏛 下次议息：<b className="text-ink-primary">北京时间 {beijingTime(fomcReleaseAt(next.end))}</b>{next.sep ? '（带点阵图）' : ''}。开完会 1–2 天内这里自动更新。</p>
      )}
      {recent && (
        <p>
          {released ? '🏛 刚开完会' : `🏛 上次会议（${recent.end.slice(5).replace('-', '/')}）`}：
          {reaction
            ? <>未来半年押注 {signed(reaction.before, 'bp')} → <b className="text-ink-primary">{signed(reaction.after, 'bp')}</b>，市场读成<b className={reaction.read === 'hawkish' ? 'text-loss' : reaction.read === 'dovish' ? 'text-gain' : 'text-ink-primary'}>{READ_TEXT[reaction.read]}</b>。</>
            : '会后数据还没出来（通常晚 1–2 天）。'}
        </p>
      )}
    </div>
  );
}

function CheckRow({ ok, label, value, extra = false }: { ok: boolean | null; label: string; value: string; extra?: boolean }) {
  const mark = ok === null ? '–' : ok ? '✓' : '✗';
  const cls = ok === null ? 'bg-neutral/40 text-ink-secondary' : ok ? 'bg-gain/15 text-gain' : 'bg-loss/15 text-loss';
  return (
    <li className="flex items-start gap-2 py-1">
      <span className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-black ${cls}`} aria-label={ok === null ? '没数据' : ok ? '是' : '否'}>{mark}</span>
      <span className="min-w-0 text-sm">
        <span className={extra ? 'text-ink-secondary' : 'font-semibold text-ink-primary'}>{label}</span>
        <span className="ml-1.5 text-xs text-ink-muted tabular-nums">{value}</span>
      </span>
    </li>
  );
}

function BuyVerdict({ point, label }: { point: BuyPoint; label: string }) {
  const alarmWait = point.smartAlarm && point.answer === 'wait';
  const alarmFight = point.smartAlarm && point.answer === 'fight';
  const meta = point.small ? { ...ANSWER_META.buy, label: '小额买' } : alarmWait ? { ...ANSWER_META.wait, label: '不准买' } : alarmFight ? { ...ANSWER_META.fight, label: '跑' } : ANSWER_META[point.answer];
  const text = buyText(point);
  const stats = point.small ? BUY_BACKTEST.buySmall : alarmWait ? BUY_BACKTEST.waitAlarm : alarmFight ? BUY_BACKTEST.fightAlarm : BUY_BACKTEST[point.answer];
  const c = point.checks;
  return (
    <div data-buy-answer={point.answer}>
      <p className="text-xs text-ink-muted">{label}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-lg font-black ${meta.pill} ${point.answer === 'fight' ? 'alert-pulse' : ''}`}>
          <span aria-hidden="true">{meta.icon}</span>{meta.label}
        </span>
        <span className="text-base font-bold text-ink-primary md:text-lg">{text.title}</span>
      </div>
      <p className="mt-1.5 text-xs text-ink-secondary">{text.why}</p>
      <p className="mt-2 rounded-xl bg-surface-overlay/70 px-3 py-2 text-sm font-semibold text-ink-primary">👉 {text.action}</p>
      <ul className="mt-2">
        <CheckRow ok={c.fallen} label="市场已经认输（3 个月内标普跌过 ≥ 10%）" value={`${point.troughDate && point.troughDate !== point.date && point.troughPct !== null ? `最深 ${signed(point.troughPct, '%')}（${point.troughDate.slice(5).replace('-', '/')}），` : ''}现在标普 ${signed(point.spxFromHigh, '%')}、纳指 ${signed(point.ndxFromHigh, '%')}`} />
        <CheckRow ok={c.noHikes} label="市场没在押加息" value={point.spreadBp === null ? '—' : `2 年期比政策利率 ${signed(point.spreadBp, 'bp')}（≈ ${(point.spreadBp / 25).toFixed(1)} 次）`} />
        <CheckRow ok={c.oilOk} label="油价没在涨" value={point.oil === null ? '—' : `WTI $${point.oil.toFixed(1)}，3 个月 ${signed(point.oilChangePct, '%')}`} />
        <CheckRow ok={c.inflOk} label="核心通胀没加速" value={point.coreYoy === null ? '—' : `核心 CPI 同比 ${point.coreYoy.toFixed(1)}%，近 3 个月年化 ${point.core3m?.toFixed(1)}%（${point.coreMonth}）`} />
        <CheckRow ok={c.jobsSoft} label="就业在变松（加分）" value={`失业率 ${point.unemployment ?? '—'}%，失业金申请比一年最低 ${signed(point.claimsRisePct, '%')}`} extra />
        <CheckRow ok={c.creditOk} label="金融没出事（高收益债利差 < 6%）" value={point.hySpread === null ? '—' : `${point.hySpread.toFixed(2)}%`} extra />
      </ul>
      {point.hawkCount > 0 && point.hawkRecent && (
        <p className="mt-1 text-xs text-ink-secondary" data-hawk-count={point.hawkCount}>
          🦅 这一轮美联储已经<b className="text-loss">第 {point.hawkCount} 次放鹰</b>（最近 {point.lastHawk?.date.slice(5).replace('-', '/')}，2 年期一周 +{Math.round(point.lastHawk?.jumpBp ?? 0)}bp）。
          历史上：{HAWK_TURN_BACKTEST.map((row) => `${row.label}之后 3 个月纳指 ${signed(row.fwd3m, '%')}、${row.downOdds}% 会跌`).join('；')}。
        </p>
      )}
      <p className="mt-1 text-[11px] text-ink-muted">
        2017 年以来同样是「{meta.label}」的日子，之后 3 个月纳指：中位数 <b className={stats.fwd3m < 0 ? 'text-loss' : 'text-gain'}>{signed(stats.fwd3m, '%')}</b>，
        {stats.downOdds}% 会跌，中途最大回撤中位数 {stats.worstDrop.toFixed(1)}%（所有日子：{signed(BUY_BACKTEST.all.fwd3m, '%')}，{BUY_BACKTEST.all.downOdds}% 会跌）。
        {point.answer === 'fight' && !alarmFight ? '其中在高位（离高点 < 5%）时更差：中位数 −6.3%、72% 会跌。' : ''}
        {alarmWait ? `改规则前这些日子大多算「小额买」；剩下的小额买日子：${signed(BUY_BACKTEST.buySmall.fwd3m, '%')}、${BUY_BACKTEST.buySmall.downOdds}% 会跌。` : ''}
      </p>
    </div>
  );
}

function BuyStrip({ points, selected, onSelect }: { points: BuyPoint[]; selected: string; onSelect: (date: string) => void }) {
  const marks = points
    .map((point, i) => ({ point, at: i / points.length }))
    .filter(({ point }, i) => i > 0 && point.date.slice(0, 7) !== points[i - 1].date.slice(0, 7) && Number(point.date.slice(5, 7)) % 2 === 1)
    .filter((mark, i, all) => (i === 0 ? mark.at > 0.04 : mark.at - all[i - 1].at > 0.1));
  return (
    <div>
      <div className="flex h-6 w-full overflow-hidden rounded-md" role="list" aria-label="每天的答案">
        {points.map((point) => (
          <button
            key={point.date}
            type="button"
            role="listitem"
            title={`${point.date} ${ANSWER_META[point.answer].label}`}
            aria-label={`${point.date} ${ANSWER_META[point.answer].label}`}
            onClick={() => onSelect(point.date)}
            className={`h-full min-w-0 flex-1 ${ANSWER_META[point.answer].bar} ${point.date === selected ? 'outline outline-2 -outline-offset-2 outline-ink-primary' : 'hover:opacity-70'}`}
          />
        ))}
      </div>
      <div className="relative mt-1 h-4 text-[10px] text-ink-muted">
        {marks.map(({ point, at }) => (
          <span key={point.date} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${at * 100}%` }}>{point.date.slice(2, 7).replace('-', '/')}</span>
        ))}
      </div>
      <p className="mt-1 flex flex-wrap gap-3 text-[11px] text-ink-secondary">
        {(['fight', 'wait', 'hold', 'buy'] as const).map((answer) => (
          <span key={answer} className="inline-flex items-center gap-1"><span className={`inline-block h-2.5 w-2.5 rounded-sm ${ANSWER_META[answer].bar}`} />{ANSWER_META[answer].label}</span>
        ))}
      </p>
    </div>
  );
}

const SMART_META: Record<SmartMoneyLevel, { label: string; icon: string; pill: string; border: string }> = {
  alarm: { label: '报警', icon: '🚨', pill: 'bg-loss text-white', border: 'rgb(var(--loss))' },
  watch: { label: '留意', icon: '⚠️', pill: 'bg-trim text-white', border: 'rgb(var(--trim))' },
  calm: { label: '平静', icon: '✅', pill: 'bg-gain text-white', border: 'rgb(var(--neutral))' },
};

const PIVOT_META: Record<PivotStage, { label: string; pill: string }> = {
  off: { label: '不在加息周期', pill: 'bg-neutral/60 text-ink-primary' },
  hiking: { label: '还没转鸽', pill: 'bg-neutral/60 text-ink-primary' },
  near: { label: '快转鸽', pill: 'bg-trim text-white' },
  pivot: { label: '转鸽确认', pill: 'bg-gain text-white' },
};

// 转鸽进度：2 年期要跌到哪里、还差多少（规则在 fedWatch.ts fedPivot）
function PivotProgress({ data }: { data: FedWatchData }) {
  const pivot = useMemo(() => fedPivot(data), [data]);
  if (!pivot) return null;
  const meta = PIVOT_META[pivot.stage];
  const recessionPivot = pivot.stage === 'pivot' && pivot.recession === 'recession';
  return (
    <div className="mt-3 rounded-xl border border-neutral/40 p-3" data-fed-pivot={pivot.stage}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-bold text-ink-primary">🕊 转鸽进度</span>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-black ${recessionPivot ? 'bg-loss text-white' : meta.pill}`}>{recessionPivot ? '衰退型转鸽' : meta.label}</span>
        <span className="text-xs text-ink-muted">2 年期 {pivot.y2.toFixed(2)}%（{pivot.asOf}）</span>
      </div>
      <p className="mt-1.5 text-sm font-semibold text-ink-primary">{pivot.title}</p>
      <p className="mt-1 text-xs text-ink-secondary">👉 {pivot.action}</p>
      {pivot.stage !== 'off' && (
        <ol className="mt-2 space-y-1">
          {pivot.steps.map((step, i) => {
            const gap = (pivot.y2 - step.y2Below) * 100;
            return (
              <li key={step.key} className="flex items-center gap-2 text-xs" data-pivot-step={step.key} data-reached={step.reached}>
                <span className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-black ${step.reached ? 'bg-gain text-white' : 'bg-neutral/40 text-ink-secondary'}`}>{step.reached ? '✓' : i + 1}</span>
                <span className="font-semibold text-ink-primary">{step.label}</span>
                <span className="tabular-nums text-ink-muted">2 年期 &lt; {step.y2Below.toFixed(2)}%{step.reached ? '' : `，还差 ${Math.ceil(gap)}bp`}</span>
              </li>
            );
          })}
        </ol>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer text-xs font-semibold text-ink-secondary">历史上：2 年期跌破政策利率以后</summary>
        <div className="mt-1 overflow-x-auto">
          <table className="w-full min-w-[30rem] text-xs tabular-nums">
            <thead><tr className="text-left text-ink-muted"><th className="py-1 pr-2 font-normal">周期</th><th className="pr-2 font-normal">跌破那天</th><th className="pr-2 font-normal">比第一次降息早</th><th className="pr-2 font-normal">之后一年纳指</th><th className="font-normal">说明</th></tr></thead>
            <tbody>
              {PIVOT_HISTORY.map((row) => (
                <tr key={row.cycle} className="border-t border-neutral/20">
                  <td className="py-1 pr-2">{row.cycle}</td>
                  <td className="pr-2">{row.date}</td>
                  <td className="pr-2">{row.leadDays} 天</td>
                  <td className={`pr-2 font-bold ${row.ndx12m < 0 ? 'text-loss' : 'text-gain'}`}>{signed(row.ndx12m, '%')}</td>
                  <td className="text-ink-secondary">{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-[11px] text-ink-muted">顺序总是：债券先转 → 美联储嘴上改口 → 真降息。第一次降息往往不是买点（2001、2007 年是衰退才降）。错的那次（2000 年）是泡沫破裂 + 衰退，所以转鸽确认时还要看衰退检查。只有 5 次，当参考，不当保证。</p>
        </div>
      </details>
    </div>
  );
}

// 聪明钱：2 年期 / 10 年期国债 vs 政策利率 + 这一轮放鹰时间表（2026-12-08 用户要求）。规则在 fedWatch.ts smartMoneyView。
function SmartMoneyCard({ data, view }: { data: FedWatchData; view: FedView }) {
  const sm = useMemo(() => smartMoneyView(data, view.buy?.smartAlarm ?? null), [data, view.buy]);
  if (!sm) return null;
  const lead = smartMoneyLead(sm);
  const meta = SMART_META[sm.level];
  const action = sm.level === 'alarm'
    ? (view.buy?.answer === 'fight'
      ? '跑：清掉 3 倍杠杆和期权，正股减仓，不准买入'
      : '不准买入：个股、指数、杠杆、期权、TQQQ 都不加。VIX ≥ 30 的恐慌期例外，只准小额买指数（QQQM / VOO）')
    : sm.level === 'watch' ? '接近报警线：照规则做，但别加杠杆' : '债券没在押大幅加息：照规则做';
  const hawks = sm.events.filter((event) => event.kind === 'hawk');
  return (
    <section className="elev-2 rounded-2xl border-2 bg-surface-raised p-3 md:p-5" style={{ borderColor: meta.border }} data-smart-money={sm.level}>
      <h2 className="text-base font-black text-ink-primary md:text-xl">聪明钱：债券在押什么？</h2>
      {lead && <p className="mt-2 rounded-xl bg-loss/10 px-3 py-2 text-sm font-bold text-ink-primary md:text-base" data-smart-lead>💡 {lead}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-base font-black ${meta.pill} ${sm.level === 'alarm' ? 'alert-pulse' : ''}`}><span aria-hidden="true">{meta.icon}</span>{meta.label}</span>
        <span className="text-sm font-bold text-ink-primary md:text-base">
          押加息 {sm.spreadBp === null ? '—' : `${Math.round(sm.spreadBp)}bp（约 ${(sm.spreadBp / 25).toFixed(1)} 次）`}
        </span>
        <span className="text-xs text-ink-muted">报警线 {BUY_RULES.alarmSpreadBp}bp · 回落到 {BUY_RULES.alarmExitBp}bp 以下解除</span>
      </div>
      <p className="mt-2 rounded-xl bg-surface-overlay/70 px-3 py-2 text-sm font-semibold text-ink-primary" data-smart-action>👉 {action}</p>
      <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
        <div className="rounded-lg bg-surface-overlay/60 p-2"><p className="text-ink-muted">2 年期</p><p className="text-base font-bold tabular-nums">{pct(sm.y2)}</p>{sm.y2Start !== null && <p className="text-[11px] text-ink-muted">这一轮起点 {pct(sm.y2Start)}</p>}</div>
        <div className="rounded-lg bg-surface-overlay/60 p-2"><p className="text-ink-muted">10 年期</p><p className="text-base font-bold tabular-nums">{pct(sm.y10)}</p>{sm.y10Start !== null && <p className="text-[11px] text-ink-muted">这一轮起点 {pct(sm.y10Start)}</p>}</div>
        <div className="rounded-lg bg-surface-overlay/60 p-2"><p className="text-ink-muted">政策利率</p><p className="text-base font-bold tabular-nums">{sm.lower === null || sm.upper === null ? '—' : `${sm.lower.toFixed(2)}–${sm.upper.toFixed(2)}%`}</p><p className="text-[11px] text-ink-muted">{sm.asOf}</p></div>
      </div>
      <PivotProgress data={data} />
      <div className="mt-3 h-48 md:h-56">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={sm.chart} margin={{ top: 14, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--chart-grid)" strokeOpacity={0.5} vertical={false} />
            <XAxis dataKey="date" tickFormatter={(d: string) => `${Number(d.slice(5, 7))}月`} minTickGap={28} tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} tickLine={false} axisLine={false} />
            <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} tickLine={false} axisLine={false} width={36} tickFormatter={(v: number) => v.toFixed(1)} />
            {hawks.map((event) => <ReferenceLine key={`h${event.date}`} x={event.date} stroke="var(--chart-axis)" strokeDasharray="2 3" label={{ value: `🦅${event.nth}`, position: 'top', fontSize: 10 }} />)}
            {sm.events.filter((event) => event.kind !== 'hawk').map((event) => <ReferenceLine key={`m${event.date}`} x={event.date} stroke="rgb(var(--loss))" strokeWidth={2} />)}
            <Tooltip formatter={(v) => (typeof v === 'number' ? `${v.toFixed(2)}%` : String(v))} contentStyle={{ fontSize: 12 }} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Line name="2 年期" dataKey="y2" stroke="var(--viz-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line name="10 年期" dataKey="y10" stroke="var(--viz-2)" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line name="政策利率上限" dataKey="upper" stroke="var(--viz-3)" strokeWidth={2} dot={false} type="stepAfter" isAnimationActive={false} />
            <Line name="政策利率下限" dataKey="lower" stroke="var(--viz-3)" strokeWidth={1} strokeDasharray="4 3" dot={false} type="stepAfter" isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="text-[11px] text-ink-muted">灰色虚线 🦅N = 第 N 次放鹰（2 年期一周涨 ≥ {BUY_RULES.hawkJumpBp}bp，市场突然多押加息）；红色实线 = 美联储真的动了利率。2 年期离政策利率越远，押的加息越多。</p>
      {sm.events.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <p className="text-xs font-semibold text-ink-secondary">这一轮的时间表</p>
          <table className="mt-1 w-full min-w-[30rem] text-xs tabular-nums" data-smart-timeline>
            <thead><tr className="text-left text-ink-muted"><th className="py-1 pr-2 font-normal">日期</th><th className="pr-2 font-normal">发生了什么</th><th className="pr-2 font-normal">2 年期</th><th className="pr-2 font-normal">10 年期</th><th className="font-normal">纳指离高点</th></tr></thead>
            <tbody>
              {sm.events.map((event) => (
                <tr key={`${event.kind}${event.date}`} className={`border-t border-neutral/20 ${event.kind === 'hawk' ? '' : 'font-bold text-loss'}`}>
                  <td className="py-1 pr-2">{event.date}</td>
                  <td className="pr-2">{event.kind === 'hawk' ? `🦅 第 ${event.nth} 次放鹰（一周 +${Math.round(event.moveBp)}bp）` : `🏛 美联储${event.kind === 'hike' ? '加息' : '降息'} ${Math.abs(event.moveBp)}bp`}</td>
                  <td className="pr-2">{pct(event.y2)}</td>
                  <td className="pr-2">{pct(event.y10)}</td>
                  <td>{event.ndxFromHigh === null ? '—' : signed(event.ndxFromHigh, '%')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <details className="mt-3 border-t border-neutral/30 pt-2">
        <summary className="cursor-pointer text-sm font-semibold text-ink-secondary">为什么是 75bp：回测</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[30rem] text-xs tabular-nums">
            <thead><tr className="text-left text-ink-muted"><th className="py-1 pr-2 font-normal">情况</th><th className="pr-2 font-normal">之后 3 个月纳指</th><th className="pr-2 font-normal">会跌</th><th className="pr-2 font-normal">6 个月里跌超 15%</th><th className="font-normal">1999 年起（近似）</th></tr></thead>
            <tbody>
              {SMART_MONEY_BACKTEST.map((row) => (
                <tr key={row.key} className="border-t border-neutral/20">
                  <td className="py-1 pr-2">{row.label}</td>
                  <td className={`pr-2 font-bold ${row.site.fwd3m < 0 ? 'text-loss' : 'text-gain'}`}>{signed(row.site.fwd3m, '%')}</td>
                  <td className="pr-2">{row.site.downOdds}%</td>
                  <td className="pr-2">{row.site.crash15}%</td>
                  <td className="text-ink-secondary">{signed(row.bill.fwd3m, '%')} · {row.bill.downOdds}% 会跌</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-[11px] text-ink-muted">2009–2026 每个交易日，按网站口径（2 年期 − 政策利率中值）；最后一列用 2 年期 − 3 个月国库券近似，从 1999 年算起。债券一动就清仓太早（3–9 月纳指还在涨），押到 75bp 以上才明显变差：就算标普已经跌过 10%，之后 3 个月还是多半在跌。当参考，不当保证。</p>
        </div>
      </details>
    </section>
  );
}

function BuyCard({ data }: { data: FedWatchData }) {
  const points = useMemo(() => buyHistory(data, '2026-01-01'), [data]);
  const [picked, setPicked] = useState<string | null>(null);
  const now = useMemo(() => new Date(), []);
  const current = points.at(-1);
  if (!current) return null;
  const pickedPoint = picked ? points.find((point) => point.date >= picked) ?? null : null;
  const outcome = pickedPoint ? buyOutcome(points, pickedPoint.date) : null;
  return (
    <section className="elev-2 rounded-2xl border-2 bg-surface-raised p-3 md:p-5" style={{ borderColor: ANSWER_META[current.answer].border }} data-fed-buy={current.answer}>
      <h2 className="text-base font-black text-ink-primary md:text-xl">现在买，是在跟美联储作对吗？</h2>
      <div className="mt-2"><BuyVerdict point={current} label={`${current.date} 收盘`} /></div>
      <div className="mt-3 space-y-1 border-t border-neutral/30 pt-2">
        <MeetingLine data={data} now={now} />
        <p className="text-xs font-semibold text-ink-secondary">市场不一定照预期走。涨的时候别上头，跌的时候别慌——按规则做，别被每天的涨跌带着走。</p>
      </div>
      <details className="mt-3 border-t border-neutral/30 pt-2">
        <summary className="cursor-pointer text-sm font-semibold text-ink-secondary">回看：那天系统会怎么说</summary>
        <div className="mt-2 flex justify-end">
          <label className="text-xs text-ink-secondary">
            选日期{' '}
            <input
              type="date"
              className="rounded border border-neutral/50 bg-surface-overlay px-1.5 py-0.5 text-ink-primary"
              min={points[0].date}
              max={current.date}
              value={pickedPoint?.date ?? ''}
              onChange={(event) => setPicked(event.target.value || null)}
            />
          </label>
        </div>
        <div className="mt-2"><BuyStrip points={points} selected={pickedPoint?.date ?? ''} onSelect={setPicked} /></div>
        {pickedPoint && outcome && (
          <div className="mt-3 rounded-xl border border-neutral/40 p-3" data-buy-picked={pickedPoint.date}>
            <BuyVerdict point={pickedPoint} label={`${pickedPoint.date} 那天`} />
            <p className="mt-2 text-xs text-ink-secondary">
              之后纳指实际：1 个月 <b className={(outcome.month1 ?? 0) < 0 ? 'text-loss' : 'text-gain'}>{signed(outcome.month1, '%')}</b>，
              3 个月 <b className={(outcome.month3 ?? 0) < 0 ? 'text-loss' : 'text-gain'}>{signed(outcome.month3, '%')}</b>，
              3 个月内最大回撤 <b className="text-loss">{signed(outcome.worstDrop, '%')}</b>{outcome.month3 === null ? '（还没过完 3 个月）' : ''}
            </p>
          </div>
        )}
        <p className="mt-2 text-[11px] text-ink-muted">
          规则：3 个月内标普没跌到过 {BUY_RULES.fallenPct}%、市场却押加息 ≥ {BUY_RULES.hikeSpreadBp}bp → 在作对（回落到 {BUY_RULES.hikeExitBp}bp 以下才解除）；
          标普现在还在 −{BUY_RULES.fallenPct}% 以下、油价在涨或核心通胀在加速 → 先别急；3 个月内跌到过 {BUY_RULES.fallenPct}% 的其他情况 → 可以买
          （反弹中但油价 / 通胀 / 加息押注还没退 → 只小额；押加息 ≥ {BUY_RULES.alarmSpreadBp}bp → 不准买，回落到 {BUY_RULES.alarmExitBp}bp 以下才解除）；其余不动。
          「放鹰」= 2 年期国债一周涨 ≥ {BUY_RULES.hawkJumpBp}bp。回测 2017–2026，当参考，不当保证。
        </p>
      </details>
    </section>
  );
}

function Stat({ label, value, sub, warn = false }: { label: string; value: string; sub: string; warn?: boolean }) {
  return (
    <div className="rounded-xl bg-surface-overlay/60 p-2">
      <p className="text-[11px] text-ink-secondary">{label}</p>
      <p className={`text-lg font-bold tabular-nums ${warn ? 'text-loss' : 'text-ink-primary'}`}>{value}</p>
      <p className="text-[10px] leading-snug text-ink-muted">{sub}</p>
    </div>
  );
}

const SHIFT_META: Record<ExpectationShift, { label: string; cls: string; stats: (typeof EXPECTATION_BACKTEST)[keyof typeof EXPECTATION_BACKTEST]; text: string }> = {
  dovish: { label: '▼ 变鸽', cls: 'bg-gain text-white', stats: EXPECTATION_BACKTEST.dovish, text: '市场押的加息变少了（比如原来押 50bp、现在押 25bp）——少掉的那部分就是利好，股价会先涨' },
  hawkish: { label: '▲ 变鹰', cls: 'bg-loss text-white', stats: EXPECTATION_BACKTEST.hawkish, text: '市场押的加息变多了——多出来的那部分股价还没完全消化' },
  steady: { label: '● 没大变', cls: 'bg-neutral/60 text-ink-primary', stats: EXPECTATION_BACKTEST.all, text: '这一个月市场押的没怎么变' },
};

const moves = (value: number | null) => (value == null ? '' : `≈ ${value >= 0 ? '+' : '−'}${Math.abs(value / 25).toFixed(1)} 次`);
const deltaClass = (value: number | null) => (value == null || Math.abs(value) < 5 ? 'text-ink-secondary' : value > 0 ? 'text-loss' : 'text-gain');

function ExpectationCard({ expectation }: { expectation: ExpectationView | null }) {
  const spans = useMemo(() => {
    const out: [string, string][] = [];
    const chart = expectation?.chart ?? [];
    chart.forEach((point, index) => {
      if (!point.topRisk) return;
      if (index > 0 && chart[index - 1].topRisk && out.length) out[out.length - 1][1] = point.date;
      else out.push([point.date, point.date]);
    });
    return out;
  }, [expectation]);
  if (!expectation) return null;
  const shift = SHIFT_META[expectation.shift];
  const e6 = expectation.horizons[1].now;
  const next = expectation.next;
  const nextShift = next && next.monthAgo != null ? next.now - next.monthAgo : null;
  const overlays = spans.map(([x1, x2]) => <ReferenceArea key={x1} x1={x1} x2={x2} fill="rgb(var(--loss))" fillOpacity={0.15} ifOverflow="extendDomain" />);
  return (
    <Card title="提前看：市场押的在怎么变" note={`股价里已经含着市场押的东西。接下来涨跌看「比押的多还是少」：押的加息变少（变鸽）→ 涨；变多（变鹰）→ 跌；在高位还押着加息 → 见顶风险。亚特兰大联储 ${expectation.date}（比交易日晚一天左右）。`}>
      <div data-fed-top-risk={expectation.topRisk}>
        {expectation.topRisk ? (
          <p className="alert-pulse rounded-xl bg-loss px-3 py-2 text-sm font-bold text-white">
            ⚠️ 见顶风险：纳指离一年高点只有 {Math.abs(expectation.ndxFromHigh ?? 0).toFixed(1)}%，市场还押 6 个月内再加 {e6?.toFixed(0)}bp（{moves(e6)}）。
            历史上同样情况 3 个月后中位数 {signedPct(EXPECTATION_BACKTEST.topRisk.fwd3m)}，{EXPECTATION_BACKTEST.topRisk.downOdds}% 下跌。
          </p>
        ) : (
          <p className="rounded-xl bg-surface-overlay/60 px-3 py-2 text-xs text-ink-secondary">
            见顶风险（纳指离一年高点 3% 以内 + 6 个月内还押 ≥ 25bp 加息）：<b className="text-ink-primary">没触发</b>——
            纳指离高点 {expectation.ndxFromHigh != null ? `${expectation.ndxFromHigh.toFixed(1)}%` : '—'}
            {(expectation.ndxFromHigh ?? -100) < -FED_RULES.nearHighPct ? '，不在高位' : ''}；6 个月押 {e6 != null ? `${e6 >= 0 ? '+' : ''}${e6.toFixed(0)}bp` : '—'}。
          </p>
        )}
      </div>
      {next && (
        <p className="mt-3 text-sm">
          <b>最近的季度窗口</b>（{next.start} 起 3 个月，覆盖接下来一两次议息）：现在押 <b className={next.now > 0 ? 'text-loss' : 'text-gain'}>{bp(next.now)}</b>（{moves(next.now)}），
          一周前 {bp(next.weekAgo)}，一个月前 {bp(next.monthAgo)}
          {nextShift != null && Math.abs(nextShift) >= 5 && <> → <b className={nextShift > 0 ? 'text-loss' : 'text-gain'}>{nextShift > 0 ? '多押了' : '少押了'} {Math.abs(nextShift).toFixed(0)}bp</b></>}
        </p>
      )}
      <div className="mt-3 grid grid-cols-3 gap-2">
        {expectation.horizons.map((h) => (
          <div key={h.months} className="rounded-xl bg-surface-overlay/60 p-2 tabular-nums">
            <p className="text-[11px] text-ink-secondary">{h.months} 个月内押</p>
            <p className={`text-lg font-bold ${h.now != null && h.now > 0 ? 'text-loss' : 'text-gain'}`}>{bp(h.now)}</p>
            <p className="text-[10px] text-ink-muted">{moves(h.now)}</p>
            <p className="mt-1 text-[11px]">一周 <b className={deltaClass(h.week)}>{bp(h.week)}</b> · 一个月 <b className={deltaClass(h.month)}>{bp(h.month)}</b></p>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${shift.cls}`} data-fed-shift={expectation.shift}>{shift.label}</span>
        <span className="text-sm font-semibold">{shift.text}</span>
      </div>
      <p className="mt-1 text-xs text-ink-secondary">
        {expectation.shift === 'steady' ? '所有日子' : `历史上一个月里 6 个月押注${expectation.shift === 'dovish' ? '少' : '多'} ≥ ${FED_RULES.shiftBp}bp 的日子`}（纳指，2023–2026）接下来 3 个月：
        中位数 <b className={shift.stats.fwd3m < 0 ? 'text-loss' : 'text-gain'}>{signedPct(shift.stats.fwd3m)}</b>，下跌概率 <b>{shift.stats.downOdds}%</b>。
      </p>
      <p className="mt-3 text-xs font-semibold text-ink-secondary">3 / 6 / 12 个月内押多少（bp，比当时政策利率；红底 = 见顶风险的日子）</p>
      <div className="h-44">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={expectation.chart} syncId="fed-expect" margin={{ top: 4, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--chart-grid)" strokeOpacity={0.5} vertical={false} />
            <XAxis dataKey="date" tickFormatter={(d: string) => `${Number(d.slice(5, 7))}月`} tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} tickLine={false} axisLine={false} minTickGap={28} />
            <YAxis tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} tickLine={false} axisLine={false} width={40} />
            <ReferenceLine y={0} stroke="var(--chart-axis)" strokeDasharray="4 4" />
            {overlays}
            <Tooltip formatter={(v) => (typeof v === 'number' ? `${v >= 0 ? '+' : ''}${v.toFixed(0)}bp` : String(v))} contentStyle={{ fontSize: 12 }} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Line name="3 个月" dataKey="e3" stroke="var(--viz-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line name="6 个月" dataKey="e6" stroke="var(--viz-2)" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line name="12 个月" dataKey="e12" stroke="var(--viz-3)" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-xs font-semibold text-ink-secondary">纳指 100</p>
      <div className="h-32">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={expectation.chart} syncId="fed-expect" margin={{ top: 4, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--chart-grid)" strokeOpacity={0.5} vertical={false} />
            <XAxis dataKey="date" tickFormatter={(d: string) => `${Number(d.slice(5, 7))}月`} tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} tickLine={false} axisLine={false} minTickGap={28} />
            <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} tickLine={false} axisLine={false} width={40} tickFormatter={(v: number) => `${(v / 1000).toFixed(0)}k`} />
            {overlays}
            <Tooltip formatter={(v) => (typeof v === 'number' ? v.toFixed(0) : String(v))} contentStyle={{ fontSize: 12 }} />
            <Line name="纳指 100" dataKey="ndx" stroke="var(--viz-1)" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

function PricingCard({ view }: { view: FedView }) {
  const pricing = view.pricing;
  if (!pricing) return <Card title="市场押注（亚特兰大联储）"><p className="text-xs text-ink-muted">暂时取不到。</p></Card>;
  const chart = pricing.rows.map((row) => ({
    label: quarter(row.start).replace(' 年 ', '/').replace(' 月起', ''),
    today: row.mean / 100,
    weekAgo: row.weekAgoMean != null ? row.weekAgoMean / 100 : null,
    monthAgo: row.monthAgoMean != null ? row.monthAgoMean / 100 : null,
  }));
  return (
    <Card title="市场押注：接下来每个季度的利率" note={`亚特兰大联储 Market Probability Tracker（CME 3 个月 SOFR 期权推算），${pricing.date}。虚线是现在的政策利率中值。`}>
      {pricing.peak && (
        <p className="mb-2 text-sm font-semibold">
          市场押到 {quarter(pricing.peak.start)}那个季度最高 <b className={pricing.peak.moves > 0 ? 'text-loss' : 'text-gain'}>{(pricing.peak.mean / 100).toFixed(2)}%</b>，
          比现在{pricing.peak.moves >= 0 ? '再加' : '降'} <b>{Math.abs(pricing.peak.moves).toFixed(1)}</b> 次（每次 25bp）
          {pricing.oneYearChangeBp != null && <>；一年后那个季度，一个月里押的利率 <b className={pricing.oneYearChangeBp > 0 ? 'text-loss' : 'text-gain'}>{bp(pricing.oneYearChangeBp)}</b></>}
        </p>
      )}
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chart} margin={{ top: 6, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--chart-grid)" strokeOpacity={0.5} vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} tickLine={false} axisLine={false} interval="preserveStartEnd" />
            <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => `${v.toFixed(1)}%`} />
            <Tooltip formatter={(v) => (typeof v === 'number' ? `${v.toFixed(2)}%` : String(v))} contentStyle={{ fontSize: 12 }} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <ReferenceLine y={pricing.targetMidBp / 100} stroke="var(--chart-axis)" strokeDasharray="4 4" />
            <Line name="今天" dataKey="today" stroke="var(--viz-1)" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
            <Line name="一周前" dataKey="weekAgo" stroke="var(--viz-2)" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
            <Line name="一个月前" dataKey="monthAgo" stroke="var(--viz-3)" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[30rem] text-xs tabular-nums">
          <thead className="text-left text-ink-secondary">
            <tr><th className="py-1 font-medium">季度</th><th className="font-medium">押的利率</th><th className="font-medium">比现在</th><th className="font-medium">降息概率</th><th className="font-medium">加息概率</th><th className="font-medium">一个月前押</th></tr>
          </thead>
          <tbody>
            {pricing.rows.map((row) => (
              <tr key={row.start} className="border-t border-neutral/30">
                <td className="py-1">{quarter(row.start)}</td>
                <td className="font-semibold">{(row.mean / 100).toFixed(2)}%</td>
                <td className={row.vsNowBp > 0 ? 'text-loss' : 'text-gain'}>{bp(row.vsNowBp)}（{row.moves >= 0 ? '+' : ''}{row.moves.toFixed(1)} 次）</td>
                <td>{row.cut != null ? `${row.cut.toFixed(0)}%` : '—'}</td>
                <td className={(row.hike ?? 0) >= 50 ? 'font-semibold text-loss' : ''}>{row.hike != null ? `${row.hike.toFixed(0)}%` : '—'}</td>
                <td className="text-ink-secondary">{row.monthAgoMean != null ? `${(row.monthAgoMean / 100).toFixed(2)}%` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

const REPLAY_START = '2026-01-01';

function ReplayCard({ view, data }: { view: FedView; data: FedWatchData }) {
  const { spx, rates, oil, strongSpans, moves, domain, ticks } = useMemo(() => {
    const since = <T extends [string, number]>(rows: T[] | undefined) => (rows ?? []).filter(([date]) => date >= REPLAY_START);
    const spx = since(data.series.SP500).map(([date, value]) => ({ t: ts(date), v: value }));
    const oil = since(data.series.DCOILWTICO).map(([date, value]) => ({ t: ts(date), v: value }));
    const history = view.history.filter((point) => point.date >= REPLAY_START);
    const rates = history.map((point) => ({ t: ts(point.date), y2: point.y2, upper: point.upper, lower: point.lower }));
    const strongSpans: [number, number][] = [];
    for (const point of history) {
      const t = ts(point.date);
      const last = strongSpans[strongSpans.length - 1];
      if (point.light !== 'strong') continue;
      if (last && t - last[1] <= 5 * 86_400_000) last[1] = t;
      else strongSpans.push([t, t]);
    }
    const moves: { t: number; label: string }[] = [];
    const upper = data.series.DFEDTARU ?? [];
    for (let i = 1; i < upper.length; i += 1) {
      if (upper[i][0] < REPLAY_START || upper[i][1] === upper[i - 1][1]) continue;
      const diff = Math.round((upper[i][1] - upper[i - 1][1]) * 100);
      moves.push({ t: ts(upper[i][0]), label: `${diff > 0 ? '加息' : '降息'} ${Math.abs(diff)}bp` });
    }
    const all = [...spx, ...rates, ...oil].map((row) => row.t);
    const domain: [number, number] = all.length ? [Math.min(...all), Math.max(...all)] : [0, 1];
    // 每月 1 号一个刻度（自动刻度会在同一个月出两次）
    const ticks: number[] = [];
    const cursor = new Date(domain[0]);
    cursor.setUTCDate(1);
    for (cursor.setUTCMonth(cursor.getUTCMonth() + (cursor.getTime() < domain[0] ? 1 : 0)); cursor.getTime() <= domain[1]; cursor.setUTCMonth(cursor.getUTCMonth() + 1)) ticks.push(cursor.getTime());
    return { spx, rates, oil, strongSpans, moves, domain, ticks };
  }, [data, view.history]);

  const xAxis = (
    <XAxis type="number" dataKey="t" domain={domain} scale="time" ticks={ticks} interval={0} tickFormatter={monthTick} tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} tickLine={false} axisLine={false} />
  );
  const overlays = (
    <>
      {strongSpans.map(([x1, x2]) => <ReferenceArea key={x1} x1={x1} x2={x2 + 86_400_000} fill="rgb(var(--loss))" fillOpacity={0.12} ifOverflow="extendDomain" />)}
      {moves.map((move) => <ReferenceLine key={move.t} x={move.t} stroke="rgb(var(--loss))" strokeDasharray="3 3" />)}
    </>
  );
  const tooltip = (unit: string) => (
    <Tooltip labelFormatter={(t) => dayLabel(Number(t))} formatter={(v) => (typeof v === 'number' ? `${unit === '$' ? '$' : ''}${v.toFixed(unit === '%' ? 2 : 0)}${unit === '%' ? '%' : ''}` : String(v))} contentStyle={{ fontSize: 12 }} />
  );
  const chartBox = 'h-36 md:h-40';
  return (
    <Card title="2026 回放：利率预期、股市、油价" note="三张图同一条时间轴（指着一张，三张一起显示）。红色底色 = 强逆风的日子；红虚线 = 美联储真的动了利率。">
      <div className="mb-2 flex flex-wrap gap-2 text-[11px]">
        {moves.map((move) => <span key={move.t} className="rounded bg-loss/10 px-1.5 py-0.5 font-semibold text-loss">{dayLabel(move.t)} {move.label}</span>)}
        {strongSpans.map(([x1, x2]) => <span key={x1} className="rounded bg-loss/10 px-1.5 py-0.5 text-loss">强逆风 {dayLabel(x1)}–{dayLabel(x2)}</span>)}
      </div>
      <p className="text-xs font-semibold text-ink-secondary">标普 500</p>
      <div className={chartBox}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={spx} syncId="fed-replay" syncMethod="value" margin={{ top: 4, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--chart-grid)" strokeOpacity={0.5} vertical={false} />
            {xAxis}
            <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} tickLine={false} axisLine={false} width={44} />
            {overlays}
            {tooltip('')}
            <Line name="标普 500" dataKey="v" stroke="var(--viz-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-xs font-semibold text-ink-secondary">2 年期国债 vs 政策利率区间（%）</p>
      <div className={chartBox}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rates} syncId="fed-replay" syncMethod="value" margin={{ top: 4, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--chart-grid)" strokeOpacity={0.5} vertical={false} />
            {xAxis}
            <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => v.toFixed(1)} />
            {overlays}
            {tooltip('%')}
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Line name="2 年期" dataKey="y2" stroke="var(--viz-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line name="政策利率上限" dataKey="upper" stroke="var(--viz-2)" strokeWidth={2} dot={false} type="stepAfter" isAnimationActive={false} />
            <Line name="政策利率下限" dataKey="lower" stroke="var(--viz-3)" strokeWidth={2} dot={false} type="stepAfter" isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 text-xs font-semibold text-ink-secondary">WTI 原油（$/桶）</p>
      <div className={chartBox}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={oil} syncId="fed-replay" syncMethod="value" margin={{ top: 4, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--chart-grid)" strokeOpacity={0.5} vertical={false} />
            {xAxis}
            <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} tickLine={false} axisLine={false} width={44} />
            {overlays}
            {tooltip('$')}
            <Line name="WTI" dataKey="v" stroke="var(--viz-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

const RECESSION_META = {
  calm: { label: '平稳', tone: 'gain', icon: '●' },
  watch: { label: '留意', tone: 'trim', icon: '▲' },
  recession: { label: '衰退信号', tone: 'loss', icon: '▲▲' },
} as const;

const CUT_TEXT: Record<FedView['cutKind'], string> = {
  none: '市场现在押的是加息，不是降息。就业还紧，美联储有底气继续加。',
  preventive: '市场在押降息，而且就业、信用都还稳——像 1995、1998、2019、2024 的预防型降息，历史上股市继续涨。',
  unclear: '市场在押降息，但就业或信用已经开始变差——分不清是预防型还是衰退型，分档阶梯拉开慢慢买。',
  recession: '衰退型降息：降息是因为经济在塌（像 2001、2007–08），降息了股市还在跌。别把第一次降息当底。',
};

function RecessionCard({ view }: { view: FedView }) {
  const check = view.recession;
  const meta = RECESSION_META[check.level];
  return (
    <Card title="降息类型：预防型还是衰退型" note="降息不一定是好事。看就业和信用：经济还行时的降息股市涨，经济塌了才降息股市照跌。">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${TONE_CLASS[meta.tone]}`}><span aria-hidden="true">{meta.icon}</span>经济：{meta.label}</span>
      </div>
      <p className="mt-2 text-sm font-semibold">{CUT_TEXT[view.cutKind]}</p>
      <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat label="失业率" value={pct(check.unemployment, 1)} sub="越低越紧" />
        <Stat label="萨姆规则" value={check.sahm == null ? '—' : check.sahm.toFixed(2)} sub={`≥ ${FED_RULES.sahm.recession} 历史上就是衰退开始`} warn={(check.sahm ?? 0) >= FED_RULES.sahm.watch} />
        <Stat label="失业金申请（4 周均）" value={check.claims4w == null ? '—' : `${(check.claims4w / 1000).toFixed(0)}k`} sub={check.claimsRisePct == null ? '' : `比一年最低 ${signedPct(check.claimsRisePct)}`} warn={(check.claimsRisePct ?? 0) >= FED_RULES.claimsRisePct.watch} />
        <Stat label="高收益债利差" value={pct(check.hySpread)} sub={check.hyChange3m == null ? '' : `3 个月 ${check.hyChange3m >= 0 ? '+' : ''}${check.hyChange3m.toFixed(2)} 个百分点`} warn={(check.hySpread ?? 0) >= FED_RULES.hySpread.watch} />
      </div>
      {check.reasons.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-ink-secondary">{check.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>}
    </Card>
  );
}

function InflationCard({ view }: { view: FedView }) {
  const oil = view.oil;
  return (
    <Card title="通胀拆解：这次是谁在推 CPI" note="美联储加不加息，看通胀和就业。通胀从哪来决定它能不能自己下来：能源来得快去得也快，工资和房租粘得多。">
      <p className="mb-2 text-sm font-semibold">
        {view.drivers.length ? <>现在在推通胀的：<b className="text-loss">{view.drivers.join('、')}</b></> : '没有哪一项明显超标'}
      </p>
      <table className="w-full text-xs tabular-nums">
        <thead className="text-left text-ink-secondary">
          <tr><th className="py-1 font-medium">项目</th><th className="font-medium">同比</th><th className="font-medium">3 个月前</th><th className="font-medium">月份</th></tr>
        </thead>
        <tbody>
          {view.inflation.map((row) => {
            const up = row.yoy != null && row.yoyPrev3m != null && row.yoy > row.yoyPrev3m + 0.05;
            const down = row.yoy != null && row.yoyPrev3m != null && row.yoy < row.yoyPrev3m - 0.05;
            return (
              <tr key={row.key} className="border-t border-neutral/30">
                <td className="py-1">{row.label}{row.pushing && <span className="ml-1.5 rounded bg-loss px-1 text-[10px] font-bold text-white">在推</span>}</td>
                <td className={`font-semibold ${row.pushing ? 'text-loss' : ''}`}>{pct(row.yoy, 1)} {up ? '↑' : down ? '↓' : ''}</td>
                <td className="text-ink-secondary">{pct(row.yoyPrev3m, 1)}</td>
                <td className="text-ink-muted">{row.month ?? '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {oil && (
        <p className="mt-3 rounded-xl bg-surface-overlay/60 p-2 text-xs leading-relaxed">
          油价现在 <b>${oil.price.toFixed(1)}</b>（{oil.date}），去年同月均价 {oil.yearAgo != null ? `$${oil.yearAgo.toFixed(1)}` : '—'}，同比 <b>{oil.yoyPct != null ? signedPct(oil.yoyPct) : '—'}</b>。
          {oil.turnsNegative
            ? <> 如果守在这个价，<b>{oil.turnsNegative.replace('-', ' 年 ')} 月</b>起油价同比会变成负数（去年那时候贵），总 CPI 会跟着往下掉——那时候要看市场是不是不再押加息。</>
            : oil.yoyPct != null && oil.yoyPct <= 0 ? ' 已经比去年便宜，油价在帮通胀往下走。' : ''}
        </p>
      )}
    </Card>
  );
}

function RulesCard() {
  const order: RateLight[] = ['strong', 'headwind', 'neutral', 'tailwind'];
  return (
    <details className="elev-2 rounded-2xl border border-neutral/40 bg-surface-raised p-3 md:p-5">
      <summary className="cursor-pointer text-sm font-semibold md:text-base">规则和回测（点开）</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-ink-secondary">
        <li><b>强逆风</b>：2 年期比政策利率中值高 ≥ {FED_RULES.headwindSpreadBp}bp（在押加息），<b>而且</b>一个月内上升 ≥ {FED_RULES.strongChangeBp}bp（押得越来越多）。触发后至少亮 {FED_RULES.strongHoldDays} 个交易日。</li>
        <li><b>逆风</b>：只满足「高 ≥ {FED_RULES.headwindSpreadBp}bp」。<b>顺风</b>：低 ≥ {Math.abs(FED_RULES.tailwindSpreadBp)}bp（在押降息）。其余是中性。</li>
        <li>这是<b>减速器，不是卖出扳机</b>：第 0、1 档本来就不加杠杆，强逆风时提示减手里的 3 倍和期权；第 2 档以上（恐慌）照分档阶梯分批买，不看加息。</li>
        <li>为什么要两个条件一起：只看「押加息」或只看「一个月改了多少」都不准——2023–2024 年 2 年期也常常一个月涨 30bp 以上，但那时市场在押降息，纳指照涨。</li>
      </ul>
      <table className="mt-3 w-full text-xs tabular-nums">
        <thead className="text-left text-ink-secondary">
          <tr><th className="py-1 font-medium">灯</th><th className="font-medium">天数</th><th className="font-medium">3 个月后中位数</th><th className="font-medium">下跌概率</th><th className="font-medium">中途最大回撤</th></tr>
        </thead>
        <tbody>
          {order.map((light) => {
            const row = FED_BACKTEST[light];
            return (
              <tr key={light} className="border-t border-neutral/30">
                <td className="py-1"><LightPill light={light} /></td>
                <td>{row.days}</td>
                <td className={row.fwd3m < 0 ? 'font-semibold text-loss' : 'text-gain'}>{signedPct(row.fwd3m)}</td>
                <td>{row.downOdds}%</td>
                <td className="text-loss">{row.worstDrop.toFixed(1)}%</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-4 text-xs font-semibold">「提前看」的回测（亚特兰大联储押注 × 纳指 100，2023-03 到 2026-09，往后 3 个月）</p>
      <table className="mt-1 w-full text-xs tabular-nums">
        <thead className="text-left text-ink-secondary">
          <tr><th className="py-1 font-medium">情况</th><th className="font-medium">天数</th><th className="font-medium">3 个月后中位数</th><th className="font-medium">下跌概率</th><th className="font-medium">中途最大回撤</th></tr>
        </thead>
        <tbody>
          {([
            ['所有日子', EXPECTATION_BACKTEST.all],
            ['见顶风险：高位 + 6 个月内还押 ≥ 25bp 加息', EXPECTATION_BACKTEST.topRisk],
            ['高位 + 押降息', EXPECTATION_BACKTEST.nearHighCuts],
            ['变鸽：6 个月押注一个月少 ≥ 20bp', EXPECTATION_BACKTEST.dovish],
            ['变鹰：6 个月押注一个月多 ≥ 20bp', EXPECTATION_BACKTEST.hawkish],
          ] as const).map(([label, row]) => (
            <tr key={label} className="border-t border-neutral/30">
              <td className="py-1">{label}</td>
              <td>{row.days}</td>
              <td className={row.fwd3m < 0 ? 'font-semibold text-loss' : 'text-gain'}>{signedPct(row.fwd3m)}</td>
              <td>{row.downOdds}%</td>
              <td className="text-loss">{row.worstDrop.toFixed(1)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[11px] text-ink-muted">见顶风险只出现过 4 次：2023-06-29、2026-06-18、2026-08-12、2026-09-21，之后半年内纳指最低分别回撤 −5.6%、−17.7%、−15.8%、−17.9%。样本只有 3 年多、两轮加息，次数很少。</p>
      <p className="mt-2 text-[11px] text-ink-muted">纳指 100，2017-02 到 2026-09 每个交易日，往后 63 个交易日。中位数不是保证；样本里强逆风主要来自 2022 年和 2026 年。数据：FRED（圣路易斯联储）、亚特兰大联储，服务器每 6 小时更新。仅供参考，不构成投资建议。</p>
    </details>
  );
}

export function FedPage({ view, data, loading, error }: {
  view: FedView | null;
  data: FedWatchData | null;
  loading: boolean;
  error: string;
}) {
  if (!view || !data) {
    return <section className="rounded-2xl border border-neutral/40 bg-surface-raised p-5 text-sm text-ink-secondary">{loading ? '美联储数据读取中…' : `美联储数据${error || '暂时取不到'}，稍后再看。`}</section>;
  }
  return (
    <section className="space-y-3 md:space-y-5" data-fed-page>
      <BuyCard data={data} />
      <SmartMoneyCard data={data} view={view} />
      <HawkDoveSection />
      <CatalystCard data={data} today={todayInNewYork(new Date())} />
      <details className="group rounded-2xl border border-neutral/40 bg-surface-raised/60 p-3 md:p-4" data-fed-details>
        <summary className="cursor-pointer text-sm font-semibold text-ink-secondary">详细数据（利率灯、市场押注、通胀、就业、回放、规则）——想看再点开</summary>
        <div className="mt-3 space-y-3 md:space-y-5">
          <RateHero view={view} />
          <ExpectationCard expectation={view.expectation} />
          <div className="grid gap-3 md:gap-5 lg:grid-cols-2">
            <RecessionCard view={view} />
            <InflationCard view={view} />
          </div>
          <PricingCard view={view} />
          <ReplayCard view={view} data={data} />
          <RulesCard />
        </div>
      </details>
      {data.errors.length > 0 && <p className="text-[11px] text-trim">部分数据这次没取到，用的是上一份：{data.errors.join('；')}</p>}
    </section>
  );
}
