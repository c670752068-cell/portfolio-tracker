#!/usr/bin/env node
// TQQQ 分档规则回测：把真实 SPY / VIX 日线逐日喂给 deploy/tqqq-gate.mjs 的 walkTqqqLadder，
// 列出每次升档的日子，并假设「每次升档当天收盘买到该档上限」，看之后账户层面的浮亏和 12 个月结果。
//
// TQQQ 用 QQQ 日收益 ×3 模拟（扣 0.95%/年费用），这样 2010 年 TQQQ 上市前也能算；不算借贷成本、滑点。
// 账户口径：TQQQ 仓位占总资产的百分比 × TQQQ 涨跌 = 对总资产的影响（其余资产当作不动）。
//
// 用法（Yahoo chart JSON，period1=2000-01-01 起，interval=1d）：
//   node scripts/tqqq-ladder-backtest.mjs SPY.json VIX.json QQQ.json
import { readFileSync } from 'node:fs';
import { TQQQ_GATE_CONFIG, walkTqqqLadder } from '../deploy/tqqq-gate.mjs';

function yahooSeries(path) {
  const result = JSON.parse(readFileSync(path, 'utf8')).chart.result[0];
  const closes = result.indicators.adjclose?.[0]?.adjclose ?? result.indicators.quote[0].close;
  return result.timestamp
    .map((ts, i) => ({ date: new Date(ts * 1000).toISOString().slice(0, 10), close: closes[i] }))
    .filter((row) => Number.isFinite(row.close));
}

const [spyPath, vixPath, qqqPath] = process.argv.slice(2);
if (!qqqPath) {
  console.error('用法: node scripts/tqqq-ladder-backtest.mjs SPY.json VIX.json QQQ.json');
  process.exit(1);
}
const spy = yahooSeries(spyPath);
const vix = yahooSeries(vixPath);
const qqq = new Map(yahooSeries(qqqPath).map((row) => [row.date, row.close]));

const { dates, days } = walkTqqqLadder({ spy, vix });

// 模拟 TQQQ 净值
const tqqq = new Map();
let level = 100;
let prevQqq = null;
for (const date of dates) {
  const q = qqq.get(date);
  if (q && prevQqq) level *= 1 + 3 * (q / prevQqq - 1) - 0.0095 / 252;
  if (q) prevQqq = q;
  tqqq.set(date, level);
}

const tiers = TQQQ_GATE_CONFIG.tiers;
const pct = (v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;

// 按轮次汇总：一轮 = episodeStart 相同
const episodes = new Map();
let prevAllowed = 0;
for (const day of days) {
  const { reading, allowedTier, episodeStart } = day;
  if (allowedTier > prevAllowed && allowedTier >= TQQQ_GATE_CONFIG.firstTqqqTier) {
    const key = episodeStart;
    if (!episodes.has(key)) episodes.set(key, { buys: [], start: reading.date });
    const ep = episodes.get(key);
    const already = ep.buys.reduce((sum, b) => sum + b.weight, 0);
    const weight = tiers[allowedTier].tqqqCapPct - already;
    if (weight > 0) {
      ep.buys.push({
        date: reading.date, index: day.index, tier: allowedTier, weight,
        dd: reading.drawdownPct, vix: reading.vixClose, trendOk: reading.trendOk, price: tqqq.get(reading.date),
      });
    }
  }
  prevAllowed = allowedTier;
}

console.log('规则：', tiers.map((t) => `${t.tier}档 SPY≤-${t.spyDrawdownMinPct}%${t.vixCloseMin ? `&VIX≥${t.vixCloseMin}` : ''}→TQQQ≤${t.tqqqCapPct}%`).join(' | '));
console.log(`一档一批、间隔 ${TQQQ_GATE_CONFIG.batchGapSessions} 个交易日；200 日线 20 日变化 < ${TQQQ_GATE_CONFIG.slopeFloorPct}% 降一档\n`);

for (const ep of episodes.values()) {
  const firstIndex = ep.buys[0].index;
  const endIndex = Math.min(dates.length - 1, firstIndex + 252);
  let worst = 0;
  let worstDate = null;
  let impactAtEnd = 0;
  for (let i = firstIndex; i <= endIndex; i += 1) {
    const price = tqqq.get(dates[i]);
    let impact = 0;
    for (const b of ep.buys) if (b.index <= i) impact += b.weight * (price / b.price - 1);
    if (impact < worst) { worst = impact; worstDate = dates[i]; }
    if (i === endIndex) impactAtEnd = impact;
  }
  const done = endIndex - firstIndex >= 252;
  console.log(`■ ${ep.start} 起`);
  for (const b of ep.buys) {
    console.log(`   ${b.date}  第${b.tier}档  SPY ${pct(b.dd)}  VIX ${b.vix.toFixed(2)}${b.trendOk ? '' : '（200日线下行，已降档）'}  → 加到 ${tiers[b.tier].tqqqCapPct}%（+${b.weight}%）`);
  }
  console.log(`   之后一年内对总资产最深影响 ${pct(worst)}${worstDate ? `（${worstDate}）` : ''}；${done ? '12 个月后' : `至今（${dates[endIndex]}）`} ${pct(impactAtEnd)}\n`);
}

// ── 牛市回调 vs 熊市：从「第一次进第 2 档」那天起，之后又跌多少 ──
// 熊市 = 之后一年内 SPY 收盘离 52 周高点跌到 ≤ -20%；否则算牛市回调。
// 结果写进 src/regimeScenarios.ts（网页的牛/熊切换按钮用）。
const spyPx = new Map(spy.map((row) => [row.date, row.close]));
const qqqPx = qqq;
const scenarios = [];
for (const ep of episodes.values()) {
  const entry = ep.buys[0];
  const i0 = entry.index;
  const i1 = Math.min(dates.length - 1, i0 + 252);
  let worstSpyDd = 0;
  const fall = (px) => {
    let low = Infinity; let lowIndex = i0;
    for (let i = i0; i <= i1; i += 1) { const v = px.get(dates[i]); if (v < low) { low = v; lowIndex = i; } }
    return { pct: (low / px.get(dates[i0]) - 1) * 100, sessions: lowIndex - i0 };
  };
  for (const day of days) if (day.index >= i0 && day.index <= i1) worstSpyDd = Math.min(worstSpyDd, day.reading.drawdownPct);
  const spyFall = fall(spyPx); const qqqFall = fall(qqqPx); const tqqqFall = fall(tqqq);
  // 见底之后，SPY 要多少个交易日回到进场那天的价格（之后一直没回到就是 null）
  let back = null;
  for (let i = i0 + spyFall.sessions + 1; i < dates.length; i += 1) if (spyPx.get(dates[i]) >= spyPx.get(dates[i0])) { back = i - i0; break; }
  scenarios.push({
    complete: i1 - i0 >= 252,
    start: entry.date, bear: worstSpyDd <= -20, spyDdAtEntry: +entry.dd.toFixed(1), spyDdWorst: +worstSpyDd.toFixed(1),
    spyFurther: +spyFall.pct.toFixed(1), qqqFurther: +qqqFall.pct.toFixed(1), tqqqFurther: +tqqqFall.pct.toFixed(1),
    sessionsToLow: spyFall.sessions, sessionsBackToEntry: back,
  });
}
console.log('\n进第 2 档之后又跌了多少（SPY / QQQ / TQQQ 模拟，一年内最低）：');
for (const s of scenarios) {
  console.log(`  ${s.start} ${s.complete ? (s.bear ? '熊市' : '牛市') : '进行中'}  进场时 SPY ${pct(s.spyDdAtEntry)} → 最深 ${pct(s.spyDdWorst)} | 之后再跌 SPY ${pct(s.spyFurther)} QQQ ${pct(s.qqqFurther)} TQQQ ${pct(s.tqqqFurther)} | ${s.sessionsToLow} 天见底，${s.sessionsBackToEntry ?? '未'} 天回到进场价`);
}
const median = (xs) => { const v = [...xs].sort((a, b) => a - b); const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const summary = {};
for (const bear of [false, true]) {
  const g = scenarios.filter((s) => s.complete && s.bear === bear);
  const f = (k) => ({ median: +median(g.map((s) => s[k])).toFixed(1), worst: Math.min(...g.map((s) => s[k])) });
  const backs = g.map((s) => s.sessionsBackToEntry).filter((v) => v !== null);
  const row = {
    count: g.length, episodes: g.map((s) => s.start),
    spyDdWorst: f('spyDdWorst'), spyFurther: f('spyFurther'), qqqFurther: f('qqqFurther'), tqqqFurther: f('tqqqFurther'),
    sessionsToLowMedian: median(g.map((s) => s.sessionsToLow)),
    sessionsBackToEntryMedian: backs.length ? median(backs) : null,
  };
  summary[bear ? 'bear' : 'bull'] = row;
  console.log(`${bear ? '熊市' : '牛市回调'} ${JSON.stringify(row)}`);
}
console.log(`\nSCENARIO_JSON ${JSON.stringify(summary)}`);
