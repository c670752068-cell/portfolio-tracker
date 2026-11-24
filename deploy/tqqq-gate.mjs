// TQQQ 分档开仓（2026-11-21 用户定的规则，替换原来「VIX ≥ 36 才开」的一刀切闸门）。
// 只提醒、只推送，不自动下单。
//
// 为什么改：一刀切闸门在 2026-11-20 因为 VIX 收盘 35.89 差 0.11 判「禁止」，而当天盘中已到 40.03；
// 且牛市修正的 VIX 收盘峰值中位数约 36.5——36 当入场门槛，一半的牛市回调一股都买不到。
//
// 为什么以 SPY 为主、VIX 为确认、不看 QQQ：QQQ 跌 10% 时 SPY 可能只跌 2～3%；
// VIX 反映下跌的速度，不代表跌幅深度（2022 跌 −25% VIX 才 36，2025-04 跌 −19% VIX 到 52）。
//
// 五档（全部按完整收盘判定；SPY 回撤 = 离 52 周收盘高点）：
//   0 卖出档   SPY 跌 < 5%                     QQQM 只做定投   TQQQ 不新开
//   1 回调     SPY 跌 5–10%                    QQQM 只做定投   TQQQ 不新开（买了也赚不到多少，基本不买）
//   2 恐慌     SPY 跌 ≥ 10% 且 VIX ≥ 30        QQQM 可以加     TQQQ 总仓位 ≤ 15%
//   3 深度恐慌 SPY 跌 ≥ 15% 且 VIX ≥ 36        QQQM 可以加     TQQQ 总仓位 ≤ 20%
//   4 极端     SPY 跌 ≥ 20% 且 VIX ≥ 45        QQQM 可以加     TQQQ 总仓位 ≤ 30%（硬顶）
// 期权（2026-11-22 定，综合 QQQ 远期期权研究报告 + scripts/qqq-leaps-by-tier.mjs）：
//   · 只买 QQQ 深实值长期看涨（Delta≈0.8、15～18 个月以上）；不买远虚值、不买 TQQQ 期权（两层波动率成本）、不买个股期权
//   · 0/1 档不买；第 2 档最多用期权预算的一半（分两批，第二批等 VIX 回落到 30 以下）；第 3/4 档可用全部预算
//   · optionsShare = 这一档最多能用掉期权预算（按成本，总资产 5%）的比例
//   回测：深实值 12 个月中位 第 0 档 +47%（13% 亏过半）、第 2 档 +97%（0%，12 次）、第 3 档 +147%（6 次）；
//   远虚值在 VIX 15～30 中位 -6%、约 40% 亏过半。
// 第 3 档定 20%（不是 25%）是为了「第 4 档之前至少留 1/3 子弹」：30% 的 1/3 = 10% 留到极端时才用。
//
// 三条固定规则：
//   · 一档一批：TQQQ 上限一次只升一档，两次升档之间至少隔 5 个交易日（一天跳两档也只放开一档）。
//   · 200 日线保护：SPY 200 日线最近 20 个交易日变化 < −0.5%（在走下坡）→ 直接降一档。
//   · 硬顶 30%：任何情况都不突破。
// 已经持有的 TQQQ 不强制卖；档位下降后只是不能再加。

export const TQQQ_TIERS = Object.freeze([
  Object.freeze({ tier: 0, name: '卖出档', spyDrawdownMinPct: 0, vixCloseMin: null, tqqqCapPct: 0, qqqm: '只做定投', optionsShare: 0 }),
  Object.freeze({ tier: 1, name: '回调', spyDrawdownMinPct: 5, vixCloseMin: null, tqqqCapPct: 0, qqqm: '只做定投', optionsShare: 0 }),
  Object.freeze({ tier: 2, name: '恐慌', spyDrawdownMinPct: 10, vixCloseMin: 30, tqqqCapPct: 15, qqqm: '可以加', optionsShare: 0.5 }),
  Object.freeze({ tier: 3, name: '深度恐慌', spyDrawdownMinPct: 15, vixCloseMin: 36, tqqqCapPct: 20, qqqm: '可以加', optionsShare: 1 }),
  Object.freeze({ tier: 4, name: '极端', spyDrawdownMinPct: 20, vixCloseMin: 45, tqqqCapPct: 30, qqqm: '可以加', optionsShare: 1 }),
]);

// 档内台阶（2026-11-24，muse 研究报告「SPY 回撤分档：档内仓位怎么随跌幅逐步加」，方案 C：每跌 2.5% 一个台阶）。
// 战术仓位 = QQQM + TQQQ + 期权成本，占总资产 %；三者相加 = total。0 档的定投（固定金额）不算在内。
// 收盘跌到这个台阶才给；反弹回去上限跟着回落，已持有的不强制卖。总仓位上限、Beta 上限照样优先。
// 依据（12 个月收益中位数相对「任意一天买入」；SPY 1993–2026、QQQ 1999–2026）：
//   · 跌 5–7.5% 几乎没有超额（SPY +1.0pp、QQQ −2.5pp）→ 回调档 −5% 给 0、−7.5% 试探 5%、−10% 封顶 10%，全 QQQM；
//   · 跌 10% 以后才稳定超额（+3.9 ~ +14.9pp）；TQQQ 模拟每个桶最坏入场 −96% ~ −98.5% → −12.5% 才开、分步给；
//   · 完全跳过回调档的方案年化最低、后悔率最高，所以回调档不是 0；
//   · 台阶 / 线性 / 一进档给满的年化和最大回撤几乎一样，选台阶是因为一眼能核对。
// 熊市表：200 日线 20 天斜率 < −0.5% 时改用——熊市里回调档 12 个月中位数是负的（−10.9% / −7.1%，各 5 次）。
const step = (tier, at, total, qqqm, tqqq, options, first, avoid) => Object.freeze({ tier, at, total, qqqm, tqqq, options, first, avoid });
const NO_LEVER = 'TQQQ、期权';
const ONLY_QQQ_OPTIONS = 'TQQQ 期权、个股期权';
export const TQQQ_STEPS = Object.freeze({
  bull: Object.freeze([
    step(0, 0, 0, 0, 0, 0, 'QQQM 定投', 'TQQQ、期权、追高'),
    step(1, 5, 0, 0, 0, 0, '观望', NO_LEVER),
    step(1, 7.5, 5, 5, 0, 0, 'QQQM', NO_LEVER),
    step(1, 10, 10, 10, 0, 0, 'QQQM', NO_LEVER),
    step(2, 10, 10, 10, 0, 0, 'QQQM', NO_LEVER),
    step(2, 12.5, 20, 11.25, 7.5, 1.25, 'TQQQ', ONLY_QQQ_OPTIONS),
    step(2, 15, 30, 12.5, 15, 2.5, 'TQQQ', ONLY_QQQ_OPTIONS),
    step(3, 15, 30, 12.5, 15, 2.5, '先不加，等 −17.5%', ONLY_QQQ_OPTIONS),
    step(3, 17.5, 35, 13.75, 17.5, 3.75, 'TQQQ', ONLY_QQQ_OPTIONS),
    step(3, 20, 40, 15, 20, 5, 'QQQ 期权', ONLY_QQQ_OPTIONS),
    step(4, 20, 40, 15, 20, 5, 'TQQQ', ONLY_QQQ_OPTIONS),
    step(4, 22.5, 45, 15, 25, 5, 'TQQQ', ONLY_QQQ_OPTIONS),
    step(4, 25, 50, 15, 30, 5, 'TQQQ', ONLY_QQQ_OPTIONS),
  ]),
  bear: Object.freeze([
    step(0, 0, 0, 0, 0, 0, 'QQQM 定投', 'TQQQ、期权、追高'),
    step(1, 5, 0, 0, 0, 0, '观望', NO_LEVER),
    step(1, 7.5, 0, 0, 0, 0, '观望', NO_LEVER),
    step(1, 10, 0, 0, 0, 0, '观望', NO_LEVER),
    step(2, 10, 5, 5, 0, 0, 'QQQM', NO_LEVER),
    step(2, 12.5, 10, 10, 0, 0, 'QQQM', NO_LEVER),
    step(2, 15, 15, 15, 0, 0, 'QQQM', NO_LEVER),
    step(3, 15, 15, 12.5, 2.5, 0, 'TQQQ 小量', '期权'),
    step(3, 20, 20, 10, 7.5, 2.5, 'QQQ 期权', ONLY_QQQ_OPTIONS),
    step(4, 20, 20, 10, 7.5, 2.5, 'TQQQ', ONLY_QQQ_OPTIONS),
    step(4, 25, 25, 10, 12.5, 2.5, 'TQQQ', ONLY_QQQ_OPTIONS),
  ]),
});

/** 某一档、某个回撤深度用哪个台阶：收盘回撤已经跌到的最深一个；还没到第一个就用第一个。next = 这一档的下一个台阶。 */
export function tqqqStepFor(tier, drawdownPct, table = 'bull', steps = TQQQ_STEPS) {
  const depth = Math.abs(finite(drawdownPct) ?? 0);
  const rows = (steps?.[table] ?? steps?.bull ?? []).filter((row) => row.tier === tier);
  if (rows.length === 0) return null;
  let index = 0;
  rows.forEach((row, i) => { if (row.at <= depth + 1e-9) index = i; });
  return { ...rows[index], table, next: rows[index + 1] ? { ...rows[index + 1] } : null };
}

export const TQQQ_GATE_CONFIG = Object.freeze({
  mode: 'ladder',
  tiers: TQQQ_TIERS,
  /** 第几档开始允许 TQQQ */
  firstTqqqTier: 2,
  highWindow: 252,
  maWindow: 200,
  slopeLookback: 20,
  slopeFloorPct: -0.5,
  /** 档内台阶：牛市表 / 熊市表 */
  steps: TQQQ_STEPS,
  /** 硬顶：TQQQ 正股占总资产的绝对上限 */
  maxWeightPct: 30,
  /** TQQQ 档位数（第 2、3、4 档），给界面显示「第 n/3 批」 */
  batches: 3,
  /** 两次升档之间至少隔几个交易日 */
  batchGapSessions: 5,
  /** 连续这么多个交易日不在 TQQQ 档位，再进来就算新的一轮，从第 2 档重新升 */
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

/** 只按 SPY 回撤和 VIX 算出的档位（还没做 200 日线降档）。 */
export function rawTierFor(drawdownPct, vixClose, tiers = TQQQ_TIERS) {
  let tier = 0;
  for (const level of tiers) {
    const spyOk = drawdownPct <= -level.spyDrawdownMinPct;
    const vixOk = level.vixCloseMin === null || vixClose >= level.vixCloseMin;
    if (spyOk && vixOk) tier = level.tier;
  }
  return tier;
}

/** 第 i 个交易日（按完整收盘）的读数和档位。数据不够返回 null。 */
function readingAt(dates, spy, vix, index, config) {
  const { highWindow, maWindow, slopeLookback } = config;
  if (index < Math.max(highWindow - 1, maWindow - 1 + slopeLookback)) return null;
  let highIndex = index - highWindow + 1;
  for (let j = highIndex; j <= index; j += 1) if (spy[j] >= spy[highIndex]) highIndex = j;
  const drawdownPct = (spy[index] / spy[highIndex] - 1) * 100;
  const ma = mean(spy, index - maWindow + 1, index);
  const maBefore = mean(spy, index - maWindow + 1 - slopeLookback, index - slopeLookback);
  const slopePct = (ma / maBefore - 1) * 100;
  const trendOk = slopePct >= config.slopeFloorPct;
  const rawTier = rawTierFor(drawdownPct, vix[index], config.tiers);
  const tier = trendOk ? rawTier : Math.max(0, rawTier - 1);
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
    trendOk,
    rawTier,
    tier,
  };
}

function signed(value, digits = 2) {
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`;
}

/**
 * 逐日走一遍，算出每一天允许的 TQQQ 档位（考虑「一档一批、间隔 5 个交易日」和新一轮重置）。
 * 返回每天的 { reading, unlockedTier, allowedTier, lastUnlockIndex }，回测脚本也用它。
 */
export function walkTqqqLadder({ spy = [], vix = [], config = TQQQ_GATE_CONFIG } = {}) {
  const spyRows = new Map(cleanSeries(spy));
  const vixRows = cleanSeries(vix).filter(([date]) => spyRows.has(date));
  const dates = vixRows.map(([date]) => date);
  const vixCloses = vixRows.map(([, close]) => close);
  const spyCloses = dates.map((date) => spyRows.get(date));
  const days = [];
  const first = config.firstTqqqTier;
  let unlocked = first - 1;
  let lastUnlockIndex = null;
  let lastTqqqIndex = null;
  let episodeStart = null;
  for (let index = 0; index < dates.length; index += 1) {
    const reading = readingAt(dates, spyCloses, vixCloses, index, config);
    if (!reading) continue;
    if (lastTqqqIndex !== null && index - lastTqqqIndex > config.episodeResetSessions) {
      unlocked = first - 1;
      lastUnlockIndex = null;
      lastTqqqIndex = null;
      episodeStart = null;
    }
    if (reading.tier >= first) {
      episodeStart ??= index;
      const gapOk = lastUnlockIndex === null || index - lastUnlockIndex >= config.batchGapSessions;
      if (reading.tier > unlocked && gapOk) {
        unlocked += 1;
        lastUnlockIndex = index;
      }
      lastTqqqIndex = index;
    }
    const allowedTier = reading.tier >= first ? Math.min(reading.tier, unlocked) : reading.tier;
    days.push({ index, reading, unlockedTier: unlocked, allowedTier, lastUnlockIndex, episodeStart });
  }
  return { dates, spyCloses, vixCloses, days };
}

/** 离下一档还差什么：三个条件（SPY 回撤、VIX 收盘、200 日线）。 */
function nextTierConditions(current, config) {
  const first = config.firstTqqqTier;
  const top = config.tiers[config.tiers.length - 1].tier;
  const targetTier = current.tier >= top ? top : Math.max(first, current.tier + 1);
  const target = config.tiers[targetTier];
  const spyMet = current.drawdownPct <= -target.spyDrawdownMinPct;
  const vixMet = target.vixCloseMin === null || current.vixClose >= target.vixCloseMin;
  return {
    targetTier,
    conditions: [
      { id: 'spy', label: 'SPY 回撤', value: current.drawdownPct, threshold: -target.spyDrawdownMinPct, unit: '%', met: spyMet,
        text: `SPY 离 52 周高点 ${current.drawdownPct.toFixed(1)}%（第 ${targetTier} 档要 ≤ -${target.spyDrawdownMinPct}%）` },
      { id: 'vix', label: 'VIX 收盘', value: current.vixClose, threshold: target.vixCloseMin ?? 0, unit: '', met: vixMet,
        text: `VIX 收盘 ${current.vixClose.toFixed(2)}（第 ${targetTier} 档要 ≥ ${target.vixCloseMin}）` },
      { id: 'trend', label: 'SPY 200 日线', value: current.slopePct, threshold: config.slopeFloorPct, unit: '%', met: current.trendOk,
        text: `SPY 200 日线 20 日变化 ${signed(current.slopePct)}%（低于 ${config.slopeFloorPct}% 按熊市降一档）` },
    ],
  };
}

/**
 * 算当前档位。spy / vix 都是完整收盘的日线 [{ date, close }]（不含今天没收完的那根）。
 * live 是可选的盘中报价 { vix, spy }，只用来提示「盘中已到更高档、等收盘确认」，不改变档位。
 * state: 'open' = 当前允许持有/加到某个 TQQQ 上限（第 2 档及以上）；'closed' = 不开 TQQQ。
 */
export function evaluateTqqqGate({ spy = [], vix = [], live = null, config = TQQQ_GATE_CONFIG } = {}) {
  const walk = walkTqqqLadder({ spy, vix, config });
  const today = walk.days[walk.days.length - 1];
  if (!today || today.index !== walk.dates.length - 1) {
    return { state: 'unknown', reason: '日线数据不足', config: { ...config }, asOf: walk.dates[walk.dates.length - 1] ?? null };
  }
  const current = today.reading;
  const first = config.firstTqqqTier;
  const tierInfo = config.tiers[today.allowedTier];
  // 档内台阶：200 日线走下坡用熊市表；TQQQ 上限按台阶给，不再一进档就给满
  const stepNow = config.steps ? tqqqStepFor(today.allowedTier, current.drawdownPct, current.trendOk ? 'bull' : 'bear', config.steps) : null;
  const allowedWeightPct = stepNow ? stepNow.tqqq : tierInfo.tqqqCapPct;
  const open = today.allowedTier >= first && tierInfo.tqqqCapPct > 0;
  const pending = current.tier > today.allowedTier && current.tier >= first;
  const nextBatchInSessions = pending && today.lastUnlockIndex !== null
    ? Math.max(1, config.batchGapSessions - (today.index - today.lastUnlockIndex))
    : null;
  const { targetTier, conditions } = nextTierConditions(current, config);

  let preview = null;
  const liveVix = finite(live?.vix);
  const liveSpy = finite(live?.spy);
  if (liveVix !== null && liveSpy !== null) {
    const liveDrawdownPct = (liveSpy / Math.max(current.spyHigh, liveSpy) - 1) * 100;
    const liveRaw = rawTierFor(liveDrawdownPct, liveVix, config.tiers);
    const liveTier = current.trendOk ? liveRaw : Math.max(0, liveRaw - 1);
    preview = {
      vix: liveVix,
      spy: liveSpy,
      drawdownPct: liveDrawdownPct,
      tier: liveTier,
      wouldOpen: liveTier >= first && liveTier > current.tier,
    };
  }

  return {
    state: open ? 'open' : 'closed',
    mode: 'ladder',
    asOf: current.date,
    config: { ...config },
    tier: today.allowedTier,
    tierName: tierInfo.name,
    marketTier: current.tier,
    rawTier: current.rawTier,
    qqqm: tierInfo.qqqm,
    targetTier,
    conditions,
    spy: {
      close: current.spyClose, high: current.spyHigh, highDate: current.spyHighDate,
      sessionsSinceHigh: current.sessionsSinceHigh, drawdownPct: current.drawdownPct,
      ma200: current.ma200, slopePct: current.slopePct,
    },
    vix: { close: current.vixClose },
    episode: today.episodeStart !== null
      ? { startDate: walk.dates[today.episodeStart], sessionsSinceStart: today.index - today.episodeStart }
      : null,
    batchesUnlocked: open ? today.allowedTier - first + 1 : 0,
    allowedWeightPct: open ? allowedWeightPct : 0,
    /** 这一档的 TQQQ 上限（台阶给满时） */
    tierCapPct: tierInfo.tqqqCapPct,
    step: stepNow,
    nextBatchInSessions,
    preview,
  };
}

/**
 * 账户里的 TQQQ：正股股数和市值、期权张数。positions 是券商持仓快照的 positions。
 * 占比按本金口径（2026-11-24，和网页 src/capitalBase.ts 一样）：TQQQ 正股取成本和市值里大的，
 * 除以本金（总资产 + 全部持仓的浮亏）——跌了不会空出额度，避免越跌越加。
 * nav = 本金（推送里的「约 $X」也按它算），marketNav = 今天的总资产。
 */
export function tqqqHoldings(positions = [], nav = null) {
  let shares = 0;
  let sharesValue = 0;
  let committed = 0;
  let optionContracts = 0;
  let paper = 0;
  for (const item of Array.isArray(positions) ? positions : []) {
    const cost = finite(item?.cost_basis);
    const market = finite(item?.market_value) ?? 0;
    if (cost !== null && cost > 0) paper += market - cost;
    const symbol = String(item?.symbol || '').trim().toUpperCase().replace(/^US\./, '');
    if (symbol !== 'TQQQ') continue;
    const qty = finite(item?.qty ?? item?.quantity) ?? 0;
    if (item?.asset_type === 'option') {
      optionContracts += Math.abs(qty);
    } else {
      shares += qty;
      sharesValue += Math.abs(market);
      committed += cost !== null && cost > 0 ? Math.max(cost, Math.abs(market)) : Math.abs(market);
    }
  }
  const marketNav = finite(nav);
  const base = marketNav !== null && marketNav > 0 ? marketNav + Math.max(0, -paper) : marketNav;
  return {
    shares,
    sharesValue,
    committedValue: committed,
    optionContracts,
    nav: base,
    marketNav,
    weightPct: base !== null && base > 0 ? (committed / base) * 100 : null,
  };
}

/** 一句话说明当前档位，附在 QQQ 回撤、TQQQ 买点这类提醒后面。 */
export function tqqqGateNote(gate) {
  if (!gate || gate.state === 'unknown') return 'TQQQ 分档：数据不足，按不开处理';
  const head = `TQQQ 分档：第 ${gate.tier} 档（${gate.tierName}）`;
  if (gate.state === 'open') {
    if (gate.allowedWeightPct > 0) return `${head} · TQQQ 上限 ${pct(gate.allowedWeightPct)}%`;
    const next = gate.step?.next;
    return `${head} · TQQQ 这一步还不开${next && next.tqqq > 0 ? `（SPY 跌到 −${pct(next.at)}% 才开 ${pct(next.tqqq)}%）` : ''}`;
  }
  return `${head} · QQQM ${gate.qqqm}，不开 TQQQ`;
}

/** 7.5 → "7.5"，15 → "15" */
function pct(value) {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

/** 台阶一句话：战术仓位、TQQQ、下一步 */
function stepText(gate, budget) {
  const s = gate.step;
  if (!s) return `TQQQ 最多到总资产 ${pct(gate.allowedWeightPct)}%${budget(gate.allowedWeightPct)}`;
  const parts = [`这一步（SPY −${pct(s.at)}%）QQQM+TQQQ+期权 ≤ ${pct(s.total)}%`];
  parts.push(s.tqqq > 0 ? `TQQQ ≤ ${pct(s.tqqq)}%${budget(s.tqqq)}` : 'TQQQ 还不开');
  if (s.next) parts.push(`跌到 −${pct(s.next.at)}% 再到 ${pct(s.next.total)}%`);
  return parts.join(' · ');
}

function money(value) {
  const number = finite(value);
  if (number === null) return '';
  return `$${Math.round(number).toLocaleString('en-US')}`;
}

/**
 * 比较这一轮和上一轮的档位，产生要推送的事件。纯函数：给状态、返回事件和新状态。
 * state 存在提醒日志的 states.tqqqGate 里：{ lastTier, lastState, shares, optionContracts, nearDay, overCap }。
 * 第一次运行（没有 lastTier，包括从旧闸门升级过来）只记状态、不推送。
 */
export function tqqqGateEvents({ gate, holdings = null, state = {}, session = 'closed', day }) {
  const events = [];
  const next = { ...state };
  if (!gate || gate.state === 'unknown') return { events, state: next };
  const first = state.lastTier === undefined;
  const conditionText = gate.conditions.map((item) => `${item.met ? '✅' : '❌'} ${item.text}`).join('\n');
  const firstTqqq = gate.config.firstTqqqTier;
  const budget = (pct) => (holdings?.nav ? `，约 ${money((holdings.nav * pct) / 100)}` : '');

  if (!first && gate.tier !== state.lastTier) {
    const up = gate.tier > state.lastTier;
    if (up && gate.tier >= firstTqqq) {
      events.push({
        kind: state.lastTier < firstTqqq ? 'open' : 'batch', level: 'important',
        dedupe_key: `tqqq-gate:tier:${gate.tier}:${gate.asOf}`,
        text: `🟢 [收盘确认] 进入第 ${gate.tier} 档（${gate.tierName}）· ${stepText(gate, budget)}`,
        detail: `${conditionText}\n一档只买一批；下一档至少再隔 ${gate.config.batchGapSessions} 个交易日。\n买之前先看网站：总仓位上限和 Beta 上限优先于分档，任何一个超了都不能买；拿不准是不是熊市就只加 QQQM。不自动下单。`,
      });
    } else if (!up && gate.tier < firstTqqq && state.lastTier >= firstTqqq) {
      events.push({
        kind: 'close', level: 'important', dedupe_key: `tqqq-gate:close:${gate.asOf}`,
        text: `🔒 [收盘确认] 回到第 ${gate.tier} 档（${gate.tierName}）· 停止加 TQQQ，QQQM ${gate.qqqm}`,
        detail: conditionText,
      });
    } else if (!up && gate.tier >= firstTqqq) {
      events.push({
        kind: 'tier_down', level: 'important', dedupe_key: `tqqq-gate:down:${gate.tier}:${gate.asOf}`,
        text: `⬇️ [收盘确认] 降到第 ${gate.tier} 档（${gate.tierName}）· TQQQ 上限回到 ${pct(gate.allowedWeightPct)}%，超出部分不要再加`,
        detail: conditionText,
      });
    }
  }

  // 同一档里跌到下一个台阶：额度变大，推一条（不是买入信号，总仓位、Beta 照样优先）
  const s = gate.step;
  if (!first && s && gate.tier === state.lastTier && state.lastStepAt !== undefined && s.at > state.lastStepAt && s.total > (state.lastStepTotal ?? 0)) {
    events.push({
      kind: 'step', level: 'normal', dedupe_key: `tqqq-gate:step:${gate.tier}:${s.at}:${gate.asOf}`,
      text: `📶 [收盘确认] 第 ${gate.tier} 档（${gate.tierName}）跌到 −${pct(s.at)}% 这一步：QQQM ${pct(s.qqqm)}% · TQQQ ${pct(s.tqqq)}% · 期权 ${pct(s.options)}%（合计 ≤ ${pct(s.total)}%）`,
      detail: '总仓位上限和 Beta 上限优先于台阶，任何一个超了都不能买。不自动下单。',
    });
  }
  if (s) { next.lastStepAt = s.at; next.lastStepTotal = s.total; }

  // 盘中已经到更高档、还没收盘确认：提醒一次「等收盘」，不是买入信号
  if (session === 'regular' && gate.preview?.wouldOpen && state.nearDay !== day) {
    events.push({
      kind: 'near', level: 'normal', dedupe_key: `tqqq-gate:near:${day}`,
      text: `⏳ [盘中] 盘中已到第 ${gate.preview.tier} 档（VIX ${gate.preview.vix.toFixed(2)} · SPY ${gate.preview.drawdownPct.toFixed(1)}%）· 等收盘确认，现在不要买`,
    });
    next.nearDay = day;
  }

  if (holdings) {
    const boughtShares = state.shares !== undefined && holdings.shares > state.shares;
    // TQQQ 期权任何档都不买（期权只买 QQQ 深实值）
    const boughtOptions = state.optionContracts !== undefined && holdings.optionContracts > state.optionContracts;
    if ((boughtShares && !(gate.allowedWeightPct > 0)) || boughtOptions) {
      const why = boughtShares && !(gate.allowedWeightPct > 0) ? `第 ${gate.tier} 档这一步不开 TQQQ` : 'TQQQ 期权不买（期权只买 QQQ 深实值）';
      events.push({
        kind: 'violation', level: 'important',
        dedupe_key: `tqqq-gate:violation:${day}:${holdings.shares}:${holdings.optionContracts}`,
        text: `⚠️ ${why}，但加仓了：正股 ${state.shares ?? 0} → ${holdings.shares} 股，期权 ${state.optionContracts ?? 0} → ${holdings.optionContracts} 张`,
        detail: `${tqqqGateNote(gate)}\n${conditionText}`,
      });
    }
    const stepped = gate.state === 'open' && gate.allowedWeightPct > 0;
    const limit = stepped ? gate.allowedWeightPct : gate.config.maxWeightPct;
    const over = holdings.weightPct !== null && holdings.weightPct > limit + 0.05;
    if (over && !state.overCap) {
      events.push({
        kind: 'over_cap', level: 'important', dedupe_key: `tqqq-gate:over:${day}`,
        text: `⚠️ TQQQ 正股占总资产 ${holdings.weightPct.toFixed(1)}%，超过${stepped ? `第 ${gate.tier} 档这一步` : '硬顶'}上限 ${pct(limit)}%`,
        detail: tqqqGateNote(gate),
      });
    }
    next.overCap = over;
    next.shares = holdings.shares;
    next.optionContracts = holdings.optionContracts;
  }

  next.lastTier = gate.tier;
  next.lastState = gate.state;
  next.lastUnlocked = gate.batchesUnlocked;
  next.asOf = gate.asOf;
  return { events, state: next };
}
