// 美联储观察（2026-12-05 和用户讨论后定的规则）：
//   · 利率逆风灯：只看「市场押的利率」——2 年期国债 − 政策利率中值（押加息还是降息、押多少），
//     和 2 年期一个月（21 个交易日）内改了多少（预期突然往上改才伤股票）。两个一起才是强逆风。
//   · 这盏灯是「减速器」不是「卖出扳机」：恐慌档（第 2 档以上）按分档阶梯分批买，不看加息；
//     第 0 / 1 档本来就不让加杠杆，强逆风时再提示「手里的 3 倍和期权考虑先减」。
//   · 降息类型灯：预防型降息（经济还行）股市涨；衰退型降息（失业率上来、信用收紧）降息了还在跌。
//   · 通胀拆解：这次是谁在推 CPI（能源 / 房租 / 工资 / 核心）。
// 数据由服务器抓（deploy/fed-watch.mjs），这里只算。

import type { EarningsCompany } from './catalysts';

export type FredSeries = [string, number][];

export interface MptHorizon {
  /** 3 个月 SOFR 合约对应窗口的开始日 */
  start: string;
  /** 基点，例如 430 = 4.30% */
  mean: number;
  p25: number | null;
  p75: number | null;
  /** 概率 %：窗口平均利率低于 / 高于现在的目标区间 */
  cut: number | null;
  hike: number | null;
}

export interface MptSnapshot {
  date: string;
  targetBp: [number, number] | null;
  horizons: MptHorizon[];
}

/** 某一天：3 / 6 / 12 个月后押的利率比当天政策利率中值高多少（基点；负数 = 押降息） */
export interface MptHistoryPoint {
  date: string;
  midBp: number;
  e3: number | null;
  e6: number | null;
  e12: number | null;
}

export interface FedWatchData {
  fetchedAt: string;
  series: Partial<Record<string, FredSeries>>;
  mpt: { latest: MptSnapshot | null; weekAgo: MptSnapshot | null; monthAgo: MptSnapshot | null; history?: MptHistoryPoint[] } | null;
  /** 美联储官网的议息会议日程（end = 公布决议那天，美东下午 2 点） */
  fomc?: FomcMeeting[] | null;
  /** 契机日历盯的几家大公司：过去的财报日 + 近两年日收盘（见 src/catalysts.ts） */
  earnings?: Record<string, EarningsCompany> | null;
  errors: string[];
}

export interface FomcMeeting {
  start: string;
  end: string;
  /** 带点阵图（经济预测）的会 */
  sep: boolean;
}

export const FED_RULES = {
  /** 2 年期比政策利率中值高这么多 = 市场在押加息 → 逆风 */
  headwindSpreadBp: 50,
  /** 再加上一个月内 2 年期上升这么多 = 预期突然往上改 → 强逆风 */
  strongChangeBp: 30,
  /** 一个月 = 21 个交易日 */
  changeWindow: 21,
  /** 强逆风触发后至少亮这么多个交易日，不来回闪 */
  strongHoldDays: 21,
  /** 2 年期比政策利率低这么多 = 市场在押降息 → 顺风 */
  tailwindSpreadBp: -25,
  /** 萨姆规则：失业率 3 个月均值比过去 12 个月最低高 0.5 个百分点，历史上一碰到就是衰退已经开始 */
  sahm: { watch: 0.3, recession: 0.5 },
  /** 失业金申请 4 周均值比过去一年最低高多少 % */
  claimsRisePct: { watch: 15, recession: 30 },
  /** 高收益债利差（%）：越宽说明借钱越难、违约预期越高 */
  hySpread: { watch: 4.5, recession: 6 },
  /** 「高位」：纳指离过去一年最高点不到 3% */
  nearHighPct: 3,
  /** 高位时，6 个月内还押着 ≥ 25bp（一次）加息 = 见顶风险 */
  topRiskE6Bp: 25,
  /** 6 个月押注一个月（21 个交易日）里变了这么多 = 变鹰 / 变鸽 */
  shiftBp: 20,
  /** 同比超过这些就算「在推通胀」 */
  inflation: { energy: 10, shelter: 5, wages: 4, core: 3 },
} as const;

export type RateLight = 'strong' | 'headwind' | 'neutral' | 'tailwind';

/**
 * 回测（纳指 100，2017-02 ~ 2026-09 每个交易日，往后 63 个交易日 ≈ 3 个月；用 FRED 数据，规则同上，强逆风含 21 天保持）。
 * 中位数，不是保证。
 */
export const FED_BACKTEST: Record<RateLight, { days: number; fwd3m: number; downOdds: number; worstDrop: number }> = {
  strong: { days: 231, fwd3m: -4.4, downOdds: 68, worstDrop: -10.8 },
  headwind: { days: 401, fwd3m: 2.0, downOdds: 43, worstDrop: -7.2 },
  neutral: { days: 1001, fwd3m: 6.7, downOdds: 17, worstDrop: -2.8 },
  tailwind: { days: 759, fwd3m: 7.3, downOdds: 14, worstDrop: -2.7 },
};

export const RATE_LIGHT_META: Record<RateLight, { label: string; tone: 'loss' | 'trim' | 'neutral' | 'gain'; meaning: string }> = {
  strong: { label: '强逆风', tone: 'loss', meaning: '市场在押加息，而且这一个月突然押得更多了——历史上这是最容易接着跌的时候' },
  headwind: { label: '逆风', tone: 'trim', meaning: '市场在押加息，但没在加速；涨也涨不太动' },
  neutral: { label: '中性', tone: 'neutral', meaning: '市场没怎么押加息或降息' },
  tailwind: { label: '顺风', tone: 'gain', meaning: '市场在押降息——先看下面的「降息类型」，衰退型降息不是好事' },
};

export interface RatePoint {
  date: string;
  /** 2 年期国债 % */
  y2: number;
  /** 政策利率区间 % */
  lower: number;
  upper: number;
  /** 2 年期 − 中值，基点 */
  spreadBp: number;
  /** 2 年期 21 个交易日变化，基点；不够一个月为 null */
  changeBp: number | null;
  light: RateLight;
}

const lastOf = <T,>(rows: T[] | undefined): T | undefined => (rows && rows.length ? rows[rows.length - 1] : undefined);

/** 某天（含）之前最近一个值 */
export function valueAt(rows: FredSeries | undefined, date: string): number | null {
  if (!rows?.length) return null;
  let lo = 0;
  let hi = rows.length - 1;
  if (rows[0][0] > date) return null;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rows[mid][0] <= date) lo = mid;
    else hi = mid - 1;
  }
  return rows[lo][1];
}

/** 每个交易日的利率灯（按 2 年期有数的日子） */
export function rateHistory(series: FedWatchData['series'], rules = FED_RULES): RatePoint[] {
  const y2 = series.DGS2 ?? [];
  const points: RatePoint[] = [];
  let lastStrong = -Infinity;
  for (let i = 0; i < y2.length; i += 1) {
    const [date, yield2] = y2[i];
    const upper = valueAt(series.DFEDTARU, date);
    const lower = valueAt(series.DFEDTARL, date);
    if (upper === null || lower === null) continue;
    const spreadBp = (yield2 - (upper + lower) / 2) * 100;
    const changeBp = i >= rules.changeWindow ? (yield2 - y2[i - rules.changeWindow][1]) * 100 : null;
    if (spreadBp >= rules.headwindSpreadBp && changeBp !== null && changeBp >= rules.strongChangeBp) lastStrong = i;
    let light: RateLight = 'neutral';
    if (i - lastStrong < rules.strongHoldDays) light = 'strong';
    else if (spreadBp >= rules.headwindSpreadBp) light = 'headwind';
    else if (spreadBp <= rules.tailwindSpreadBp) light = 'tailwind';
    points.push({ date, y2: yield2, lower, upper, spreadBp, changeBp, light });
  }
  return points;
}

export interface RecessionCheck {
  level: 'calm' | 'watch' | 'recession';
  sahm: number | null;
  unemployment: number | null;
  /** 失业金申请 4 周均值（人） */
  claims4w: number | null;
  /** 比过去一年最低高多少 % */
  claimsRisePct: number | null;
  hySpread: number | null;
  /** 高收益债利差 3 个月变化（百分点） */
  hyChange3m: number | null;
  reasons: string[];
}

export function recessionCheck(series: FedWatchData['series'], rules = FED_RULES): RecessionCheck {
  const sahm = lastOf(series.SAHMREALTIME)?.[1] ?? null;
  const unemployment = lastOf(series.UNRATE)?.[1] ?? null;
  const claims = series.ICSA ?? [];
  const avg4 = claims.map((_, i) => (i >= 3 ? (claims[i][1] + claims[i - 1][1] + claims[i - 2][1] + claims[i - 3][1]) / 4 : null))
    .filter((v): v is number => v !== null);
  const claims4w = lastOf(avg4) ?? null;
  const yearLow = avg4.length ? Math.min(...avg4.slice(-52)) : null;
  const claimsRisePct = claims4w !== null && yearLow ? (claims4w / yearLow - 1) * 100 : null;
  const hy = series.BAMLH0A0HYM2 ?? [];
  const hySpread = lastOf(hy)?.[1] ?? null;
  const hyChange3m = hy.length > 63 ? hy[hy.length - 1][1] - hy[hy.length - 64][1] : null;
  const reasons: string[] = [];
  let level: RecessionCheck['level'] = 'calm';
  const bump = (to: RecessionCheck['level'], reason: string) => {
    if (to === 'recession' || level === 'calm') level = to;
    reasons.push(reason);
  };
  if (sahm !== null && sahm >= rules.sahm.recession) bump('recession', `萨姆规则 ${sahm.toFixed(2)} ≥ ${rules.sahm.recession}：失业率已经明显往上走`);
  else if (sahm !== null && sahm >= rules.sahm.watch) bump('watch', `萨姆规则 ${sahm.toFixed(2)}，接近 ${rules.sahm.recession} 的衰退线`);
  if (hySpread !== null && hySpread >= rules.hySpread.recession) bump('recession', `高收益债利差 ${hySpread.toFixed(2)}% ≥ ${rules.hySpread.recession}%：借钱变难，违约预期上来了`);
  else if (hySpread !== null && hySpread >= rules.hySpread.watch) bump('watch', `高收益债利差 ${hySpread.toFixed(2)}%，在走阔`);
  if (claimsRisePct !== null && claimsRisePct >= rules.claimsRisePct.recession && (sahm ?? 0) >= rules.sahm.watch) {
    bump('recession', `失业金申请比一年最低高 ${claimsRisePct.toFixed(0)}%，失业率也在上来`);
  } else if (claimsRisePct !== null && claimsRisePct >= rules.claimsRisePct.watch) {
    bump('watch', `失业金申请比一年最低高 ${claimsRisePct.toFixed(0)}%`);
  }
  return { level, sahm, unemployment, claims4w, claimsRisePct, hySpread, hyChange3m, reasons };
}

export interface InflationRow {
  key: 'headline' | 'core' | 'corePce' | 'energy' | 'shelter' | 'wages';
  label: string;
  yoy: number | null;
  /** 3 个月前的同比，看方向 */
  yoyPrev3m: number | null;
  month: string | null;
  /** 超过阈值 = 在推通胀 */
  pushing: boolean;
}

function yoyAt(rows: FredSeries | undefined, back = 0): { yoy: number | null; month: string | null } {
  if (!rows || rows.length < 13 + back) return { yoy: null, month: null };
  const i = rows.length - 1 - back;
  return { yoy: (rows[i][1] / rows[i - 12][1] - 1) * 100, month: rows[i][0].slice(0, 7) };
}

export function inflationBreakdown(series: FedWatchData['series'], rules = FED_RULES): InflationRow[] {
  const rows: [InflationRow['key'], string, string, number | null][] = [
    ['headline', 'CPI（总）', 'CPIAUCSL', null],
    ['core', '核心 CPI（去掉食品能源）', 'CPILFESL', rules.inflation.core],
    ['corePce', '核心 PCE（美联储看的）', 'PCEPILFE', null],
    ['energy', '能源', 'CPIENGSL', rules.inflation.energy],
    ['shelter', '房租', 'CUSR0000SAH1', rules.inflation.shelter],
    ['wages', '时薪', 'CES0500000003', rules.inflation.wages],
  ];
  return rows.map(([key, label, id, threshold]) => {
    const now = yoyAt(series[id]);
    const prev = yoyAt(series[id], 3);
    return { key, label, yoy: now.yoy, yoyPrev3m: prev.yoy, month: now.month, pushing: threshold !== null && now.yoy !== null && now.yoy >= threshold };
  });
}

export interface OilBase {
  price: number;
  date: string;
  /** 一年前同月均价 */
  yearAgo: number | null;
  yoyPct: number | null;
  /** 按现价不动，从哪个月起油价同比转负（null = 已经是负的或一年内不会） */
  turnsNegative: string | null;
}

const monthKey = (date: string) => date.slice(0, 7);
const addMonths = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
};

/** 油价的「基数效应」：去年这时候贵，今年就算不跌，同比也会变成负数，总 CPI 跟着往下掉 */
export function oilBaseEffect(rows: FredSeries | undefined): OilBase | null {
  const latest = lastOf(rows);
  if (!rows || !latest) return null;
  const monthly = new Map<string, { sum: number; n: number }>();
  for (const [date, value] of rows) {
    const key = monthKey(date);
    const entry = monthly.get(key) ?? { sum: 0, n: 0 };
    entry.sum += value;
    entry.n += 1;
    monthly.set(key, entry);
  }
  const avg = (month: string) => {
    const entry = monthly.get(month);
    return entry ? entry.sum / entry.n : null;
  };
  const [date, price] = latest;
  const thisMonth = monthKey(date);
  const yearAgo = avg(addMonths(thisMonth, -12));
  const yoyPct = yearAgo ? (price / yearAgo - 1) * 100 : null;
  let turnsNegative: string | null = null;
  if (yoyPct !== null && yoyPct > 0) {
    for (let n = 1; n <= 12; n += 1) {
      const base = avg(addMonths(thisMonth, n - 12));
      if (base !== null && base > price) { turnsNegative = addMonths(thisMonth, n); break; }
    }
  }
  return { price, date, yearAgo, yoyPct, turnsNegative };
}

export interface MarketPricing {
  date: string;
  targetMidBp: number;
  rows: (MptHorizon & { vsNowBp: number; moves: number; monthAgoMean: number | null; weekAgoMean: number | null })[];
  /** 押的最高 / 最低点 */
  peak: { start: string; mean: number; moves: number } | null;
  /** 一年后那个窗口，一个月里押的利率改了多少基点 */
  oneYearChangeBp: number | null;
}

export function marketPricing(mpt: FedWatchData['mpt']): MarketPricing | null {
  const latest = mpt?.latest;
  if (!latest?.targetBp || !latest.horizons.length) return null;
  const targetMidBp = (latest.targetBp[0] + latest.targetBp[1]) / 2;
  const meanOn = (snapshot: MptSnapshot | null | undefined, start: string) => snapshot?.horizons.find((h) => h.start === start)?.mean ?? null;
  const rows = latest.horizons.map((h) => ({
    ...h,
    vsNowBp: h.mean - targetMidBp,
    moves: (h.mean - targetMidBp) / 25,
    monthAgoMean: meanOn(mpt?.monthAgo, h.start),
    weekAgoMean: meanOn(mpt?.weekAgo, h.start),
  }));
  const extreme = rows.reduce<(typeof rows)[number] | null>((best, row) => (!best || Math.abs(row.vsNowBp) > Math.abs(best.vsNowBp) ? row : best), null);
  const oneYear = rows[Math.min(3, rows.length - 1)];
  return {
    date: latest.date,
    targetMidBp,
    rows,
    peak: extreme ? { start: extreme.start, mean: extreme.mean, moves: extreme.moves } : null,
    oneYearChangeBp: oneYear && oneYear.monthAgoMean !== null ? oneYear.mean - oneYear.monthAgoMean : null,
  };
}

export type CutKind = 'none' | 'preventive' | 'recession' | 'unclear';

/**
 * 回测：亚特兰大联储 2023-03 ~ 2026-12 每天的押注 × 纳指 100 往后 63 个交易日（中位数）。样本只有 3 年多、两轮加息，
 * 见顶风险只出现过 4 次（2023-06-29、2026-06-18、2026-08-12、2026-09-21），之后半年内纳指最低回撤 −5.6%、−17.7%、−15.8%、−17.9%。
 */
export const EXPECTATION_BACKTEST = {
  all: { days: 861, fwd3m: 5.9, downOdds: 23, worstDrop: -4.0 },
  topRisk: { days: 17, fwd3m: -2.1, downOdds: 71, worstDrop: -8.8 },
  nearHighCuts: { days: 323, fwd3m: 4.7, downOdds: 22, worstDrop: -2.8 },
  dovish: { days: 142, fwd3m: 8.5, downOdds: 7, worstDrop: -2.0 },
  hawkish: { days: 157, fwd3m: 3.8, downOdds: 28, worstDrop: -2.7 },
} as const;

export type ExpectationShift = 'dovish' | 'hawkish' | 'steady';

export interface ExpectationHorizon {
  months: 3 | 6 | 12;
  /** 现在押的（基点，比政策利率中值） */
  now: number | null;
  /** 一周 / 一个月里变了多少 */
  week: number | null;
  month: number | null;
}

export interface ExpectationView {
  date: string;
  horizons: ExpectationHorizon[];
  /** 看 6 个月押注一个月的变化 */
  shift: ExpectationShift;
  /** 纳指离过去一年最高点（%，负数） */
  ndxFromHigh: number | null;
  ndxDate: string | null;
  /** 高位 + 6 个月内还押加息 */
  topRisk: boolean;
  /** 最近一个季度窗口（下一两次议息）押多少、一周 / 一个月前押多少 */
  next: { start: string; now: number; weekAgo: number | null; monthAgo: number | null } | null;
  /** 画图：2026 年起每天的押注 + 纳指 + 是否见顶风险 */
  chart: { date: string; e3: number | null; e6: number | null; e12: number | null; ndx: number | null; topRisk: boolean }[];
}

/** 纳指离过去一年（约 252 个交易日）最高点多少 % */
function fromHigh(rows: FredSeries | undefined, date: string): number | null {
  if (!rows?.length) return null;
  let end = rows.length - 1;
  while (end >= 0 && rows[end][0] > date) end -= 1;
  if (end < 0) return null;
  let high = -Infinity;
  for (let i = Math.max(0, end - 251); i <= end; i += 1) high = Math.max(high, rows[i][1]);
  return (rows[end][1] / high - 1) * 100;
}

export function expectationView(data: FedWatchData | null, rules = FED_RULES, chartFrom = '2026-01-01'): ExpectationView | null {
  const history = data?.mpt?.history ?? [];
  const last = lastOf(history);
  if (!data || !last) return null;
  const i = history.length - 1;
  const back = (n: number) => (i - n >= 0 ? history[i - n] : null);
  const diff = (now: number | null, then: number | null | undefined) => (now !== null && then !== null && then !== undefined ? now - then : null);
  const keys = { 3: 'e3', 6: 'e6', 12: 'e12' } as const;
  const horizons = ([3, 6, 12] as const).map((months) => ({
    months,
    now: last[keys[months]],
    week: diff(last[keys[months]], back(5)?.[keys[months]]),
    month: diff(last[keys[months]], back(21)?.[keys[months]]),
  }));
  const month6 = horizons[1].month;
  const shift: ExpectationShift = month6 === null ? 'steady' : month6 <= -rules.shiftBp ? 'dovish' : month6 >= rules.shiftBp ? 'hawkish' : 'steady';
  const ndx = data.series.NASDAQ100;
  const isTop = (point: MptHistoryPoint) => {
    const dd = fromHigh(ndx, point.date);
    return dd !== null && dd >= -rules.nearHighPct && (point.e6 ?? -Infinity) >= rules.topRiskE6Bp;
  };
  const ndxFromHigh = fromHigh(ndx, last.date);
  const ndxDate = ndx?.length ? ndx.filter(([date]) => date <= last.date).at(-1)?.[0] ?? null : null;
  const latest = data.mpt?.latest;
  const firstWindow = latest?.horizons[0];
  const meanOn = (snapshot: MptSnapshot | null | undefined, start: string) => {
    const found = snapshot?.horizons.find((h) => h.start === start);
    const mid = snapshot?.targetBp ? (snapshot.targetBp[0] + snapshot.targetBp[1]) / 2 : null;
    return found && mid !== null ? found.mean - mid : null;
  };
  const next = firstWindow && latest?.targetBp
    ? {
      start: firstWindow.start,
      now: firstWindow.mean - (latest.targetBp[0] + latest.targetBp[1]) / 2,
      weekAgo: meanOn(data.mpt?.weekAgo, firstWindow.start),
      monthAgo: meanOn(data.mpt?.monthAgo, firstWindow.start),
    }
    : null;
  const chart = history.filter((point) => point.date >= chartFrom).map((point) => ({
    date: point.date, e3: point.e3, e6: point.e6, e12: point.e12, ndx: valueAt(ndx, point.date), topRisk: isTop(point),
  }));
  return { date: last.date, horizons, shift, ndxFromHigh, ndxDate, topRisk: isTop(last), next, chart };
}

// ── 现在买，是在跟美联储作对吗？（2026-12-06 用户要求：只回答这一个问题）──
//   · 作对：标普还没从一年高点跌到 10%，市场却押着加息（2 年期比政策利率中值高 ≥ 25bp；回落到 15bp 以下才解除，不来回跳）→ 拿了利润先走。
//   · 「市场认输」= 3 个月内标普离一年高点跌到过 ≥ 10%（已经跌过一轮，现在反弹也算——2026-12-06 用户指出：跌完了在反弹，不是在高位）。
//   · 可以买：市场认输了，油价 3 个月没涨、核心通胀没加速（美联储没理由再紧）→ 按阶梯买；
//     已经反弹回 10% 以内、但油价 / 通胀还在推或还押加息 → 可以小额买、不加杠杆（可能还有第二跌）。
//   · 先别急：标普现在还在 10% 以下，而且油价在涨或通胀在加速 → 美联储还没理由停，现在买还是在作对。
//   · 其余：不动。
//   「放鹰」= 2 年期国债一周（5 个交易日）涨 ≥ 15bp（市场被美联储吓到、突然押更多加息）；同一轮里数第几次，只做提醒。
//   就业变松、金融没出事只做参考（加分 / 警告），不改结论。

export const BUY_RULES = {
  fallenPct: 10,
  /** 「跌过」往回看多少个交易日 */
  fallenLookback: 63,
  hikeSpreadBp: 25,
  /** 「作对」亮了以后，押注回落到这个以下才解除 */
  hikeExitBp: 15,
  /** 聪明钱报警（2026-12-08 用户要求）：押加息 ≥ 75bp → 不准买入；回落到 50bp 以下才解除 */
  alarmSpreadBp: 75,
  alarmExitBp: 50,
  hawkJumpBp: 15,
  hawkJumpDays: 5,
  /** 两次放鹰至少隔 15 个交易日，不重复数 */
  hawkGapDays: 15,
  /** 2 年期从这一轮高点回落 50bp，或半年（126 个交易日）没再放鹰 → 新一轮重新数 */
  hawkResetBp: 50,
  hawkResetDays: 126,
  /** 最近一次放鹰在 3 个月（63 个交易日）内才提 */
  hawkRecentDays: 63,
  oilWindow: 63,
  /** 核心 CPI 近 3 个月年化不超过同比 + 0.2 个百分点，或不超过 3%，算没加速 */
  inflSlackPp: 0.2,
  inflOkPct: 3,
  joblessRisePp: 0.2,
  claimsRisePct: 10,
  /** 高收益债利差超过这个 = 金融在出事 */
  creditStressPct: 6,
} as const;

/**
 * 回测：2017-06 ~ 2026-09 每天 × 纳指 100 之后 63 个交易日；worstDrop = 期间最大回撤的中位数。
 * 「作对」里在高位（离高点 < 5%）的那部分更差：中位数 −6.3%、72% 会跌。
 */
export const BUY_BACKTEST = {
  all: { days: 2328, fwd3m: 5.5, downOdds: 27, worstDrop: -4.0 },
  fight: { days: 463, fwd3m: 0.1, downOdds: 50, worstDrop: -7.0 },
  hold: { days: 1019, fwd3m: 5.4, downOdds: 23, worstDrop: -4.3 },
  wait: { days: 331, fwd3m: 3.4, downOdds: 40, worstDrop: -7.0 },
  buy: { days: 300, fwd3m: 13.3, downOdds: 4, worstDrop: -0.9 },
  /** 可以买里的「小额」：反弹中，但油价 / 通胀 / 加息押注还没退（2026-12-08 起押加息 ≥ 75bp 的日子不算，改成不准买） */
  buySmall: { days: 215, fwd3m: 7.9, downOdds: 2, worstDrop: -2.8 },
  /** 先别急里因为聪明钱报警（押加息 ≥ 75bp）不准买的日子；改规则前这些日子大多算「小额买」 */
  waitAlarm: { days: 292, fwd3m: 2.6, downOdds: 43, worstDrop: -7.5 },
  /** 作对 + 聪明钱报警：跑 */
  fightAlarm: { days: 146, fwd3m: -6.8, downOdds: 84, worstDrop: -13.6 },
} as const;

/** 回测：2016–2026 共 53 次放鹰，按同一轮第几次分（纳指之后 3 个月） */
export const HAWK_TURN_BACKTEST = [
  { label: '第 1 次', events: 14, fwd3m: 12.0, downOdds: 14 },
  { label: '第 2 次', events: 11, fwd3m: 6.6, downOdds: 18 },
  { label: '第 3 次起', events: 28, fwd3m: 2.4, downOdds: 43 },
] as const;

export type BuyAnswer = 'fight' | 'buy' | 'wait' | 'hold';

export interface HawkTurn {
  date: string;
  jumpBp: number;
  nth: number;
}

/** 每个 2 年期交易日：这一轮已经放鹰几次、最近一次 */
export function hawkTurns(dgs2: FredSeries | undefined, rules = BUY_RULES): { date: string; count: number; last: HawkTurn | null; sinceLast: number | null }[] {
  const rows = dgs2 ?? [];
  const out: { date: string; count: number; last: HawkTurn | null; sinceLast: number | null }[] = [];
  let count = 0;
  let peak: number | null = null;
  let last: HawkTurn | null = null;
  let lastIndex = -Infinity;
  rows.forEach(([date, value], i) => {
    const bpNow = value * 100;
    if (peak !== null && (peak - bpNow >= rules.hawkResetBp || i - lastIndex > rules.hawkResetDays)) {
      count = 0;
      peak = null;
    }
    if (i >= rules.hawkJumpDays) {
      const jump = bpNow - rows[i - rules.hawkJumpDays][1] * 100;
      if (jump >= rules.hawkJumpBp && i - lastIndex >= rules.hawkGapDays) {
        count += 1;
        lastIndex = i;
        last = { date, jumpBp: jump, nth: count };
        peak = Math.max(peak ?? 0, bpNow);
      }
    }
    if (peak !== null) peak = Math.max(peak, bpNow);
    out.push({ date, count, last: count > 0 ? last : null, sinceLast: Number.isFinite(lastIndex) ? i - lastIndex : null });
  });
  return out;
}

export interface BuyPoint {
  date: string;
  answer: BuyAnswer;
  /** 可以买，但只能小额（反弹中，油价 / 通胀还在推或还押加息） */
  small: boolean;
  spxFromHigh: number | null;
  /** 3 个月内最深跌到多少、哪天 */
  troughPct: number | null;
  troughDate: string | null;
  ndxFromHigh: number | null;
  spreadBp: number | null;
  hawkCount: number;
  lastHawk: HawkTurn | null;
  /** 最近一次放鹰在 3 个月内 */
  hawkRecent: boolean;
  oil: number | null;
  oilChangePct: number | null;
  coreMonth: string | null;
  coreYoy: number | null;
  core3m: number | null;
  unemployment: number | null;
  claimsRisePct: number | null;
  hySpread: number | null;
  checks: { fallen: boolean; noHikes: boolean; oilOk: boolean | null; inflOk: boolean | null; jobsSoft: boolean | null; creditOk: boolean | null };
  /** 聪明钱报警：押加息 ≥ 75bp（回落到 50bp 以下才解除）→ 不准买入 */
  smartAlarm: boolean;
  /** 纳指收盘（回看用） */
  ndx: number | null;
}

const DAY = 86_400_000;
const shiftDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** 月度数据当天能不能看到：月初 + lagDays 之后才公布 */
function knownMonthly(rows: FredSeries | undefined, date: string, lagDays: number): FredSeries {
  return (rows ?? []).filter(([month]) => shiftDays(month, lagDays) <= date);
}

/** 在 date 那天能看到的核心通胀：同比、近 3 个月年化（%） */
function coreInflation(rows: FredSeries | undefined, date: string): { month: string; yoy: number; ann3: number } | null {
  const known = knownMonthly(rows, date, 45);
  if (known.length < 13) return null;
  const last = known[known.length - 1];
  return {
    month: last[0].slice(0, 7),
    yoy: (last[1] / known[known.length - 13][1] - 1) * 100,
    ann3: ((last[1] / known[known.length - 4][1]) ** 4 - 1) * 100,
  };
}

function jobsSnapshot(series: FedWatchData['series'], date: string, rules = BUY_RULES): { unemployment: number | null; claimsRisePct: number | null; soft: boolean | null } {
  const un = knownMonthly(series.UNRATE, date, 36);
  let unemployment: number | null = null;
  let unRise: number | null = null;
  if (un.length >= 13) {
    unemployment = un[un.length - 1][1];
    const avg3 = un.slice(-3).reduce((sum, [, v]) => sum + v, 0) / 3;
    unRise = avg3 - Math.min(...un.slice(-13).map(([, v]) => v));
  }
  const claims = (series.ICSA ?? []).filter(([day]) => shiftDays(day, 5) <= date);
  let claimsRisePct: number | null = null;
  if (claims.length >= 56) {
    const avg4 = (end: number) => claims.slice(end - 3, end + 1).reduce((sum, [, v]) => sum + v, 0) / 4;
    const lastIndex = claims.length - 1;
    let low = Infinity;
    for (let j = lastIndex - 51; j <= lastIndex; j += 1) low = Math.min(low, avg4(j));
    claimsRisePct = (avg4(lastIndex) / low - 1) * 100;
  }
  const soft = unRise === null && claimsRisePct === null ? null
    : (unRise ?? 0) >= rules.joblessRisePp || (claimsRisePct ?? 0) >= rules.claimsRisePct;
  return { unemployment, claimsRisePct, soft };
}

/** 标普交易日逐天算（从 from 起） */
export function buyHistory(data: FedWatchData | null, from = '2026-01-01', rules = BUY_RULES): BuyPoint[] {
  const series = data?.series;
  const spx = series?.SP500;
  if (!series || !spx?.length) return [];
  const hawk = hawkTurns(series.DGS2, rules);
  // 每天离一年高点多少：整条序列先算好，「3 个月内最深」不受 from 影响
  const drawdowns = spx.map(([, value], i) => {
    let high = -Infinity;
    for (let j = Math.max(0, i - 251); j <= i; j += 1) high = Math.max(high, spx[j][1]);
    return (value / high - 1) * 100;
  });
  const out: BuyPoint[] = [];
  spx.forEach(([date], i) => {
    if (date < from) return;
    const spxFromHigh = drawdowns[i];
    const ndxFromHigh = fromHigh(series.NASDAQ100, date);
    const y2 = valueAt(series.DGS2, date);
    const upper = valueAt(series.DFEDTARU, date);
    const lower = valueAt(series.DFEDTARL, date);
    const spreadBp = y2 !== null && upper !== null && lower !== null ? (y2 - (upper + lower) / 2) * 100 : null;
    const hawkRow = [...hawk].reverse().find((row) => row.date <= date) ?? null;
    const hawkCount = hawkRow?.count ?? 0;
    const hawkRecent = hawkRow !== null && hawkRow.sinceLast !== null && hawkRow.sinceLast <= rules.hawkRecentDays;
    const oil = valueAt(series.DCOILWTICO, date);
    const oilThen = i >= rules.oilWindow ? valueAt(series.DCOILWTICO, spx[i - rules.oilWindow][0]) : null;
    const oilChangePct = oil !== null && oilThen ? (oil / oilThen - 1) * 100 : null;
    const core = coreInflation(series.CPILFESL, date);
    const jobs = jobsSnapshot(series, date, rules);
    const hySpread = valueAt(series.BAMLH0A0HYM2, date);
    const fallenNow = spxFromHigh !== null && spxFromHigh <= -rules.fallenPct;
    let troughPct = spxFromHigh;
    let troughDate = date;
    for (let j = Math.max(0, i - rules.fallenLookback + 1); j < i; j += 1) {
      if (drawdowns[j] < troughPct) {
        troughPct = drawdowns[j];
        troughDate = spx[j][0];
      }
    }
    const fallen = troughPct !== null && troughPct <= -rules.fallenPct;
    const noHikes = spreadBp === null || spreadBp < rules.hikeSpreadBp;
    const oilOk = oilChangePct === null ? null : oilChangePct <= 0;
    const inflOk = core ? core.ann3 <= core.yoy + rules.inflSlackPp || core.ann3 <= rules.inflOkPct : null;
    const creditOk = hySpread === null ? null : hySpread < rules.creditStressPct;
    const stillFighting = out.at(-1)?.answer === 'fight' && spreadBp !== null && spreadBp >= rules.hikeExitBp;
    const smartAlarm = spreadBp !== null && (spreadBp >= rules.alarmSpreadBp || ((out.at(-1)?.smartAlarm ?? false) && spreadBp >= rules.alarmExitBp));
    const macroOk = oilOk !== false && inflOk !== false;
    let answer: BuyAnswer = 'hold';
    if (!fallen && (!noHikes || stillFighting)) answer = 'fight';
    else if (fallenNow && !macroOk) answer = 'wait';
    else if (fallen) answer = smartAlarm ? 'wait' : 'buy';
    out.push({
      date, answer, small: answer === 'buy' && (!macroOk || !noHikes), spxFromHigh, troughPct, troughDate, ndxFromHigh, spreadBp, hawkCount, lastHawk: hawkRow?.last ?? null, hawkRecent,
      oil, oilChangePct, coreMonth: core?.month ?? null, coreYoy: core?.yoy ?? null, core3m: core?.ann3 ?? null,
      unemployment: jobs.unemployment, claimsRisePct: jobs.claimsRisePct, hySpread,
      checks: { fallen, noHikes, oilOk, inflOk, jobsSoft: jobs.soft, creditOk },
      smartAlarm,
      ndx: valueAt(series.NASDAQ100, date),
    });
  });
  return out;
}

export interface BuyText {
  title: string;
  why: string;
  action: string;
}

const pctText = (value: number | null) => (value === null ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)}%`);

/** 「标普 11/20 跌到 −11.6%，现在 −6.7%」；还在最低附近就只说现在 */
function troughText(point: BuyPoint): string {
  const now = `标普离一年高点 ${pctText(point.spxFromHigh)}，纳指 ${pctText(point.ndxFromHigh)}`;
  if (point.troughPct === null || point.troughDate === null || point.troughDate === point.date || point.spxFromHigh === null || point.spxFromHigh - point.troughPct < 1) return now;
  return `标普 ${point.troughDate.slice(5).replace('-', '/')} 跌到过 ${pctText(point.troughPct)}，现在反弹到 ${pctText(point.spxFromHigh)}（纳指 ${pctText(point.ndxFromHigh)}）`;
}

/** 报警的说法：超过 75bp 报警线；或已经回落到 75bp 以下、但还没到 50bp 解除线（报警有「回落到 50bp 以下才解除」的缓冲） */
export function alarmStatusText(spreadBp: number | null | undefined): string {
  const bp = Math.round(spreadBp ?? 0);
  return bp >= BUY_RULES.alarmSpreadBp
    ? `超过 ${BUY_RULES.alarmSpreadBp}bp 报警线`
    : `报警还没解除：要回落到 ${BUY_RULES.alarmExitBp}bp 以下才解除，还差 ${Math.max(0, bp - BUY_RULES.alarmExitBp + 1)}bp`;
}

export function buyText(point: BuyPoint): BuyText {
  const fallenText = `标普离一年高点 ${pctText(point.spxFromHigh)}，纳指 ${pctText(point.ndxFromHigh)}`;
  const hikes = point.spreadBp === null ? '' : `市场押加息 ${Math.round(point.spreadBp)}bp（约 ${(point.spreadBp / 25).toFixed(1)} 次）`;
  switch (point.answer) {
    case 'fight':
      return {
        title: '是，现在买就是在跟美联储作对',
        why: `${fallenText}——还没跌到 10%，市场就${hikes.replace('市场', '')}${point.hawkCount > 0 ? `，这一轮第 ${point.hawkCount} 次放鹰` : ''}`,
        action: point.smartAlarm
          ? `跑：清掉 3 倍杠杆和期权，正股减仓，不准买入。押加息报警中（${alarmStatusText(point.spreadBp)}）、标普还没跌过一轮，2017 年以来这种时候之后 3 个月纳指 84% 会跌`
          : '拿了利润先走：清掉 3 倍杠杆和期权，正股减仓。等市场真跌下来、美联储没理由再紧了，再按阶梯买回来',
      };
    case 'buy': {
      const fell = troughText(point);
      if (!point.small) {
        return {
          title: '不算作对：可以按阶梯买',
          why: `${fell}——市场已经认输；油价没在涨、核心通胀没加速，美联储没理由再紧`,
          action: '按分档阶梯分批买，别一次打满。买完拿住，别被每天的涨跌带着走',
        };
      }
      const still = [
        point.checks.oilOk === false ? `油价 3 个月 ${pctText(point.oilChangePct)}` : '',
        point.checks.inflOk === false ? '核心通胀还在加速' : '',
        point.checks.noHikes ? '' : `市场还押加息 ${Math.round(point.spreadBp ?? 0)}bp`,
      ].filter(Boolean).join('、');
      return {
        title: '已经跌过一轮，美联储的话起效了：可以小额买',
        why: `${fell}；但${still}`,
        action: '按阶梯小额买，不加杠杆、不买期权。美联储的理由还没完全消失，可能还有第二跌，留好子弹',
      };
    }
    case 'wait': {
      if (point.smartAlarm) {
        return {
          title: '跌过一轮了，但聪明钱还在押大幅加息——不准买',
          why: `${troughText(point)}；但${hikes}，${alarmStatusText(point.spreadBp)}`,
          action: `不准买入：个股、指数、杠杆、期权、TQQQ 都不加。等押加息回落到 ${BUY_RULES.alarmExitBp}bp 以下再按阶梯买；VIX ≥ 30 的恐慌期例外，只准小额买指数（QQQM / VOO），不买个股、不加杠杆`,
        };
      }
      const reasons = [point.checks.oilOk === false ? `油价 3 个月 ${pctText(point.oilChangePct)}` : '', point.checks.inflOk === false ? '核心通胀在加速' : ''].filter(Boolean).join('、');
      return {
        title: '市场跌了，但美联储还没理由停——先别急',
        why: `${fallenText}，但${reasons}`,
        action: '现在买还是在跟美联储作对。等油价和通胀转头，或者到了恐慌档再按阶梯小额买',
      };
    }
    default:
      return {
        title: '没在作对，但也还不是买点',
        why: `${fallenText}${hikes ? `；${hikes}` : ''}`,
        action: '按规则不动：拿着的拿着，不追高、不抄底',
      };
  }
}

/** 实时指数（行情代理的 ^GSPC / ^NDX）；date = 美东日期 */
export interface LiveIndexLevels {
  date: string;
  spx: number | null;
  ndx: number | null;
}

/** FRED 收盘晚 1–2 天：把实时价当成「今天」接到标普 / 纳指序列后面（同一天就替换），只用来算现在离高点多少 */
export function withLiveIndex(data: FedWatchData | null, live: LiveIndexLevels | null): FedWatchData | null {
  if (!data || !live) return data;
  const append = (rows: FredSeries | undefined, value: number | null): FredSeries | undefined => {
    if (!rows?.length || value === null || !(value > 0)) return rows;
    const lastDate = rows[rows.length - 1][0];
    if (live.date < lastDate) return rows;
    return [...(live.date === lastDate ? rows.slice(0, -1) : rows), [live.date, value]];
  };
  return { ...data, series: { ...data.series, SP500: append(data.series.SP500, live.spx), NASDAQ100: append(data.series.NASDAQ100, live.ndx) } };
}

/** 某天之后纳指实际走了多少（数据不够就是 null） */
export function buyOutcome(points: BuyPoint[], date: string): { month1: number | null; month3: number | null; worstDrop: number | null } {
  const i = points.findIndex((point) => point.date >= date);
  const base = i >= 0 ? points[i].ndx : null;
  if (i < 0 || base === null) return { month1: null, month3: null, worstDrop: null };
  const at = (n: number) => (i + n < points.length && points[i + n].ndx !== null ? ((points[i + n].ndx as number) / base - 1) * 100 : null);
  const window = points.slice(i, i + 64).map((point) => point.ndx).filter((value): value is number => value !== null);
  return { month1: at(21), month3: at(63), worstDrop: window.length > 21 ? (Math.min(...window) / base - 1) * 100 : null };
}

/** 下一次议息会议（结束日 ≥ today），和最近一次已经开完的 */
export function meetingsAround(fomc: FomcMeeting[] | null | undefined, today: string): { next: FomcMeeting | null; last: FomcMeeting | null } {
  const list = fomc ?? [];
  return { next: list.find((meeting) => meeting.end >= today) ?? null, last: [...list].reverse().find((meeting) => meeting.end < today) ?? null };
}

/** 决议公布时刻：结束日美东下午 2 点（自动处理夏令时） */
export function fomcReleaseAt(end: string): Date {
  const hourInNewYork = (date: Date) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(date));
  const summer = new Date(`${end}T18:00:00Z`);
  return hourInNewYork(summer) === 14 ? summer : new Date(`${end}T19:00:00Z`);
}

/** 北京时间「12 月 10 日 周四 03:00」 */
export function beijingTime(date: Date): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.month} 月 ${parts.day} 日 ${parts.weekday} ${parts.hour}:${parts.minute}`;
}

/** 会后市场怎么读：会前最后一天 vs 之后最新的 6 个月押注，变了 ≥ 10bp 算偏鹰 / 偏鸽 */
export function meetingReaction(history: MptHistoryPoint[] | undefined, meeting: FomcMeeting | null): { before: number; after: number; afterDate: string; read: 'hawkish' | 'dovish' | 'inline' } | null {
  if (!history?.length || !meeting) return null;
  const before = [...history].reverse().find((point) => point.date < meeting.end && point.e6 !== null);
  const after = history.at(-1);
  if (!before || !after || after.date <= meeting.end || before.e6 === null || after.e6 === null) return null;
  const change = after.e6 - before.e6;
  return { before: before.e6, after: after.e6, afterDate: after.date, read: change >= 10 ? 'hawkish' : change <= -10 ? 'dovish' : 'inline' };
}

export interface FedView {
  asOf: string | null;
  rate: RatePoint | null;
  history: RatePoint[];
  /** 这次强逆风是哪天开始的 */
  strongSince: string | null;
  recession: RecessionCheck;
  /** 市场在押降息时：是哪种降息 */
  cutKind: CutKind;
  inflation: InflationRow[];
  drivers: string[];
  oil: OilBase | null;
  pricing: MarketPricing | null;
  expectation: ExpectationView | null;
  /** 现在买，是在跟美联储作对吗 */
  buy: BuyPoint | null;
}

export function buildFedView(data: FedWatchData | null, rules = FED_RULES): FedView | null {
  if (!data?.series) return null;
  const history = rateHistory(data.series, rules);
  const rate = lastOf(history) ?? null;
  let strongSince: string | null = null;
  if (rate?.light === 'strong') {
    for (let i = history.length - 1; i >= 0 && history[i].light === 'strong'; i -= 1) strongSince = history[i].date;
  }
  const recession = recessionCheck(data.series, rules);
  const pricing = marketPricing(data.mpt);
  const pricingCuts = (rate?.light === 'tailwind') || (pricing?.peak ? pricing.peak.moves <= -1 : false);
  let cutKind: CutKind = 'none';
  if (pricingCuts) cutKind = recession.level === 'recession' ? 'recession' : recession.level === 'watch' ? 'unclear' : 'preventive';
  const inflation = inflationBreakdown(data.series, rules);
  const drivers = inflation.filter((row) => row.pushing).map((row) => row.label);
  return { asOf: rate?.date ?? null, rate, history, strongSince, recession, cutKind, inflation, drivers, oil: oilBaseEffect(data.series.DCOILWTICO), pricing, expectation: expectationView(data, rules), buy: buyHistory(data, shiftDays(rate?.date ?? '2026-01-01', -10)).at(-1) ?? null };
}

export interface FedLadderNote {
  level: BuyAnswer;
  text: string;
  /** 两侧警示栏用的短句 */
  short: string;
}

/**
 * 接到分档上：和美联储页同一个答案（现在买是不是在跟美联储作对）。
 *   · 恐慌档（第 2 档以上）：用户定的规则——恐慌就按阶梯分批买，不看加息；只有「先别急」时提醒小额。
 */
export function fedLadderNote(point: (Pick<BuyPoint, 'answer' | 'small'> & { smartAlarm?: boolean }) | null | undefined, tier: number | null | undefined): FedLadderNote | null {
  const answer = point?.answer;
  if (!answer || answer === 'hold') return null;
  const panic = tier != null && tier >= 2;
  if (answer === 'fight') {
    return { level: 'fight', short: '现在买 = 跟美联储作对：没跌过一轮还押加息', text: '现在买就是在跟美联储作对：标普 3 个月内没跌到过 10%，市场还押着加息。2017 年以来这种时候，之后 3 个月纳指一半会跌（在高位时 72%）。拿了利润先走，清掉 3 倍杠杆和期权，正股减仓' };
  }
  if (answer === 'wait' && point?.smartAlarm) {
    return panic
      ? { level: 'wait', short: '恐慌了，但债券还押大幅加息：只准小额买指数', text: '已经恐慌了，但债券还押着 75bp 以上的加息（聪明钱报警）：只准按阶梯小额买指数（QQQM / VOO），不买个股、不加杠杆、不开 TQQQ、不买期权' }
      : { level: 'wait', short: '聪明钱报警：押加息超 75bp，不准买', text: '债券还押着 75bp 以上的加息（聪明钱报警）：不准买入。历史上这时候就算标普已经跌过 10%，之后 3 个月纳指中位数还是跌的' };
  }
  if (answer === 'wait') {
    return { level: 'wait', short: '跌了但美联储还没理由停：先别急', text: panic ? '已经恐慌了，但油价 / 通胀还在给美联储加息的理由：按阶梯只买小额，别一次打满' : '市场还在跌，油价 / 通胀还在给美联储加息的理由——现在买还是在作对，先别急' };
  }
  if (point?.small) {
    return { level: 'buy', short: '跌过一轮了：可以小额买，不加杠杆', text: '已经跌过一轮，美联储的话起效了：可以按阶梯小额买，不加杠杆、不买期权。通胀 / 加息押注还没退，可能还有第二跌，留好子弹' };
  }
  return { level: 'buy', short: '不算跟美联储作对：可以按阶梯买', text: '不算跟美联储作对：市场已经认输，油价和通胀也没给美联储加息的理由。按分档阶梯分批买，别一次打满' };
}

// ── 聪明钱：债券在押什么？（2026-12-08 用户要求）──
//   债券市场（2 年期国债）总是比美联储先动：2026 年 3/5 第一次放鹰，美联储 9/17 才真加息。股市反应得更晚，这期间纳指还在涨。
//   所以不是债券一动就清仓，而是看押注有多大：押加息（2 年期 − 政策利率中值）≥ 75bp → 报警，不准买入（回落到 50bp 以下才解除）；
//   标普还没跌过 10% 就报警 → 跑（清杠杆和期权、正股减仓）。VIX ≥ 30 的恐慌期例外：只准小额买指数（越恐慌越买指数，指数先涨），不买个股、不加杠杆。

/**
 * 回测（纳指 100 / QQQ，每个交易日，之后 3 个月、6 个月；crash15 = 之后 6 个月里跌超 15% 的比例）。
 * site = 网站口径（2 年期 − 政策利率中值，2009–2026）；bill = 2 年期 − 3 个月国库券（财政部数据，1999–2026，近似）。
 * 「跌过」= 3 个月内标普离一年高点跌到过 10%；恐慌 = VIX ≥ 30 且标普离高点 ≥ 10%。脚本：scratchpad smart_bt4.py。
 */
export const SMART_MONEY_BACKTEST = [
  { key: 'calm', label: '押加息 < 50bp', site: { days: 1959, fwd3m: 6.6, downOdds: 16, fwd6m: 13.1, crash15: 11 }, bill: { days: 4059, fwd3m: 5.8, downOdds: 23, fwd6m: 11.1, crash15: 15 } },
  { key: 'watch', label: '50–75bp', site: { days: 309, fwd3m: 5.9, downOdds: 27, fwd6m: 10.3, crash15: 25 }, bill: { days: 1500, fwd3m: 2.9, downOdds: 34, fwd6m: 5.9, crash15: 22 } },
  { key: 'alarmHigh', label: '≥ 75bp，标普还没跌过 10%', site: { days: 118, fwd3m: -6.4, downOdds: 71, fwd6m: -4.0, crash15: 68 }, bill: { days: 575, fwd3m: 1.1, downOdds: 46, fwd6m: 4.3, crash15: 11 } },
  { key: 'alarmFallen', label: '≥ 75bp，标普跌过 10%，VIX < 30', site: { days: 178, fwd3m: -3.0, downOdds: 61, fwd6m: -3.6, crash15: 35 }, bill: { days: 524, fwd3m: -6.5, downOdds: 61, fwd6m: -8.0, crash15: 57 } },
  { key: 'alarmPanic', label: '≥ 75bp，恐慌（VIX ≥ 30）', site: { days: 40, fwd3m: 1.2, downOdds: 45, fwd6m: -0.7, crash15: 32 }, bill: { days: 143, fwd3m: 0.8, downOdds: 50, fwd6m: 14.4, crash15: 40 } },
  { key: 'calmPanic', label: '对照：< 75bp 的恐慌', site: { days: 70, fwd3m: 24.8, downOdds: 0, fwd6m: 38.6, crash15: 9 }, bill: { days: 394, fwd3m: 15.2, downOdds: 8, fwd6m: 24.3, crash15: 12 } },
] as const;

export type SmartMoneyLevel = 'calm' | 'watch' | 'alarm';

export interface SmartMoneyEvent {
  date: string;
  kind: 'hawk' | 'hike' | 'cut';
  /** 放鹰：这一轮第几次 */
  nth?: number;
  /** 放鹰：2 年期一周涨了多少；加/降息：动了多少 bp */
  moveBp: number;
  y2: number | null;
  y10: number | null;
  ndxFromHigh: number | null;
}

export interface SmartMoneyView {
  asOf: string;
  spreadBp: number | null;
  y2: number | null;
  y10: number | null;
  upper: number | null;
  lower: number | null;
  level: SmartMoneyLevel;
  /** 这一轮第 1 次放鹰的日子；没在一轮里 = null */
  roundStart: string | null;
  /** 这一轮之后美联储第一次真加息 */
  firstHike: string | null;
  /** 债券比美联储早了多少天（没加息 = 到今天押了多少天） */
  leadDays: number | null;
  /** 这一轮期间纳指从起点涨到最高涨了多少、哪天 */
  ndxRun: { fromPct: number; peakDate: string } | null;
  y2Start: number | null;
  y10Start: number | null;
  events: SmartMoneyEvent[];
  chart: { date: string; y2: number | null; y10: number | null; upper: number | null; lower: number | null }[];
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

export function smartMoneyView(data: FedWatchData | null, alarm: boolean | null = null, rules = BUY_RULES): SmartMoneyView | null {
  const series = data?.series;
  const dgs2 = series?.DGS2;
  if (!series || !dgs2?.length) return null;
  const asOf = dgs2[dgs2.length - 1][0];
  const y2 = dgs2[dgs2.length - 1][1];
  const upper = valueAt(series.DFEDTARU, asOf);
  const lower = valueAt(series.DFEDTARL, asOf);
  const spreadBp = upper !== null && lower !== null ? (y2 - (upper + lower) / 2) * 100 : null;
  const level: SmartMoneyLevel = alarm || (spreadBp !== null && spreadBp >= rules.alarmSpreadBp) ? 'alarm' : spreadBp !== null && spreadBp >= rules.alarmExitBp ? 'watch' : 'calm';
  const hawk = hawkTurns(dgs2, rules);
  const count = hawk.at(-1)?.count ?? 0;
  const hawkEvents = hawk.filter((row) => row.last && row.last.date === row.date).map((row) => row.last as HawkTurn);
  const round = count > 0 ? hawkEvents.slice(-count) : [];
  const roundStart = round[0]?.date ?? null;
  const moves: SmartMoneyEvent[] = [];
  const up = series.DFEDTARU ?? [];
  for (let i = 1; i < up.length; i += 1) {
    if (up[i][1] === up[i - 1][1]) continue;
    const diff = Math.round((up[i][1] - up[i - 1][1]) * 100);
    moves.push({ date: up[i][0], kind: diff > 0 ? 'hike' : 'cut', moveBp: diff, y2: valueAt(dgs2, up[i][0]), y10: valueAt(series.DGS10, up[i][0]), ndxFromHigh: fromHigh(series.NASDAQ100, up[i][0]) });
  }
  const firstHike = roundStart ? moves.find((move) => move.kind === 'hike' && move.date > roundStart)?.date ?? null : null;
  const leadDays = roundStart ? daysBetween(roundStart, firstHike ?? asOf) : null;
  let ndxRun: SmartMoneyView['ndxRun'] = null;
  const ndx = series.NASDAQ100 ?? [];
  if (roundStart) {
    const base = valueAt(ndx, roundStart);
    const after = ndx.filter(([date]) => date >= roundStart);
    const peak = after.reduce<[string, number] | null>((best, row) => (best === null || row[1] > best[1] ? row : best), null);
    if (base && peak) ndxRun = { fromPct: (peak[1] / base - 1) * 100, peakDate: peak[0] };
  }
  const events: SmartMoneyEvent[] = [
    ...round.map((turn) => ({ date: turn.date, kind: 'hawk' as const, nth: turn.nth, moveBp: turn.jumpBp, y2: valueAt(dgs2, turn.date), y10: valueAt(series.DGS10, turn.date), ndxFromHigh: fromHigh(series.NASDAQ100, turn.date) })),
    ...moves.filter((move) => roundStart !== null && move.date >= roundStart),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const from = shiftDays(roundStart ?? shiftDays(asOf, -300), -45);
  const chart = dgs2.filter(([date]) => date >= from).map(([date, value]) => ({
    date, y2: value, y10: valueAt(series.DGS10, date), upper: valueAt(series.DFEDTARU, date), lower: valueAt(series.DFEDTARL, date),
  }));
  return {
    asOf, spreadBp, y2, y10: valueAt(series.DGS10, asOf), upper, lower, level, roundStart, firstHike, leadDays, ndxRun,
    y2Start: roundStart ? valueAt(dgs2, roundStart) : null, y10Start: roundStart ? valueAt(series.DGS10, roundStart) : null, events, chart,
  };
}

/** 「聪明钱提前动了」那一句 */
export function smartMoneyLead(view: SmartMoneyView): string | null {
  if (!view.roundStart || view.leadDays === null) return null;
  const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  const run = view.ndxRun && view.ndxRun.fromPct >= 1 ? `；这期间纳指还涨了 ${view.ndxRun.fromPct.toFixed(0)}%（到 ${md(view.ndxRun.peakDate)}）——股市比债券反应得晚` : '';
  const start = view.y2Start !== null ? `（2 年期 ${view.y2Start.toFixed(2)}%）` : '';
  if (view.firstHike) {
    return `聪明钱提前动了：${md(view.roundStart)} 债券开始押加息${start}，美联储 ${md(view.firstHike)} 才真加息——早了 ${view.leadDays} 天（约 ${Math.round(view.leadDays / 30)} 个月）${run}`;
  }
  return `聪明钱已经押加息 ${view.leadDays} 天了：从 ${md(view.roundStart)} 第 1 次放鹰起${start}，美联储还没真加息${run}`;
}

/**
 * 买入锁：聪明钱报警时个股、杠杆、期权、TQQQ 一律不买；指数（QQQM / VOO）平时也不买（noBuy），
 * 恐慌期（VIX ≥ 30 且标普离高点 ≥ 10%）例外：只准小额买指数（用户 2026-12-08：越恐慌越买指数，指数先涨）。
 */
export interface SmartMoneyBlock {
  /** 指数也不准买；false = 恐慌期，只准小额买指数 */
  noBuy: boolean;
  noLever: boolean;
  text: string;
  short: string;
}

export function smartMoneyBlock(point: Pick<BuyPoint, 'smartAlarm' | 'spreadBp'> | null | undefined, vix: number | null | undefined, spyDrawdownPct: number | null | undefined): SmartMoneyBlock | null {
  if (!point?.smartAlarm) return null;
  const bp = point.spreadBp === null ? '' : ` ${Math.round(point.spreadBp)}bp`;
  const panic = typeof vix === 'number' && vix >= 30 && typeof spyDrawdownPct === 'number' && spyDrawdownPct <= -10;
  if (panic) {
    return { noBuy: false, noLever: true, short: '债券报警 · 恐慌期只买指数', text: `债券还押加息${bp}（≥ 75bp，聪明钱报警），但已经恐慌（VIX ≥ 30）：只准小额买指数（QQQM / VOO），不买个股、不加杠杆、不开 TQQQ、不买期权` };
  }
  return { noBuy: true, noLever: true, short: `债券报警：押加息${bp}`, text: `债券还押加息${bp}（≥ 75bp，聪明钱报警）：不准买入，等回落到 50bp 以下` };
}

// ── 转鸽进度（2026-12-10 用户要求）──
//   股市不等美联储降息、也不等它嘴上改口，而是在「债券不再押加息」时就开始涨。最准的一条：2 年期国债跌破政策利率上限（市场开始押降息）。
//   只在「美联储最近一次动利率是加息」时看（已经在降息了就不算转鸽）。三步：
//     1. 报警解除：押加息（2 年期 − 政策利率中值）< 50bp；
//     2. 快转鸽：2 年期 < 政策利率上限 + 25bp；
//     3. 转鸽确认：2 年期 < 政策利率上限。衰退检查亮红灯时是衰退型，别当买点（2000 年那次就是）。
export const PIVOT_RULES = { nearAboveUpperBp: 25 } as const;

/**
 * 历次加息周期：2 年期跌破政策利率上限那天（scratchpad cycles2.py；1994–2023，政策利率按历史记录，纳指 100）。
 * 5 次对 4 次；2000 年泡沫破裂 + 衰退，降息以后又跌了快 2 年。
 */
export const PIVOT_HISTORY = [
  { cycle: '1994–95', date: '1995-05-25', leadDays: 42, ndx12m: 38, note: '软着陆，预防式降息' },
  { cycle: '1999–2000', date: '2000-06-05', leadDays: 212, ndx12m: -48, note: '泡沫破裂 + 衰退：错了' },
  { cycle: '2004–06', date: '2006-06-29', leadDays: 446, ndx12m: 23, note: '停在高位 15 个月，次贷爆了才降' },
  { cycle: '2015–18', date: '2018-12-31', leadDays: 212, ndx12m: 38, note: '纳指最低点（12/24）后 1 周；鲍威尔 1/4 才改口' },
  { cycle: '2022–23', date: '2022-12-14', leadDays: 644, ndx12m: 42, note: '比纳指最低点（12/28）早 2 周；比最后一次加息还早 7 个月' },
] as const;

export type PivotStage = 'off' | 'hiking' | 'near' | 'pivot';

export interface FedPivot {
  stage: PivotStage;
  asOf: string;
  y2: number;
  upper: number;
  lower: number;
  /** 最近一次动利率 */
  lastMove: { date: string; bp: number } | null;
  steps: { key: 'clear' | 'near' | 'pivot'; label: string; y2Below: number; reached: boolean }[];
  recession: RecessionCheck['level'];
  title: string;
  action: string;
}

export function fedPivot(data: FedWatchData | null, rules = PIVOT_RULES, buyRules = BUY_RULES): FedPivot | null {
  const series = data?.series;
  const dgs2 = series?.DGS2;
  if (!series || !dgs2?.length) return null;
  const [asOf, y2] = dgs2[dgs2.length - 1];
  const upper = valueAt(series.DFEDTARU, asOf);
  const lower = valueAt(series.DFEDTARL, asOf);
  if (upper === null || lower === null) return null;
  const up = series.DFEDTARU ?? [];
  let lastMove: FedPivot['lastMove'] = null;
  for (let i = up.length - 1; i > 0; i -= 1) {
    if (up[i][1] !== up[i - 1][1]) { lastMove = { date: up[i][0], bp: Math.round((up[i][1] - up[i - 1][1]) * 100) }; break; }
  }
  const mid = (upper + lower) / 2;
  const steps: FedPivot['steps'] = [
    { key: 'clear', label: '报警解除（押加息 < 50bp）', y2Below: mid + buyRules.alarmExitBp / 100, reached: false },
    { key: 'near', label: '快转鸽（离政策利率上限 < 25bp）', y2Below: upper + rules.nearAboveUpperBp / 100, reached: false },
    { key: 'pivot', label: '转鸽确认（跌破政策利率上限）', y2Below: upper, reached: false },
  ];
  for (const step of steps) step.reached = y2 < step.y2Below;
  const recession = recessionCheck(series).level;
  const hiking = lastMove !== null && lastMove.bp > 0;
  const stage: PivotStage = !hiking ? 'off' : y2 < upper ? 'pivot' : y2 < upper + rules.nearAboveUpperBp / 100 ? 'near' : 'hiking';
  const p = (v: number) => `${v.toFixed(2)}%`;
  const texts: Record<PivotStage, { title: string; action: string }> = {
    off: { title: '美联储最近一次是降息，不在加息周期里', action: '转鸽进度只在加息周期里看' },
    hiking: {
      title: `还没转鸽：2 年期 ${p(y2)}，要跌到 ${p(upper + rules.nearAboveUpperBp / 100)} 以下才算快转鸽、跌破 ${p(upper)} 才算转鸽确认`,
      action: '按聪明钱卡片的规则做；不用等美联储讲话，债券一转这里就提醒',
    },
    near: {
      title: `快转鸽了：2 年期 ${p(y2)}，离政策利率上限 ${p(upper)} 不到 ${rules.nearAboveUpperBp}bp`,
      action: '准备好要买的指数和分批计划，等 2 年期跌破政策利率上限确认',
    },
    pivot: recession === 'recession'
      ? { title: `转鸽了，但是衰退型：2 年期 ${p(y2)} 跌破政策利率上限 ${p(upper)}，衰退检查亮红灯`, action: '别当买点（2000、2007 年降息以后又跌了很久）。等衰退检查转好再按阶梯买指数' }
      : { title: `转鸽确认：2 年期 ${p(y2)} 跌破政策利率上限 ${p(upper)}，市场开始押降息`, action: '历史上 5 次对 4 次：按阶梯分批买指数（QQQM / VOO），不加杠杆起步' },
  };
  return { stage, asOf, y2, upper, lower, lastMove, steps, recession, ...texts[stage] };
}
