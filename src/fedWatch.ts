// 美联储观察（2026-12-05 和用户讨论后定的规则）：
//   · 利率逆风灯：只看「市场押的利率」——2 年期国债 − 政策利率中值（押加息还是降息、押多少），
//     和 2 年期一个月（21 个交易日）内改了多少（预期突然往上改才伤股票）。两个一起才是强逆风。
//   · 这盏灯是「减速器」不是「卖出扳机」：恐慌档（第 2 档以上）按分档阶梯分批买，不看加息；
//     第 0 / 1 档本来就不让加杠杆，强逆风时再提示「手里的 3 倍和期权考虑先减」。
//   · 降息类型灯：预防型降息（经济还行）股市涨；衰退型降息（失业率上来、信用收紧）降息了还在跌。
//   · 通胀拆解：这次是谁在推 CPI（能源 / 房租 / 工资 / 核心）。
// 数据由服务器抓（deploy/fed-watch.mjs），这里只算。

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

// ── 一句话结论：现在是风险还是机会（2026-12-06 用户要求：简单，回看任何一天都能说清楚）──
//   · 美联储这边看「市场押未来 6 个月加 / 降多少」（亚特兰大联储押注）：≥ +25bp（至少一次加息）= 押加息；≤ −25bp = 押降息。
//   · 市场这边看纳指 100 两个月（42 个交易日）涨跌 ±5%。
//   · 押加息、市场没跌、离一年高点不到 8% → 风险（押加息越来越多市场还在涨 = 不太对）；
//     市场跌了、但没在押加息 → 机会（押降息市场还在跌 = 不太对，拿住、按阶梯加）；其余中性。
//   · 结论出来后至少保持 10 个交易日，不来回跳。

export const REGIME_RULES = {
  e6Bp: 25,
  window: 42,
  marketPct: 5,
  /** 已经离高点超过这么多 %，就不再喊风险（跌下来了） */
  riskMaxFromHighPct: 8,
  holdDays: 10,
} as const;

/**
 * 回测：2023-03 ~ 2026-09 每天的结论 × 纳指 100 之后 63 个交易日（中位数）；worstDrop = 期间最大回撤的中位数。
 * 只有 3 年多、偏牛市，没有 2022 年那种一路加息一路跌的熊市。
 */
export const REGIME_BACKTEST = {
  all: { days: 861, fwd3m: 5.9, downOdds: 23, worstDrop: -4.0 },
  risk: { days: 77, fwd3m: -2.4, downOdds: 66, worstDrop: -8.1 },
  neutral: { days: 620, fwd3m: 5.2, downOdds: 23, worstDrop: -3.9 },
  opportunity: { days: 122, fwd3m: 14.3, downOdds: 2, worstDrop: -2.6 },
} as const;

export type RegimeLevel = 'risk' | 'opportunity' | 'neutral';

export interface RegimePoint {
  date: string;
  level: RegimeLevel;
  /** 当天单看的结论（没有 10 天保持） */
  rawLevel: RegimeLevel;
  fed: 'hawkish' | 'dovish' | 'flat';
  market: 'up' | 'down' | 'flat';
  e6: number | null;
  /** 纳指两个月涨跌 % */
  ndxChange: number | null;
  ndxFromHigh: number | null;
  ndx: number | null;
}

export function regimeHistory(data: FedWatchData | null, rules = REGIME_RULES): RegimePoint[] {
  const history = data?.mpt?.history ?? [];
  const ndx = data?.series.NASDAQ100;
  const out: RegimePoint[] = [];
  let level: RegimeLevel | null = null;
  let age = 0;
  history.forEach((point, i) => {
    const then = i >= rules.window ? history[i - rules.window] : null;
    const nowValue = valueAt(ndx, point.date);
    const thenValue = then ? valueAt(ndx, then.date) : null;
    const ndxChange = nowValue !== null && thenValue ? (nowValue / thenValue - 1) * 100 : null;
    const ndxFromHigh = fromHigh(ndx, point.date);
    if (point.e6 === null || ndxChange === null) return;
    const fed = point.e6 >= rules.e6Bp ? 'hawkish' : point.e6 <= -rules.e6Bp ? 'dovish' : 'flat';
    const market = ndxChange >= rules.marketPct ? 'up' : ndxChange <= -rules.marketPct ? 'down' : 'flat';
    const nearTop = ndxFromHigh !== null && ndxFromHigh >= -FED_RULES.nearHighPct && fed === 'hawkish';
    const riskZone = ndxFromHigh !== null && ndxFromHigh > -rules.riskMaxFromHighPct;
    const rawLevel: RegimeLevel = (fed === 'hawkish' && market !== 'down' && riskZone) || nearTop ? 'risk'
      : market === 'down' && fed !== 'hawkish' ? 'opportunity' : 'neutral';
    if (level === null || rawLevel === level) {
      level = level ?? rawLevel;
      age += 1;
    } else if (level === 'neutral' || age >= rules.holdDays) {
      level = rawLevel;
      age = 0;
    } else {
      age += 1;
    }
    out.push({ date: point.date, level, rawLevel, fed, market, e6: point.e6, ndxChange, ndxFromHigh, ndx: nowValue });
  });
  return out;
}

export interface RegimeText {
  title: string;
  detail: string;
  action: string;
  /** 押注和股价走反了 */
  divergence: boolean;
}

const bp = (value: number | null) => (value === null ? '—' : `${value > 0 ? '+' : ''}${Math.round(value)}bp`);
const pct = (value: number | null) => (value === null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(1)}%`);
const hikes = (value: number) => (Math.abs(value) / 25).toFixed(1).replace(/\.0$/, '');

export function regimeText(point: RegimePoint): RegimeText {
  const e6 = point.e6 ?? 0;
  const fedText = point.fed === 'hawkish' ? `市场押未来半年加息 ${bp(e6)}（约 ${hikes(e6)} 次）`
    : point.fed === 'dovish' ? `市场押未来半年降息 ${bp(e6)}（约 ${hikes(e6)} 次）` : `市场押未来半年利率基本不动（${bp(e6)}）`;
  const detail = `${fedText}，纳指两个月 ${pct(point.ndxChange)}，离一年高点 ${pct(point.ndxFromHigh)}`;
  if (point.level === 'risk') {
    const up = point.market === 'up';
    return {
      title: up ? '风险：押加息，市场还在涨——不太对' : '风险：市场在押加息，股价还没反应',
      detail,
      action: '别追高。清掉 3 倍杠杆和期权，正股考虑减仓；等跌下来到恐慌档，再按阶梯买回来',
      divergence: up,
    };
  }
  if (point.level === 'opportunity') {
    const dovish = point.fed === 'dovish';
    return {
      title: dovish ? '机会：押降息，市场却在跌——不太对' : '机会：跌了，但不是加息押注造成的',
      detail,
      action: '跌不是因为利率。拿住筹码别割肉，按分档阶梯分批加，别一次打满',
      divergence: dovish,
    };
  }
  if (point.fed === 'hawkish' && (point.market === 'down' || (point.ndxFromHigh ?? 0) <= -REGIME_RULES.riskMaxFromHighPct)) {
    return { title: '中性：跌得有原因——市场在消化加息', detail, action: '这不是背离。别提前抄底，也别恐慌卖；等恐慌档再按阶梯买', divergence: false };
  }
  if (point.fed === 'dovish' && point.market !== 'down') {
    return { title: '中性偏顺：押降息，市场在涨', detail, action: '拿着就好，别因为顺风去加杠杆', divergence: false };
  }
  return { title: '中性：没有明显信号', detail, action: '没信号就不动', divergence: false };
}

/** 某天给出结论后，纳指实际走了多少（数据不够就是 null） */
export function regimeOutcome(points: RegimePoint[], date: string): { month1: number | null; month3: number | null; worstDrop: number | null } {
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
  return { asOf: rate?.date ?? null, rate, history, strongSince, recession, cutKind, inflation, drivers, oil: oilBaseEffect(data.series.DCOILWTICO), pricing, expectation: expectationView(data, rules) };
}

export interface FedLadderNote {
  level: 'top' | 'strong' | 'headwind' | 'panic';
  text: string;
}

/**
 * 接到分档上：只在利率逆风 / 强逆风 / 见顶风险时说话。
 *   · 第 0 / 1 档：本来就不让加杠杆。见顶风险（高位 + 还押加息，2026-12-05 用户要求）：清掉杠杆和期权、正股考虑减仓或清仓；
 *     强逆风：提示减手里的 3 倍和期权（不强制）。
 *   · 第 2 档以上（恐慌）：用户定的规则——恐慌就按阶梯分批买，不管加息。
 */
export function fedLadderNote(light: RateLight | null | undefined, tier: number | null | undefined, topRisk = false): FedLadderNote | null {
  if (light !== 'strong' && light !== 'headwind' && !topRisk) return null;
  if (tier != null && tier >= 2) {
    return { level: 'panic', text: '利率还是逆风，但已经恐慌了：按分档阶梯分批买，不看加息；加息周期里的熊市常跌好几轮，别一次打满' };
  }
  if (topRisk) {
    return { level: 'top', text: '见顶风险：纳指在高位，市场还押着 6 个月内再加息——就算只加 25bp 也是风险。2023 和 2026 年出现的 4 次，之后半年内纳指都回撤了 6%–18%。清掉 3 倍杠杆和期权，正股考虑减仓或清仓，等恐慌档再按阶梯买回来' };
  }
  if (light === 'strong') {
    return { level: 'strong', text: '利率强逆风：市场这一个月突然押更多加息，历史上接下来 3 个月纳指中位数 −4.4%。不加任何杠杆，手里的 3 倍杠杆和期权考虑先减' };
  }
  return { level: 'headwind', text: '利率逆风：市场在押加息。这一档本来就不加杠杆，别手痒' };
}
