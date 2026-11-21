// TQQQ 开仓闸门（2026-11-21 用户定的规则）：只有 VIX 和 SPY 同时到位才允许开仓 TQQQ，
// 其他任何情况都不允许。只提醒、只推送，不自动下单。
//
// 为什么不看 QQQ：QQQ 跌 10% 时 SPY 可能只跌 2～3%，这时候抄底三倍纳指，历史上
// 2000-03 之后再跌 98%、2022-01 之后再跌 73%，2026-07 / 2026-11 这一轮也是这样。
//
// 三个条件，全部按「完整收盘」判定（盘中冲高当天就回落的不算，见 VIX 年度高点报告）：
//   1. VIX 收盘 ≥ 36        —— 2010 年以来 VIX 年度最高收盘的中位数约 36.45
//   2. SPY 收盘离 52 周（252 个交易日）收盘高点回撤 ≥ 10%
//   3. SPY 200 日均线没有明显下行（最近 20 个交易日变化 ≥ -0.5%）
//      —— 过滤 2001-09 / 2002-07 / 2008-09 这种慢熊：闸门第一次打开后模拟 TQQQ 又跌了 57%～83%；
//         同期 7 次牛市急跌（2010、2011、2015、2018-12、2020-02、2022-03、2025-04）这条都在 -0.2% 以上。
//
// 分三批：闸门打开当天允许第 1 批；之后闸门仍开着、且距本轮第一次打开满 10 个交易日放开第 2 批，
// 满 20 个交易日放开第 3 批。每批 = TQQQ 上限的 1/3。
// 回测（1999–2026，QQQ×3 模拟 TQQQ）：一次性买满最深浮亏 -61%（2022-03），这样分批最深 -24%（2020-02）。
// 样本只有 7 次，规则可能拟合了过去，只作纪律约束，不是收益承诺。

export const TQQQ_GATE_CONFIG = Object.freeze({
  vixCloseMin: 36,
  spyDrawdownMinPct: 10,
  highWindow: 252,
  maWindow: 200,
  slopeLookback: 20,
  slopeFloorPct: -0.5,
  // 账户里 TQQQ 正股市值最多占总资产的百分比（用户可改）
  maxWeightPct: 20,
  batches: 3,
  batchGapSessions: 10,
  // 闸门关掉超过这么多个交易日，再打开就算新的一轮，分批重新从第 1 批算
  episodeResetSessions: 60,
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
    if (typeof row?.date === 'string' && row.date && close !== null && close > 0) byDate.set(row.date, close);
  }
  return [...byDate.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function mean(values, from, to) {
  let sum = 0;
  for (let index = from; index <= to; index += 1) sum += values[index];
  return sum / (to - from + 1);
}

/** 第 i 个交易日（按完整收盘）的三个读数和闸门是否打开。数据不够返回 null。 */
function readingAt(dates, spy, vix, index, config) {
  const { highWindow, maWindow, slopeLookback } = config;
  if (index < Math.max(highWindow - 1, maWindow - 1 + slopeLookback)) return null;
  let highIndex = index - highWindow + 1;
  for (let j = highIndex; j <= index; j += 1) if (spy[j] >= spy[highIndex]) highIndex = j;
  const drawdownPct = (spy[index] / spy[highIndex] - 1) * 100;
  const ma = mean(spy, index - maWindow + 1, index);
  const maBefore = mean(spy, index - maWindow + 1 - slopeLookback, index - slopeLookback);
  const slopePct = (ma / maBefore - 1) * 100;
  const vixOk = vix[index] >= config.vixCloseMin;
  const spyOk = drawdownPct <= -config.spyDrawdownMinPct;
  const trendOk = slopePct >= config.slopeFloorPct;
  return {
    date: dates[index],
    vixClose: vix[index],
    spyClose: spy[index],
    spyHigh: spy[highIndex],
    spyHighDate: dates[highIndex],
    sessionsSinceHigh: index - highIndex,
    drawdownPct,
    ma200: ma,
    slopePct,
    vixOk,
    spyOk,
    trendOk,
    open: vixOk && spyOk && trendOk,
  };
}

/**
 * 算闸门状态。spy / vix 都是完整收盘的日线 [{ date, close }]（不含今天没收完的那根）。
 * live 是可选的盘中报价 { vix, spy }，只用来提示「盘中已满足、等收盘确认」，不改变闸门。
 */
export function evaluateTqqqGate({ spy = [], vix = [], live = null, config = TQQQ_GATE_CONFIG } = {}) {
  const spyRows = new Map(cleanSeries(spy));
  const vixRows = cleanSeries(vix).filter(([date]) => spyRows.has(date));
  const dates = vixRows.map(([date]) => date);
  const vixCloses = vixRows.map(([, close]) => close);
  const spyCloses = dates.map((date) => spyRows.get(date));
  const last = dates.length - 1;
  const current = last >= 0 ? readingAt(dates, spyCloses, vixCloses, last, config) : null;
  if (!current) {
    return { state: 'unknown', reason: '日线数据不足', config: { ...config }, asOf: dates[last] ?? null };
  }

  // 找本轮：从最近往回看，闸门打开的日子之间间隔不超过 episodeResetSessions 就算同一轮
  let episodeStart = null;
  let lastOpen = null;
  for (let index = last; index >= 0; index -= 1) {
    // 最近 episodeResetSessions 天都没开过 → 没有进行中的一轮
    if (lastOpen === null && last - index > config.episodeResetSessions) break;
    // 和本轮最早一次打开隔得太远 → 再往前是上一轮
    if (episodeStart !== null && episodeStart - index > config.episodeResetSessions) break;
    const reading = readingAt(dates, spyCloses, vixCloses, index, config);
    if (!reading) break;
    if (reading.open) {
      episodeStart = index;
      lastOpen ??= index;
    }
  }
  const episodeActive = lastOpen !== null && last - lastOpen <= config.episodeResetSessions;
  const sessionsSinceStart = episodeActive ? last - episodeStart : null;
  const batchesUnlocked = current.open && sessionsSinceStart !== null
    ? Math.min(config.batches, 1 + Math.floor(sessionsSinceStart / config.batchGapSessions))
    : 0;
  const allowedWeightPct = (config.maxWeightPct * batchesUnlocked) / config.batches;
  const nextBatchInSessions = current.open && batchesUnlocked < config.batches
    ? batchesUnlocked * config.batchGapSessions - sessionsSinceStart
    : null;

  let preview = null;
  const liveVix = finite(live?.vix);
  const liveSpy = finite(live?.spy);
  if (liveVix !== null && liveSpy !== null) {
    const liveDrawdownPct = (liveSpy / Math.max(current.spyHigh, liveSpy) - 1) * 100;
    preview = {
      vix: liveVix,
      spy: liveSpy,
      drawdownPct: liveDrawdownPct,
      wouldOpen: liveVix >= config.vixCloseMin && liveDrawdownPct <= -config.spyDrawdownMinPct && current.trendOk,
    };
  }

  return {
    state: current.open ? 'open' : 'closed',
    asOf: current.date,
    config: { ...config },
    conditions: [
      { id: 'vix', label: 'VIX 收盘', value: current.vixClose, threshold: config.vixCloseMin, unit: '', met: current.vixOk,
        text: `VIX 收盘 ${current.vixClose.toFixed(2)}（要 ≥ ${config.vixCloseMin}）` },
      { id: 'spy', label: 'SPY 回撤', value: current.drawdownPct, threshold: -config.spyDrawdownMinPct, unit: '%', met: current.spyOk,
        text: `SPY 离 52 周高点 ${current.drawdownPct.toFixed(1)}%（要 ≤ -${config.spyDrawdownMinPct}%）` },
      { id: 'trend', label: 'SPY 200 日线', value: current.slopePct, threshold: config.slopeFloorPct, unit: '%', met: current.trendOk,
        text: `SPY 200 日线 20 日变化 ${current.slopePct >= 0 ? '+' : ''}${current.slopePct.toFixed(2)}%（不能低于 ${config.slopeFloorPct}%，否则按熊市不开）` },
    ],
    spy: {
      close: current.spyClose, high: current.spyHigh, highDate: current.spyHighDate,
      sessionsSinceHigh: current.sessionsSinceHigh, drawdownPct: current.drawdownPct,
      ma200: current.ma200, slopePct: current.slopePct,
    },
    vix: { close: current.vixClose },
    episode: episodeActive ? { startDate: dates[episodeStart], sessionsSinceStart } : null,
    batchesUnlocked,
    allowedWeightPct,
    nextBatchInSessions,
    preview,
  };
}

/** 账户里的 TQQQ：正股股数和市值、期权张数、总资产。positions 是券商持仓快照的 positions。 */
export function tqqqHoldings(positions = [], nav = null) {
  let shares = 0;
  let sharesValue = 0;
  let optionContracts = 0;
  for (const item of Array.isArray(positions) ? positions : []) {
    const symbol = String(item?.symbol || '').trim().toUpperCase().replace(/^US\./, '');
    if (symbol !== 'TQQQ') continue;
    const qty = finite(item?.qty ?? item?.quantity) ?? 0;
    if (item?.asset_type === 'option') {
      optionContracts += Math.abs(qty);
    } else {
      shares += qty;
      sharesValue += Math.abs(finite(item?.market_value) ?? 0);
    }
  }
  const total = finite(nav);
  return {
    shares,
    sharesValue,
    optionContracts,
    nav: total,
    weightPct: total !== null && total > 0 ? (sharesValue / total) * 100 : null,
  };
}

/** 一句话说明闸门状态，附在 QQQ 回撤、TQQQ 买点这类提醒后面。 */
export function tqqqGateNote(gate) {
  if (!gate || gate.state === 'unknown') return 'TQQQ 闸门：数据不足，按关闭处理';
  if (gate.state === 'open') {
    return `TQQQ 闸门：开 · 已放开第 ${gate.batchesUnlocked}/${gate.config.batches} 批（上限 ${gate.allowedWeightPct.toFixed(1)}%）`;
  }
  const missing = gate.conditions.filter((item) => !item.met).map((item) => item.label).join('、');
  return `TQQQ 闸门：关（${missing}未到）· 不开仓`;
}

function money(value) {
  const number = finite(value);
  if (number === null) return '';
  return `$${Math.round(number).toLocaleString('en-US')}`;
}

/**
 * 比较这一轮和上一轮的状态，产生要推送的事件。纯函数：给状态、返回事件和新状态。
 * state 存在提醒日志的 states.tqqqGate 里：{ lastState, lastUnlocked, shares, optionContracts, nearDay, overCap }。
 * 第一次运行（没有 lastState）只记状态、不推送，免得一上线就推一条「闸门关闭」。
 */
export function tqqqGateEvents({ gate, holdings = null, state = {}, session = 'closed', day }) {
  const events = [];
  const next = { ...state };
  if (!gate || gate.state === 'unknown') return { events, state: next };
  const first = state.lastState === undefined;
  const conditionText = gate.conditions.map((item) => `${item.met ? '✅' : '❌'} ${item.text}`).join('\n');

  if (!first && state.lastState !== gate.state) {
    if (gate.state === 'open') {
      const budget = holdings?.nav ? `，约 ${money((holdings.nav * gate.allowedWeightPct) / 100)}` : '';
      events.push({
        kind: 'open', level: 'important', dedupe_key: `tqqq-gate:open:${gate.asOf}`,
        text: `🟢 [收盘确认] TQQQ 开仓闸门打开 · 允许第 1 批：TQQQ 最多到总资产 ${gate.allowedWeightPct.toFixed(1)}%${budget}`,
        detail: `${conditionText}\n第 2、3 批要等闸门仍开着且满 ${gate.config.batchGapSessions} / ${gate.config.batchGapSessions * 2} 个交易日。不自动下单。`,
      });
    } else {
      events.push({
        kind: 'close', level: 'important', dedupe_key: `tqqq-gate:close:${gate.asOf}`,
        text: '🔒 [收盘确认] TQQQ 开仓闸门关闭 · 从现在起不再开新仓',
        detail: conditionText,
      });
    }
  } else if (!first && gate.state === 'open' && gate.batchesUnlocked > (state.lastUnlocked ?? 0)) {
    events.push({
      kind: 'batch', level: 'important', dedupe_key: `tqqq-gate:batch:${gate.batchesUnlocked}:${gate.asOf}`,
      text: `🟢 [收盘确认] TQQQ 第 ${gate.batchesUnlocked}/${gate.config.batches} 批放开 · 上限提高到总资产 ${gate.allowedWeightPct.toFixed(1)}%`,
      detail: conditionText,
    });
  }

  // 盘中已经满足、还没收盘确认：提醒一次「等收盘」，不是买入信号
  if (gate.state === 'closed' && session === 'regular' && gate.preview?.wouldOpen && state.nearDay !== day) {
    events.push({
      kind: 'near', level: 'normal', dedupe_key: `tqqq-gate:near:${day}`,
      text: `⏳ [盘中] TQQQ 闸门条件盘中已满足（VIX ${gate.preview.vix.toFixed(2)} · SPY ${gate.preview.drawdownPct.toFixed(1)}%）· 等收盘确认，现在不要买`,
    });
    next.nearDay = day;
  }

  if (holdings) {
    const bought = (state.shares !== undefined && holdings.shares > state.shares)
      || (state.optionContracts !== undefined && holdings.optionContracts > state.optionContracts);
    if (bought && gate.state !== 'open') {
      events.push({
        kind: 'violation', level: 'important',
        dedupe_key: `tqqq-gate:violation:${day}:${holdings.shares}:${holdings.optionContracts}`,
        text: `⚠️ 闸门关闭期间加仓了 TQQQ：正股 ${state.shares ?? 0} → ${holdings.shares} 股，期权 ${state.optionContracts ?? 0} → ${holdings.optionContracts} 张`,
        detail: `${tqqqGateNote(gate)}\n${conditionText}`,
      });
    }
    const limit = gate.state === 'open' ? gate.allowedWeightPct : gate.config.maxWeightPct;
    const over = holdings.weightPct !== null && holdings.weightPct > limit + 0.05;
    if (over && !state.overCap) {
      events.push({
        kind: 'over_cap', level: 'important', dedupe_key: `tqqq-gate:over:${day}`,
        text: `⚠️ TQQQ 正股占总资产 ${holdings.weightPct.toFixed(1)}%，超过${gate.state === 'open' ? '当前批次' : ''}上限 ${limit.toFixed(1)}%`,
        detail: tqqqGateNote(gate),
      });
    }
    next.overCap = over;
    next.shares = holdings.shares;
    next.optionContracts = holdings.optionContracts;
  }

  next.lastState = gate.state;
  next.lastUnlocked = gate.batchesUnlocked;
  next.asOf = gate.asOf;
  return { events, state: next };
}
