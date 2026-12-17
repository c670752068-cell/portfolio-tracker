// 美联储鹰鸽指数（用户 2026-12-17，参照 driven.ai 的鹰鸽看板补上我们缺的部分）。
// 数据：宏观边际 MacroMargin 公开接口（服务器 3 小时取一次，见 deploy/fed-hawk-dove.mjs）。
// 读数 −10 到 +10：正值偏鹰（倾向加息、收紧），负值偏鸽（倾向降息、宽松），按官员讲话逐句打分、按票权和职务加权。
// 它是「官员说话的倾向」，不是买卖信号；买不买还是看聪明钱卡片的规则。
import { useEffect, useState } from 'react';
import { getServerFedHawkDoveUrl } from './runtimeConfig';

export type HawkDoveDecision = 'hike' | 'cut' | 'hold';

export interface HawkDoveRow {
  date: string;
  /** 鹰鸽指数（综合，按票权和职务加权） */
  index?: number;
  /** 官员分歧度：各官员读数的标准差 */
  dispersion?: number;
  /** 近期讲话倾向（流量法）：只看最新讲话 */
  flow?: number;
  /** FOMC 会议指数：每次会议的政策信号 */
  fomcMeeting?: number;
  decision?: HawkDoveDecision;
  decisionBp?: number;
  /** 官员风险侧重：正 = 更担心通胀，负 = 更担心就业 */
  officialRiskBalance?: number;
  /** 经济预测（SEP）风险侧重，季度 */
  sepRiskBalance?: number;
}

export interface HawkDoveData {
  asOf: string;
  nextMeeting: string | null;
  /** 官方的最新读数、较上次会议、上次会议读数（会前那一刻）；有就用官方的 */
  latest?: { date: string; index: number; changeSinceLastMeeting: number | null; lastMeeting: { date: string; index: number } | null } | null;
  page: string;
  attribution: string;
  fetchedAt: string;
  series: HawkDoveRow[];
}

export const HAWK_DOVE_RULES = {
  /** ≥ +0.5 算鹰、≤ −0.5 算鸽，中间算中性（宏观边际主图的两条参考线） */
  hawkLine: 0.5,
  doveLine: -0.5,
  /** 「每次新读数的变化」看最近几次 */
  recentReadings: 10,
  /** 议息对照看最近几次会议 */
  recentMeetings: 8,
} as const;

export type HawkDoveField = 'index' | 'dispersion' | 'flow' | 'fomcMeeting' | 'officialRiskBalance' | 'sepRiskBalance';
export type HawkDoveStance = '鹰' | '鸽' | '中性';

export const DECISION_LABEL: Record<HawkDoveDecision, string> = { hike: '加息', cut: '降息', hold: '按兵不动' };

export function stanceOf(value: number): HawkDoveStance {
  return value >= HAWK_DOVE_RULES.hawkLine ? '鹰' : value <= HAWK_DOVE_RULES.doveLine ? '鸽' : '中性';
}

/** 某天（含）以前这个字段最后一次读数；两次发布之间沿用上一次 */
export function valueAt(series: HawkDoveRow[], field: HawkDoveField, date: string): number | null {
  let found: number | null = null;
  for (const row of series) {
    if (row.date > date) break;
    const value = row[field];
    if (typeof value === 'number') found = value;
  }
  return found;
}

function lastWith(series: HawkDoveRow[], field: HawkDoveField): HawkDoveRow | null {
  for (let i = series.length - 1; i >= 0; i -= 1) if (typeof series[i][field] === 'number') return series[i];
  return null;
}

export interface HawkDoveMetric { value: number | null; change: number | null }

export interface HawkDoveSummary {
  date: string;
  index: number;
  stance: HawkDoveStance;
  /** 较上次会议 */
  change: number | null;
  lastMeeting: { date: string; decision: HawkDoveDecision; bp: number | null; index: number | null } | null;
  dispersion: HawkDoveMetric;
  flow: HawkDoveMetric;
  risk: HawkDoveMetric;
  nextMeeting: string | null;
  /** 今年的会议：加息 / 降息 / 不动 各几次 */
  year: { year: string; hike: number; cut: number; hold: number };
}

export function hawkDoveSummary(data: HawkDoveData): HawkDoveSummary | null {
  const series = data.series;
  const last = lastWith(series, 'index');
  if (!last || typeof last.index !== 'number') return null;
  const meeting = [...series].reverse().find((row) => row.decision && row.date <= last.date) ?? null;
  const metric = (field: HawkDoveField): HawkDoveMetric => {
    const value = valueAt(series, field, last.date);
    const before = meeting ? valueAt(series, field, meeting.date) : null;
    return { value, change: value !== null && before !== null ? round2(value - before) : null };
  };
  const official = data.latest?.lastMeeting && meeting && data.latest.lastMeeting.date === meeting.date ? data.latest : null;
  const meetingIndex = official ? official.lastMeeting!.index : meeting ? valueAt(series, 'index', meeting.date) : null;
  const change = official && official.date === last.date && official.changeSinceLastMeeting !== null
    ? official.changeSinceLastMeeting
    : meetingIndex !== null ? round2(last.index - meetingIndex) : null;
  const year = last.date.slice(0, 4);
  const thisYear = series.filter((row) => row.decision && row.date.startsWith(year));
  return {
    date: last.date,
    index: last.index,
    stance: stanceOf(last.index),
    change,
    lastMeeting: meeting ? { date: meeting.date, decision: meeting.decision!, bp: meeting.decisionBp ?? null, index: meetingIndex } : null,
    dispersion: metric('dispersion'),
    flow: metric('flow'),
    risk: metric('officialRiskBalance'),
    nextMeeting: data.nextMeeting,
    year: {
      year,
      hike: thisYear.filter((row) => row.decision === 'hike').length,
      cut: thisYear.filter((row) => row.decision === 'cut').length,
      hold: thisYear.filter((row) => row.decision === 'hold').length,
    },
  };
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export type HawkDoveRange = '6M' | '1Y' | '3Y' | '5Y' | 'ALL';
export const HAWK_DOVE_RANGES: { key: HawkDoveRange; label: string; months: number | null }[] = [
  { key: '6M', label: '6个月', months: 6 },
  { key: '1Y', label: '1年', months: 12 },
  { key: '3Y', label: '3年', months: 36 },
  { key: '5Y', label: '5年', months: 60 },
  { key: 'ALL', label: '全部', months: null },
];

export interface HawkDoveChartPoint {
  t: number;
  date: string;
  index: number | null;
  flow: number | null;
  fomcMeeting: number | null;
  officialRiskBalance: number | null;
  decision?: HawkDoveDecision;
  decisionBp?: number;
}

const toTime = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** 画图用：选的时间段内每个有读数的日子，各条线沿用上一次读数 */
export function hawkDoveChart(series: HawkDoveRow[], range: HawkDoveRange): HawkDoveChartPoint[] {
  const end = series.length ? series[series.length - 1].date : '';
  const months = HAWK_DOVE_RANGES.find((item) => item.key === range)?.months ?? null;
  let start = '';
  if (months !== null && end) {
    const d = new Date(toTime(end));
    d.setUTCMonth(d.getUTCMonth() - months);
    start = d.toISOString().slice(0, 10);
  }
  const carry: Record<string, number | null> = { index: null, flow: null, fomcMeeting: null, officialRiskBalance: null };
  const out: HawkDoveChartPoint[] = [];
  for (const row of series) {
    for (const key of Object.keys(carry)) {
      const value = row[key as HawkDoveField];
      if (typeof value === 'number') carry[key] = value;
    }
    if (row.date < start) continue;
    out.push({
      t: toTime(row.date), date: row.date,
      index: carry.index, flow: carry.flow, fomcMeeting: carry.fomcMeeting, officialRiskBalance: carry.officialRiskBalance,
      ...(row.decision ? { decision: row.decision, decisionBp: row.decisionBp } : {}),
    });
  }
  return out;
}

/** 最近几次新读数，和上一次比（正 = 更鹰） */
export function recentChanges(series: HawkDoveRow[], count: number = HAWK_DOVE_RULES.recentReadings): { date: string; index: number; change: number }[] {
  const rows = series.filter((row) => typeof row.index === 'number');
  const out: { date: string; index: number; change: number }[] = [];
  for (let i = Math.max(1, rows.length - count); i < rows.length; i += 1) {
    out.push({ date: rows[i].date, index: rows[i].index!, change: round2(rows[i].index! - rows[i - 1].index!) });
  }
  return out;
}

export interface HawkDoveMeetingRow {
  date: string;
  decision: HawkDoveDecision;
  bp: number | null;
  index: number | null;
  /** 较上次会议 */
  change: number | null;
  fomcMeeting: number | null;
}

/** 最近几次议息：决议 + 当天的鹰鸽指数 + 较上次会议，新的在前 */
export function meetingHistory(
  series: HawkDoveRow[],
  count: number = HAWK_DOVE_RULES.recentMeetings,
  /** 官方给的某次会议读数（会前那一刻），覆盖当天的读数 */
  official?: { date: string; index: number } | null,
): HawkDoveMeetingRow[] {
  const meetings = series.filter((row) => row.decision);
  const at = (date: string) => (official && official.date === date ? official.index : valueAt(series, 'index', date));
  const rows = meetings.map((row, i) => {
    const index = at(row.date);
    const prev = i > 0 ? at(meetings[i - 1].date) : null;
    return {
      date: row.date, decision: row.decision!, bp: row.decisionBp ?? null, index,
      change: index !== null && prev !== null ? round2(index - prev) : null,
      fomcMeeting: typeof row.fomcMeeting === 'number' ? row.fomcMeeting : null,
    };
  });
  return rows.slice(-count).reverse();
}

export interface HeatCell { month: number; value: number | null; carried: boolean; date: string | null }

/** 月度热力：每格 = 当月最后一个读数；当月没有新读数就沿用上一个（carried = true） */
export function monthlyHeat(series: HawkDoveRow[]): { year: number; cells: HeatCell[] }[] {
  const rows = series.filter((row) => typeof row.index === 'number');
  if (!rows.length) return [];
  const byMonth = new Map<string, { value: number; date: string }>();
  for (const row of rows) byMonth.set(row.date.slice(0, 7), { value: row.index!, date: row.date });
  const first = rows[0].date;
  const last = rows[rows.length - 1].date;
  const out: { year: number; cells: HeatCell[] }[] = [];
  let carry: { value: number; date: string } | null = null;
  for (let year = Number(first.slice(0, 4)); year <= Number(last.slice(0, 4)); year += 1) {
    const cells: HeatCell[] = [];
    for (let month = 1; month <= 12; month += 1) {
      const key = `${year}-${String(month).padStart(2, '0')}`;
      if (key < first.slice(0, 7) || key > last.slice(0, 7)) { cells.push({ month, value: null, carried: false, date: null }); continue; }
      const hit = byMonth.get(key);
      if (hit) carry = hit;
      cells.push({ month, value: carry?.value ?? null, carried: !hit, date: carry?.date ?? null });
    }
    out.push({ year, cells });
  }
  return out.reverse();
}

export function useFedHawkDove(): { data: HawkDoveData | null; error: string; loading: boolean } {
  const [state, setState] = useState<{ data: HawkDoveData | null; error: string; loading: boolean }>({ data: null, error: '', loading: true });
  useEffect(() => {
    const controller = new AbortController();
    const load = () => fetch(getServerFedHawkDoveUrl() || '/api/portfolio/fed-hawk-dove', { signal: controller.signal, cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((body: { hawkDove?: HawkDoveData | null; error?: string }) => setState({ data: body.hawkDove ?? null, loading: false, error: body.error ?? '' }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState((previous) => ({ ...previous, loading: false, error: '暂时取不到' }));
      });
    void load();
    const timer = window.setInterval(() => { void load(); }, 60 * 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, []);
  return state;
}
