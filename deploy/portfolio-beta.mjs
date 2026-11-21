// 持仓 Beta（2026-11-21 用户要求）：口径完全照用户 Google 表格「仓位权重计算器」：
//   · 基准 SPY，回看 3 年：起始日 = 今天 - ROUND(365.25 × 3) 天
//   · 日收盘价；收益率按 SPY 的交易日算（某天没有价格就留空）
//   · 年化波动率 = STDEV(日收益) × √252；相关性 = CORREL（两边都有值的日子）
//   · 单只 Beta = 相关性 × 波动率 / SPY 波动率；组合 Beta = Σ 权重 × 单只 Beta
// 网页用这里给的单只 Beta 和实时市值算组合 Beta；期权按 Delta 折算成正股（Delta 用这里的波动率按 Black-Scholes 估）。
//
// 上限：用户说 2026-11-21 的持仓 Beta 已经是心理承受的极限，就把那天的值定为上限。

export const BETA_CONFIG = Object.freeze({
  benchmark: 'SPY',
  lookbackYears: 3,
  tradingDays: 252,
  /**
   * 组合 Beta 上限：2026-11-21 网页按实时价算出的实际持仓 Beta（1.43），用户定为极限。
   * （按 11-20 收盘价算期权 Delta 是 1.41；网页用实时价，以网页显示的为准。）
   */
  cap: 1.43,
  capSetOn: '2026-11-21',
  /** 估期权 Delta 用的无风险利率 */
  riskFreeRate: 0.04,
});

function finite(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function cleanSeries(series) {
  const byDate = new Map();
  for (const row of Array.isArray(series) ? series : []) {
    const close = finite(row?.close);
    if (typeof row?.date === 'string' && row.date && close !== null && close > 0) byDate.set(row.date.slice(0, 10), close);
  }
  return byDate;
}

function sampleStdev(values) {
  const n = values.length;
  if (n < 2) return null;
  const mean = values.reduce((sum, v) => sum + v, 0) / n;
  return Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (n - 1));
}

function correl(xs, ys) {
  const pairs = [];
  for (let i = 0; i < xs.length; i += 1) if (xs[i] !== null && ys[i] !== null) pairs.push([xs[i], ys[i]]);
  const n = pairs.length;
  if (n < 2) return { corr: null, n };
  const mx = pairs.reduce((s, [x]) => s + x, 0) / n;
  const my = pairs.reduce((s, [, y]) => s + y, 0) / n;
  let sxy = 0; let sx = 0; let sy = 0;
  for (const [x, y] of pairs) { sxy += (x - mx) * (y - my); sx += (x - mx) ** 2; sy += (y - my) ** 2; }
  return { corr: sx > 0 && sy > 0 ? sxy / Math.sqrt(sx * sy) : null, n };
}

function addDays(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * benchmark：SPY 日线 [{date, close}]；series：{ SYMBOL: [{date, close}] }。
 * today 默认取 SPY 最后一个收盘日（等同表格的 TODAY()）。
 */
export function computeBetaStats({ benchmark = [], series = {}, today = null, config = BETA_CONFIG } = {}) {
  const spy = cleanSeries(benchmark);
  const allDates = [...spy.keys()].sort();
  const end = today ?? allDates[allDates.length - 1] ?? null;
  if (!end) return { asOf: null, symbols: {}, reason: 'SPY 日线为空' };
  const start = addDays(end, -Math.round(365.25 * config.lookbackYears));
  const dates = allDates.filter((d) => d >= start && d <= end);
  const returnsOf = (prices) => {
    const out = [];
    for (let i = 1; i < dates.length; i += 1) {
      const a = prices.get(dates[i - 1]);
      const b = prices.get(dates[i]);
      out.push(a && b ? b / a - 1 : null);
    }
    return out;
  };
  const spyReturns = returnsOf(spy);
  const spyVol = sampleStdev(spyReturns.filter((v) => v !== null)) * Math.sqrt(config.tradingDays);
  const symbols = {};
  for (const [rawSymbol, rows] of Object.entries(series)) {
    const symbol = rawSymbol.trim().toUpperCase();
    const prices = cleanSeries(rows);
    const r = returnsOf(prices);
    const values = r.filter((v) => v !== null);
    const sd = sampleStdev(values);
    const { corr, n } = correl(r, spyReturns);
    const priceDates = [...prices.keys()].sort();
    const lastDate = priceDates[priceDates.length - 1] ?? null;
    if (sd === null || corr === null || n < 60) {
      symbols[symbol] = { beta: null, vol: sd === null ? null : sd * Math.sqrt(config.tradingDays), corr, n, last: lastDate ? prices.get(lastDate) : null, lastDate, reason: '历史数据不足 60 天' };
      continue;
    }
    const vol = sd * Math.sqrt(config.tradingDays);
    symbols[symbol] = { beta: (corr * vol) / spyVol, vol, corr, n, last: prices.get(lastDate), lastDate };
  }
  return {
    asOf: end,
    start,
    days: dates.length,
    benchmark: { symbol: config.benchmark, vol: spyVol },
    cap: config.cap,
    capSetOn: config.capSetOn,
    riskFreeRate: config.riskFreeRate,
    symbols,
  };
}

function normCdf(x) {
  // Abramowitz–Stegun 7.1.26，误差 < 1.5e-7
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t
    * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Black-Scholes Delta（看涨为正、看跌为负）；数据不全返回 null。 */
export function optionDelta({ spot, strike, years, vol, rate = BETA_CONFIG.riskFreeRate, type = 'call' }) {
  if (!(spot > 0) || !(strike > 0) || !(vol > 0)) return null;
  if (!(years > 0)) {
    const itm = type === 'put' ? spot < strike : spot > strike;
    return itm ? (type === 'put' ? -1 : 1) : 0;
  }
  const d1 = (Math.log(spot / strike) + (rate + (vol * vol) / 2) * years) / (vol * Math.sqrt(years));
  return type === 'put' ? normCdf(d1) - 1 : normCdf(d1);
}

/** 持仓快照里要算 Beta 的标的（正股/ETF 的代码 + 期权的标的），去掉 US. 前缀。 */
export function betaSymbolsFromPositions(positions = []) {
  const out = new Set();
  for (const item of Array.isArray(positions) ? positions : []) {
    const symbol = String(item?.symbol || '').trim().toUpperCase().replace(/^US\./, '');
    if (symbol) out.add(symbol);
  }
  return [...out].sort();
}
