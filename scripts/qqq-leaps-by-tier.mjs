#!/usr/bin/env node
// 什么时候买 QQQ 长期看涨期权（LEAPS）最合适？2000–2026 每个月第一个交易日都买一次，
// 按「当天在第几档」和「当天 VIX 区间」分组，看持有 12 个月后的结果。
//
// 和 tqqq-options-by-tier.mjs 的区别（吸收 2026-11 的 QQQ 远期期权研究报告）：
//   · 标的换成 QQQ（TQQQ 2028-01 期权 IV 77.5%，QQQ 同期限只有 28.2%，用 TQQQ 期权要付两层波动率成本）
//   · 长期期权的 IV 不等于 VIX：恐慌时期限结构倒挂，远期 IV 低得多。
//     近似：QQQ 长期 IV = 1.06 × (0.45 × VIX + 0.55 × 19)，校准点：2026-11-20 VIX 35.89 → 28.2%（报告核实值）；
//     VIX 17 → 约 19%（平静期 1 年期 IV 约 18–21%）
//   · 合约：18 个月到期，持有 12 个月后卖出（还剩 6 个月）；行权价三种：
//     深实值 delta≈0.8（报告推荐）、平值、虚值 1.2 倍
// 仍是 Black-Scholes 近似，不含买卖价差，样本按月重叠，只看相对高低。
//
// 用法：node scripts/qqq-leaps-by-tier.mjs SPY.json VIX.json QQQ.json
import { readFileSync } from 'node:fs';
import { walkTqqqLadder } from '../deploy/tqqq-gate.mjs';

function yahooSeries(path) {
  const r = JSON.parse(readFileSync(path, 'utf8')).chart.result[0];
  const c = r.indicators.quote[0].close;
  return r.timestamp.map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), close: c[i] })).filter((x) => Number.isFinite(x.close));
}
const [spyPath, vixPath, qqqPath] = process.argv.slice(2);
const spy = yahooSeries(spyPath);
const vix = yahooSeries(vixPath);
const qqqRows = yahooSeries(qqqPath);
const qqq = new Map(qqqRows.map((x) => [x.date, x.close]));
const vixMap = new Map(vix.map((x) => [x.date, x.close]));
const { dates, days } = walkTqqqLadder({ spy, vix });
const tierOf = new Map(days.map((d) => [d.reading.date, d.reading.tier]));

function normCdf(x) { const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2); const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2); return x >= 0 ? (1 + y) / 2 : (1 - y) / 2; }
const R = 0.04;
function call(S, K, T, v) {
  if (T <= 0) return Math.max(0, S - K);
  const d1 = (Math.log(S / K) + (R + v * v / 2) * T) / (v * Math.sqrt(T)); const d2 = d1 - v * Math.sqrt(T);
  return S * normCdf(d1) - K * Math.exp(-R * T) * normCdf(d2);
}
function delta(S, K, T, v) { return normCdf((Math.log(S / K) + (R + v * v / 2) * T) / (v * Math.sqrt(T))); }
function strikeForDelta(S, T, v, target) {
  let lo = S * 0.2; let hi = S * 2;
  for (let i = 0; i < 60; i += 1) { const mid = (lo + hi) / 2; if (delta(S, mid, T, v) > target) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
const longIv = (vixValue) => 1.06 * (0.45 * vixValue + 0.55 * 19) / 100;
console.log(`校准：VIX 35.89 → 长期 IV ${(longIv(35.89) * 100).toFixed(1)}%（报告 28.2%）；VIX 17 → ${(longIv(17) * 100).toFixed(1)}%`);

const T0 = 1.5; const HOLD = 252;
const samples = [];
let lastMonth = '';
for (let i = 0; i + HOLD < dates.length; i += 1) {
  const d = dates[i]; const month = d.slice(0, 7);
  if (month === lastMonth) continue;
  lastMonth = month;
  const S0 = qqq.get(d); const v0 = vixMap.get(d); const tier = tierOf.get(d);
  if (!S0 || !v0 || tier === undefined) continue;
  const iv0 = longIv(v0);
  const exitDate = dates[i + HOLD]; const S1 = qqq.get(exitDate); const iv1 = longIv(vixMap.get(exitDate));
  const res = {};
  for (const [label, K] of [['深实值', strikeForDelta(S0, T0, iv0, 0.8)], ['平值', S0], ['虚值1.2x', S0 * 1.2]]) {
    const c0 = call(S0, K, T0, iv0);
    res[label] = call(S1, K, T0 - HOLD / 252, iv1) / c0 - 1;
  }
  samples.push({ date: d, tier, vix: v0, res, shares: S1 / S0 - 1 });
}

const median = (xs) => { const v = [...xs].sort((a, b) => a - b); const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const pct = (v) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)}%`;
function report(title, groups) {
  console.log(`\n${title}`);
  console.log('                   次数 | 深实值Δ0.8: 中位 / 赚钱比例 / 亏过半 | 平值: 中位 / 赚钱 / 亏过半 | 虚值1.2x: 中位 / 赚钱 / 亏过半 | QQQ正股 中位 / 赚钱');
  for (const [name, g] of groups) {
    if (!g.length) continue;
    const stat = (k) => `${pct(median(g.map((s) => s.res[k])))} / ${Math.round(100 * g.filter((s) => s.res[k] > 0).length / g.length)}% / ${Math.round(100 * g.filter((s) => s.res[k] < -0.5).length / g.length)}%`;
    console.log(`  ${name.padEnd(16)} ${String(g.length).padStart(3)} | ${stat('深实值')} | ${stat('平值')} | ${stat('虚值1.2x')} | ${pct(median(g.map((s) => s.shares)))} / ${Math.round(100 * g.filter((s) => s.shares > 0).length / g.length)}%`);
  }
}
report('按当天分档：', [0, 1, 2, 3, 4].map((t) => [`第${t}档`, samples.filter((s) => s.tier === t)]));
report('按当天 VIX：', [['<15', 0, 15], ['15–20', 15, 20], ['20–30', 20, 30], ['30–40', 30, 40], ['>40', 40, 999]].map(([n, lo, hi]) => [`VIX ${n}`, samples.filter((s) => s.vix >= lo && s.vix < hi)]));
report('全部月份：', [['全部', samples]]);
