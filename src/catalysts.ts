// 契机日历（2026-12-06 和用户讨论后定的）：把接下来会让市场「有理由大跌」的日子列出来——
// 议息会议、大公司财报、美国大选——每天按当时的价格看一眼：事件前是涨上来了、跌过了，还是平常。
//
// 用户原来的想法是「事件前涨多了就先跑，跌完了就参与」。回测不支持这个方向（数字在下面的 *_BACKTEST）：
//   · 财报（18 家大科技 / 半导体，2017-12 ~ 2026-11，500 次）：事件前涨没涨，事件后都是一半涨一半跌，
//     涨上来的那组反而略好；稳定的只有「会晃」——次日跌超 5% 的机会约 1/4，一个月内中途回撤中位 −6%。
//   · 议息会议（2021-01 ~ 2026-10，47 次）：会前涨多了、贴着高点的那组会后略差，但只有 9 次，接近抛硬币。
// 所以这里不说「跑」或「上」，只说：涨上来了别追、跌过了也别一把买满、事件前别押满方向。
// 要不要买，交给美联储页上面「是不是在跟美联储作对」（那条规则回测有明显效果）。
import { beijingTime, fomcReleaseAt, type FedWatchData, type FredSeries } from './fedWatch';

export interface EarningsCompany {
  name: string;
  /** 过去的财报日（SEC 8-K 2.02 提交日），从旧到新 */
  dates: string[];
  /** 近两年复权日收盘 */
  closes: FredSeries;
}

export type CatalystKind = 'fomc' | 'earnings' | 'election';

export interface CatalystEvent {
  date: string;
  kind: CatalystKind;
  title: string;
  /** 财报是哪家；议息 / 大选看纳指 */
  symbol: string | null;
  /** 财报日是按去年同期推的（公司还没公布） */
  estimated: boolean;
  /** 按去年同期早该出了、还没看到：多半就这几天 */
  overdue: boolean;
  /** 议息会议带点阵图 */
  sep: boolean;
  /** 议息会议：北京时间几点公布 */
  releaseText: string | null;
}

export const CATALYST_RULES = {
  /** 一个月 = 21 个交易日 */
  runWindow: 21,
  /** 个股：前一个月涨 ≥ 10% 且离一年高点不到 3% = 涨上来了；离高点 ≥ 20% 或前一个月跌 ≥ 10% = 跌过了 */
  stock: { hotRunPct: 10, nearHighPct: 3, beatenHighPct: 20, beatenRunPct: 10 },
  /** 纳指（议息、大选）：前一个月涨 ≥ 5% 且离高点不到 3% = 涨上来了；离高点 ≥ 10% = 跌过了 */
  index: { hotRunPct: 5, nearHighPct: 3, beatenHighPct: 10, beatenRunPct: 100 },
  /** 估下次财报：去年同季 + 364 天（同一个星期几）；早该出却还没出，超过这么多天就不显示 */
  overdueDays: 10,
} as const;

export type RunState = 'hot' | 'beaten' | 'normal';

/** 回测：财报（次日 = 财报日收盘 → 下一个交易日收盘；1 个月 = 21 个交易日） */
export const EARNINGS_BACKTEST: Record<RunState | 'all', { n: number; nextDay: number; bigDropOdds: number; month1: number; downOdds: number; midDrop: number }> = {
  all: { n: 500, nextDay: -1.0, bigDropOdds: 27, month1: 0.1, downOdds: 50, midDrop: -6.3 },
  hot: { n: 46, nextDay: 0.3, bigDropOdds: 24, month1: 5.0, downOdds: 41, midDrop: -5.6 },
  beaten: { n: 167, nextDay: -1.3, bigDropOdds: 32, month1: -1.0, downOdds: 54, midDrop: -7.2 },
  normal: { n: 287, nextDay: -1.1, bigDropOdds: 24, month1: 0.6, downOdds: 49, midDrop: -5.8 },
};

/** 回测：议息会议后 1 个月纳指（会前一天收盘 → 22 个交易日后）。基准挪一天「涨上来了」那组就从 −0.7% 变 +0.1%，基本是噪音 */
export const FOMC_EVENT_BACKTEST: Record<RunState | 'all', { n: number; month1: number; downOdds: number }> = {
  all: { n: 47, month1: 2.1, downOdds: 36 },
  hot: { n: 9, month1: -0.7, downOdds: 56 },
  beaten: { n: 12, month1: 1.8, downOdds: 33 },
  normal: { n: 26, month1: 2.9, downOdds: 31 },
};

export const RUN_STATE_META: Record<RunState, { label: string; advice: string }> = {
  hot: { label: '涨上来了', advice: '别追：事件前不加仓。也不用专门为它清仓——历史上这种情况事件后并不更差' },
  beaten: { label: '已经跌过', advice: '跌过不等于会涨（历史上事件后一半还在跌）：要买就分批，别在事件前一把买满' },
  normal: { label: '平常', advice: '方向猜不准，只知道会晃：别在事件前满仓押一个方向' },
};

const DAY = 86_400_000;
const plusDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/**
 * 按去年同季推未来的财报日：最近 4 次各加 364 天、728 天（同一个星期几）。
 * 比最近一次早于 45 天以内的（就是刚出的那一季）不要；早该出却还没出、超过 overdueDays 天的也不要。
 */
export function projectEarnings(dates: string[], today: string, horizonDays = 400, rules = CATALYST_RULES): { date: string; overdue: boolean }[] {
  const past = [...dates].sort();
  const last = past.at(-1);
  if (!last) return [];
  const until = plusDays(today, horizonDays);
  const seen = new Set<string>();
  const out: { date: string; overdue: boolean }[] = [];
  for (const years of [1, 2]) {
    for (const date of past.slice(-4)) {
      const estimate = plusDays(date, 364 * years);
      if (daysBetween(last, estimate) < 45 || estimate > until || seen.has(estimate)) continue;
      if (daysBetween(estimate, today) > rules.overdueDays) continue;
      seen.add(estimate);
      out.push({ date: estimate, overdue: estimate < today });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** 美国大选：偶数年 11 月第一个星期一之后的星期二；能被 4 整除的是总统大选，其余是中期选举 */
export function usElectionDays(fromYear: number, toYear: number): { date: string; title: string }[] {
  const out: { date: string; title: string }[] = [];
  for (let year = fromYear; year <= toYear; year += 1) {
    if (year % 2) continue;
    const firstWeekday = new Date(Date.UTC(year, 10, 1)).getUTCDay();
    const firstMonday = 1 + ((8 - firstWeekday) % 7);
    out.push({ date: `${year}-11-${String(firstMonday + 1).padStart(2, '0')}`, title: year % 4 === 0 ? '美国总统大选' : '美国中期选举' });
  }
  return out;
}

/** 今天起 horizonDays 天内的事件，按日期排 */
export function upcomingCatalysts(data: FedWatchData | null, today: string, horizonDays = 400): CatalystEvent[] {
  if (!data) return [];
  const until = plusDays(today, horizonDays);
  const events: CatalystEvent[] = [];
  for (const meeting of data.fomc ?? []) {
    if (meeting.end < today || meeting.end > until) continue;
    events.push({
      date: meeting.end, kind: 'fomc', title: meeting.sep ? '议息会议（带点阵图）' : '议息会议', symbol: null,
      estimated: false, overdue: false, sep: meeting.sep, releaseText: `北京时间 ${beijingTime(fomcReleaseAt(meeting.end))}`,
    });
  }
  for (const [symbol, company] of Object.entries(data.earnings ?? {})) {
    for (const next of projectEarnings(company.dates, today, horizonDays)) {
      events.push({ date: next.date, kind: 'earnings', title: `${company.name}财报`, symbol, estimated: true, overdue: next.overdue, sep: false, releaseText: null });
    }
  }
  const year = Number(today.slice(0, 4));
  for (const election of usElectionDays(year, Number(until.slice(0, 4)))) {
    if (election.date < today || election.date > until) continue;
    events.push({ date: election.date, kind: 'election', title: election.title, symbol: null, estimated: false, overdue: false, sep: false, releaseText: null });
  }
  const order: Record<CatalystKind, number> = { election: 0, fomc: 1, earnings: 2 };
  return events.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind] || a.title.localeCompare(b.title));
}

export interface RunUp {
  /** 用的哪天的收盘 */
  date: string;
  /** 前一个月涨跌 % */
  run1m: number;
  /** 离一年最高点 %（≤ 0） */
  fromHigh: number;
  state: RunState;
}

/** 事件前的状态：截至 asOf 前一个月涨了多少、离一年高点多远 → 涨上来了 / 跌过了 / 平常 */
export function runUp(closes: FredSeries | undefined, asOf: string, kind: 'stock' | 'index', rules = CATALYST_RULES): RunUp | null {
  if (!closes?.length) return null;
  let i = closes.length - 1;
  while (i >= 0 && closes[i][0] > asOf) i -= 1;
  if (i < rules.runWindow) return null;
  const price = closes[i][1];
  const high = Math.max(...closes.slice(Math.max(0, i - 252), i + 1).map((row) => row[1]));
  const run1m = (price / closes[i - rules.runWindow][1] - 1) * 100;
  const fromHigh = (price / high - 1) * 100;
  const t = rules[kind];
  const state: RunState = run1m >= t.hotRunPct && fromHigh > -t.nearHighPct ? 'hot'
    : fromHigh <= -t.beatenHighPct || run1m <= -t.beatenRunPct ? 'beaten' : 'normal';
  return { date: closes[i][0], run1m, fromHigh, state };
}

/** 事件看谁：财报看那只股票，议息 / 大选看纳指 */
export function eventRunUp(data: FedWatchData | null, event: CatalystEvent, asOf: string): RunUp | null {
  if (!data) return null;
  if (event.kind === 'earnings' && event.symbol) return runUp(data.earnings?.[event.symbol]?.closes, asOf, 'stock');
  return runUp(data.series.NASDAQ100, asOf, 'index');
}

/** 这家公司过去几次财报：财报前一个月涨跌、次日涨跌（%） */
export function pastReactions(company: EarningsCompany | undefined, count = 8, rules = CATALYST_RULES): { date: string; run1m: number; nextDay: number }[] {
  if (!company?.closes.length) return [];
  const closes = company.closes;
  const out: { date: string; run1m: number; nextDay: number }[] = [];
  for (const date of company.dates) {
    let i = closes.length - 1;
    while (i >= 0 && closes[i][0] > date) i -= 1;
    if (i < rules.runWindow || i + 1 >= closes.length) continue;
    out.push({ date, run1m: (closes[i][1] / closes[i - rules.runWindow][1] - 1) * 100, nextDay: (closes[i + 1][1] / closes[i][1] - 1) * 100 });
  }
  return out.slice(-count);
}
