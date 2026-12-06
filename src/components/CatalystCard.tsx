// 契机日历卡片：接下来 60 天哪几天会晃（议息、大公司财报、大选），每件事前面是「涨上来了 / 已经跌过 / 平常」。
// 规则和回测在 src/catalysts.ts：事件前涨没涨不决定事件后的方向，所以这里只提醒「别追、别一把押满」，不喊跑也不喊上。
import { useMemo } from 'react';
import {
  EARNINGS_BACKTEST, FOMC_EVENT_BACKTEST, RUN_STATE_META, eventRunUp, pastReactions, upcomingCatalysts,
  type CatalystEvent, type RunState, type RunUp,
} from '../catalysts';
import type { FedWatchData } from '../fedWatch';

const DETAIL_DAYS = 60;
const STATE_CLASS: Record<RunState, string> = {
  hot: 'bg-trim/15 text-trim',
  beaten: 'bg-gain/10 text-gain',
  normal: 'bg-neutral/40 text-ink-secondary',
};
const KIND_ICON: Record<CatalystEvent['kind'], string> = { fomc: '🏛', earnings: '📊', election: '🗳' };

const signed = (value: number) => `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(1)}%`;
const weekday = (date: string) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', weekday: 'short' }).format(new Date(`${date}T12:00:00Z`));
const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const daysUntil = (today: string, date: string) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);

function whenText(event: CatalystEvent, today: string): string {
  if (event.overdue) return '按去年同期该出了，多半就这几天';
  const days = daysUntil(today, event.date);
  return days === 0 ? '今天' : days === 1 ? '明天' : `${days} 天后`;
}

/** 每种状态怎么做 + 历史上这种情况事件后怎么走（只列这次出现的状态） */
function StateGuide({ states }: { states: RunState[] }) {
  const order: RunState[] = ['hot', 'beaten', 'normal'];
  return (
    <ul className="mt-2 space-y-1.5 rounded-xl bg-surface-overlay/60 p-2" data-catalyst-guide>
      {order.filter((state) => states.includes(state)).map((state) => {
        const e = EARNINGS_BACKTEST[state];
        const f = FOMC_EVENT_BACKTEST[state];
        return (
          <li key={state} className="text-xs">
            <span className={`mr-1.5 rounded-full px-2 py-0.5 font-bold ${STATE_CLASS[state]}`}>{RUN_STATE_META[state].label}</span>
            <span className="text-ink-secondary">👉 {RUN_STATE_META[state].advice}</span>
            <span className="mt-0.5 block text-[11px] text-ink-muted">
              历史上：财报 {e.n} 次，次日跌超 5% 占 {e.bigDropOdds}%、1 个月后中位 {signed(e.month1)}、{e.downOdds}% 是跌的；
              议息 {f.n} 次，会后 1 个月纳指中位 {signed(f.month1)}、{f.downOdds}% 是跌的
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function EventRow({ event, data, today, run }: { event: CatalystEvent; data: FedWatchData; today: string; run: RunUp | null }) {
  const past = event.kind === 'earnings' && event.symbol ? pastReactions(data.earnings?.[event.symbol]) : [];
  return (
    <li className="py-1.5" data-catalyst={`${event.kind}:${event.symbol ?? ''}:${event.date}`}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="w-[4.5rem] shrink-0 text-sm font-bold tabular-nums text-ink-primary">{md(event.date)} {weekday(event.date)}</span>
        <span className="text-sm font-semibold text-ink-primary">{KIND_ICON[event.kind]} {event.title}</span>
        {event.estimated && <span className="rounded bg-neutral/40 px-1 text-[10px] text-ink-secondary" title="公司还没公布，按去年同一季的日子推的">估</span>}
        <span className="text-xs text-ink-muted">{whenText(event, today)}{event.releaseText ? ` · ${event.releaseText}` : ''}</span>
      </div>
      {run && (
        <div className="mt-1 pl-0 md:pl-[5rem]">
          <p className="text-xs">
            <span className={`mr-1.5 rounded-full px-2 py-0.5 font-bold ${STATE_CLASS[run.state]}`}>{RUN_STATE_META[run.state].label}</span>
            <span className="tabular-nums text-ink-muted">{event.kind === 'earnings' ? '' : '看纳指：'}近 1 月 {signed(run.run1m)} · 离一年高点 {signed(run.fromHigh)}</span>
          </p>
          {past.length > 0 && (
            <p className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-ink-muted">
              它过去 {past.length} 次财报次日：
              {past.map((row) => (
                <span key={row.date} className={`rounded px-1 tabular-nums ${row.nextDay <= -5 ? 'bg-loss/15 font-bold text-loss' : row.nextDay < 0 ? 'text-loss' : 'text-gain'}`} title={`${row.date}：财报前一个月 ${signed(row.run1m)}`}>
                  {signed(row.nextDay)}
                </span>
              ))}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function YearGrid({ events }: { events: CatalystEvent[] }) {
  const months = new Map<string, CatalystEvent[]>();
  for (const event of events) {
    const key = event.date.slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), event]);
  }
  return (
    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
      {[...months.entries()].map(([month, list]) => (
        <div key={month} className="rounded-xl bg-surface-overlay/60 p-2">
          <p className="text-xs font-bold text-ink-secondary">{month.slice(0, 4)} 年 {Number(month.slice(5))} 月</p>
          <ul className="mt-1 space-y-0.5 text-[11px]">
            {list.map((event) => (
              <li key={`${event.kind}-${event.symbol}-${event.date}`} className={event.kind === 'earnings' ? 'text-ink-secondary' : 'font-semibold text-ink-primary'}>
                <span className="tabular-nums">{md(event.date)}</span> {KIND_ICON[event.kind]} {event.title.replace('财报', '')}{event.estimated ? '（估）' : ''}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function CatalystCard({ data, today }: { data: FedWatchData; today: string }) {
  const events = useMemo(() => upcomingCatalysts(data, today), [data, today]);
  const soon = useMemo(() => events.filter((event) => daysUntil(today, event.date) <= DETAIL_DAYS), [events, today]);
  const runs = useMemo(() => new Map(soon.map((event) => [event, eventRunUp(data, event, today)])), [soon, data, today]);
  if (!events.length) return null;
  const all = EARNINGS_BACKTEST.all;
  return (
    <section className="elev-2 rounded-2xl border border-neutral/40 bg-surface-raised p-3 md:p-5" data-catalyst-card>
      <h2 className="text-base font-black text-ink-primary md:text-lg">契机日历：接下来哪几天会晃？</h2>
      <p className="mt-1 text-xs font-semibold text-ink-secondary">
        事件不决定涨跌方向，只会放大波动：大公司财报第二天约 {all.bigDropOdds}% 的机会跌超 5%。
        所以事件前别满仓押一个方向，买卖都分 2–3 次。要不要买，看上面那张卡。
      </p>
      {soon.length > 0
        ? <ul className="mt-2 divide-y divide-neutral/30">{soon.map((event) => <EventRow key={`${event.kind}-${event.symbol}-${event.date}`} event={event} data={data} today={today} run={runs.get(event) ?? null} />)}</ul>
        : <p className="mt-2 text-sm text-ink-secondary">接下来 {DETAIL_DAYS} 天没有大事件。</p>}
      {runs.size > 0 && <StateGuide states={[...runs.values()].flatMap((run) => (run ? [run.state] : []))} />}
      <details className="mt-2 border-t border-neutral/30 pt-2">
        <summary className="cursor-pointer text-sm font-semibold text-ink-secondary">未来一年全部事件（按月）</summary>
        <YearGrid events={events} />
      </details>
      <p className="mt-2 text-[11px] text-ink-muted">
        「涨上来了 / 已经跌过」按今天的收盘算，每天会变；离事件越近越准。财报日都是按去年同一季推的（标「估」），实际可能差几天。
        回测：财报 = 18 家大科技 / 半导体 2017–2026 共 {all.n} 次；议息 = 2021–2026 共 {FOMC_EVENT_BACKTEST.all.n} 次。当参考，不当保证。
      </p>
    </section>
  );
}
