// QQQ 和 SPY 的涨幅差（2026-11-23 用户要求）。以 SPY 为基准：
//   · 主指标 = 年涨幅差（QQQ 今年涨幅 − SPY 今年涨幅，单位：点）。多 3～5 点还能接受；
//     多 5 点以上算超涨（要么 SPY 补涨，要么 QQQ 补跌）；多 10 点以上要赶紧减 QQQ / TQQQ / 科技股。
//   · 超跌也只看年涨幅差（少 5 点以上），不看回撤：QQQ 先超涨 15 点再多跌 15 点，只是回到同步，不算超跌。
//   · 记住上一轮：最近一年里「从低点反弹起算」QQQ 比 SPY 多涨得最多的那一段
//     （2026 年：3/30 低点 → 6/18，QQQ +32.7% vs SPY +18.2%，超涨 14.5 点），拿来和现在比。
//   · 回落段：SPY 52 周高点以来，QQQ 比 SPY 多跌多少。
// 用复权收盘（含分红），和券商年 K 线上看到的涨幅一致；只看已收完的日线。只提醒，不下单。

export const QQQ_SPY_LEVELS = Object.freeze({ ok: 3, warn: 5, urgent: 10 });

/** 回看多少个交易日找「上一轮」（约一年）；反弹起点在峰值前多少个交易日里找最低点（约半年） */
const EPISODE_LOOKBACK = 252;
const RALLY_BASE_WINDOW = 126;
/** SPY 离高点跌超过这个才写回落段 */
const DECLINE_MIN_PCT = 3;

function finite(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

const round2 = (value) => Math.round(value * 100) / 100;
const pctChange = (from, to) => (to / from - 1) * 100;

/**
 * Yahoo 日线 → [{ date, close }]，close 用复权收盘（没有就用收盘）。
 * lastClosed：最后一根完整收盘的日期（之后的是盘中，不要）；没有就去掉 today 那一根。
 */
export function adjustedClosesFromYahoo(payload, { lastClosed = null, today = null } = {}) {
  const result = payload?.chart?.result?.[0];
  const timestamps = Array.isArray(result?.timestamp) ? result.timestamp : [];
  const adjusted = result?.indicators?.adjclose?.[0]?.adjclose;
  const closes = Array.isArray(adjusted) ? adjusted : result?.indicators?.quote?.[0]?.close;
  if (!Array.isArray(closes)) return [];
  const rows = [];
  timestamps.forEach((timestamp, index) => {
    const close = finite(closes[index]);
    const seconds = finite(timestamp);
    if (close === null || close <= 0 || seconds === null) return;
    const date = new Date(seconds * 1000).toISOString().slice(0, 10);
    if (lastClosed ? date > lastClosed : today ? date >= today : false) return;
    if (rows.length > 0 && rows[rows.length - 1].date === date) rows[rows.length - 1] = { date, close };
    else rows.push({ date, close });
  });
  return rows;
}

/** 年涨幅差 → 档位。tone：-2 严重超跌 … 0 同步 … 2 严重超涨 */
export function qqqSpyStatus(spread) {
  const { ok, warn, urgent } = QQQ_SPY_LEVELS;
  if (spread >= urgent) return { level: 'hot2', tone: 2, label: '严重超涨', action: '赶紧减 QQQ / TQQQ / 科技股' };
  if (spread >= warn) return { level: 'hot', tone: 1, label: '超涨', action: '要么 SPY 补涨，要么 QQQ 补跌 · 别追 QQQ / TQQQ' };
  if (spread >= ok) return { level: 'warm', tone: 0, label: '偏强', action: '多 3～5 点，还能接受' };
  if (spread > -ok) return { level: 'even', tone: 0, label: '同步', action: 'QQQ 和 SPY 涨幅差不多' };
  if (spread > -warn) return { level: 'cool', tone: 0, label: '偏弱', action: '少 3～5 点，还能接受' };
  if (spread > -urgent) return { level: 'cold', tone: -1, label: '超跌', action: '要么 QQQ 补涨，要么 SPY 补跌' };
  return { level: 'cold2', tone: -2, label: '严重超跌', action: 'QQQ 比 SPY 少涨 10 点以上' };
}

/** 两条日线按日期对齐（只留两边都有的日子） */
function align(qqq, spy) {
  const spyByDate = new Map(spy.map((row) => [row.date, row.close]));
  return qqq.flatMap((row) => {
    const s = spyByDate.get(row.date);
    return s === undefined ? [] : [{ date: row.date, qqq: row.close, spy: s }];
  });
}

/**
 * 输入两条复权收盘日线（至少要有去年最后一天和最近一年），算：
 *   ytd：今年涨幅、差几个点、档位；series：今年每天的年涨幅和差（画图用）；
 *   episode：最近一年里反弹起算 QQQ 比 SPY 多涨最多的一段；decline：SPY 高点以来两边各跌多少。
 */
export function buildQqqSpyGap({ qqq = [], spy = [] } = {}) {
  const rows = align(qqq, spy);
  if (rows.length < 2) return { available: false, reason: 'QQQ / SPY 日线不足' };
  const last = rows[rows.length - 1];
  const year = last.date.slice(0, 4);
  const baseIndex = rows.findLastIndex((row) => row.date < `${year}-01-01`);
  if (baseIndex < 0) return { available: false, reason: '没有去年最后一天的收盘' };
  const base = rows[baseIndex];

  const series = rows.slice(baseIndex + 1).map((row) => {
    const q = pctChange(base.qqq, row.qqq);
    const s = pctChange(base.spy, row.spy);
    return { date: row.date, qqq: round2(q), spy: round2(s), spread: round2(q - s) };
  });
  const now = series[series.length - 1] ?? { date: base.date, qqq: 0, spy: 0, spread: 0 };

  // 上一轮：最近一年里每一天，以它前面半年内 SPY 最低那天为起点，看 QQQ 比 SPY 多涨多少；取最大的那天
  let episode = null;
  const firstPeak = Math.max(1, rows.length - EPISODE_LOOKBACK);
  for (let t = firstPeak; t < rows.length; t += 1) {
    let low = Math.max(0, t - RALLY_BASE_WINDOW);
    for (let i = low + 1; i <= t; i += 1) if (rows[i].spy < rows[low].spy) low = i;
    if (low === t) continue;
    const q = pctChange(rows[low].qqq, rows[t].qqq);
    const s = pctChange(rows[low].spy, rows[t].spy);
    if (!episode || q - s > episode.spread) {
      episode = { startDate: rows[low].date, peakDate: rows[t].date, qqqPct: q, spyPct: s, spread: q - s };
    }
  }
  if (episode) {
    episode = {
      ...episode,
      qqqPct: round2(episode.qqqPct), spyPct: round2(episode.spyPct), spread: round2(episode.spread),
      /** 峰值就是最新一天：还在这一轮里 */
      ongoing: episode.peakDate === last.date,
      /** 峰值那天的年涨幅差（图上标点用） */
      ytdSpreadAtPeak: series.find((row) => row.date === episode.peakDate)?.spread ?? null,
    };
  }

  // 回落段：最近一年 SPY 最高收盘那天起，两边各跌多少
  let high = Math.max(0, rows.length - EPISODE_LOOKBACK);
  for (let i = high + 1; i < rows.length; i += 1) if (rows[i].spy > rows[high].spy) high = i;
  const spyDown = pctChange(rows[high].spy, last.spy);
  const qqqDown = pctChange(rows[high].qqq, last.qqq);
  const decline = -spyDown >= DECLINE_MIN_PCT
    ? { highDate: rows[high].date, qqqPct: round2(qqqDown), spyPct: round2(spyDown), extra: round2(qqqDown - spyDown) }
    : null;

  return {
    available: true,
    asOf: last.date,
    baseDate: base.date,
    levels: { ...QQQ_SPY_LEVELS },
    ytd: { qqqPct: now.qqq, spyPct: now.spy, spread: now.spread, ...qqqSpyStatus(now.spread) },
    episode,
    decline,
    series,
  };
}
