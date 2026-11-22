#!/usr/bin/env node
// TQQQ 期权应该在第几档买？回测：每一轮在「第一次进第 2 / 3 / 4 档」那天买一张 TQQQ 长期看涨期权，
// 看 3 / 6 / 12 个月后值多少，和同样的钱买 TQQQ 正股比。
//
// 近似做法（没有历史期权报价）：
//   · TQQQ = QQQ 日收益 ×3（扣 0.95%/年费用）
//   · 期权价格用 Black-Scholes，隐含波动率 = 3.3 × VIX（夹在 40%～200%），利率 4%
//     —— VIX 高时期权贵、之后 VIX 回落期权会「缩水」，这个效应包含在里面
//   · 合约：14 个月到期；行权价两种：平值（= 现价）和虚值（= 1.5 × 现价，接近你现在持有的 70/90/100C）
// 只是粗略估算，真实成交价会因买卖价差、波动率偏斜等更差。
//
// 用法：node scripts/tqqq-options-by-tier.mjs SPY.json VIX.json QQQ.json
import { readFileSync } from 'node:fs';
import { walkTqqqLadder } from '../deploy/tqqq-gate.mjs';
import { optionDelta } from '../deploy/portfolio-beta.mjs';

function yahooSeries(path) {
  const r = JSON.parse(readFileSync(path, 'utf8')).chart.result[0];
  const c = r.indicators.quote[0].close;
  return r.timestamp.map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), close: c[i] })).filter((x) => Number.isFinite(x.close));
}
const [spyPath, vixPath, qqqPath] = process.argv.slice(2);
const spy = yahooSeries(spyPath);
const vix = yahooSeries(vixPath);
const qqq = new Map(yahooSeries(qqqPath).map((x) => [x.date, x.close]));
const vixMap = new Map(vix.map((x) => [x.date, x.close]));
const { dates, days } = walkTqqqLadder({ spy, vix });

const tqqq = new Map();
let level = 100; let prev = null;
for (const d of dates) { const q = qqq.get(d); if (q && prev) level *= 1 + 3 * (q / prev - 1) - 0.0095 / 252; if (q) prev = q; tqqq.set(d, level); }

function normCdf(x) { const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2); const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2); return x >= 0 ? (1 + y) / 2 : (1 - y) / 2; }
function callPrice(S, K, T, v, r = 0.04) {
  if (T <= 0) return Math.max(0, S - K);
  const d1 = (Math.log(S / K) + (r + v * v / 2) * T) / (v * Math.sqrt(T)); const d2 = d1 - v * Math.sqrt(T);
  return S * normCdf(d1) - K * Math.exp(-r * T) * normCdf(d2);
}
const iv = (vixValue) => Math.min(2, Math.max(0.4, 3.3 * vixValue / 100));
const T0 = 14 / 12;

// 每一轮：第一次进 2/3/4 档的日子
const episodes = new Map();
let prevAllowed = 0;
for (const day of days) {
  if (day.allowedTier > prevAllowed && day.allowedTier >= 2) {
    const ep = episodes.get(day.episodeStart) ?? { entries: {} };
    ep.entries[day.allowedTier] ??= day.index;
    episodes.set(day.episodeStart, ep);
  }
  prevAllowed = day.allowedTier;
}
// 熊市判定：进场后一年内 SPY 离 52 周高点跌到 ≤ -20%
const dd = new Map(days.map((d) => [d.index, d.reading.drawdownPct]));
const isBear = (i0) => { let w = 0; for (let i = i0; i <= Math.min(dates.length - 1, i0 + 252); i += 1) w = Math.min(w, dd.get(i) ?? 0); return w <= -20; };

const HORIZONS = [63, 126, 252];
const rows = [];
for (const ep of episodes.values()) {
  for (const [tier, i0] of Object.entries(ep.entries)) {
    if (i0 + 252 >= dates.length) continue; // 还没走完一年的不算
    const S0 = tqqq.get(dates[i0]); const v0 = iv(vixMap.get(dates[i0]));
    const row = { date: dates[i0], tier: +tier, bear: isBear(i0), vix: vixMap.get(dates[i0]), iv0: v0, res: {} };
    for (const [label, k] of [['ATM', 1.0], ['OTM', 1.5]]) {
      const K = S0 * k; const c0 = callPrice(S0, K, T0, v0);
      row.res[label] = { delta0: optionDelta({ spot: S0, strike: K, years: T0, vol: v0 }), cost: c0 / S0 };
      for (const h of HORIZONS) {
        const S = tqqq.get(dates[i0 + h]); const v = iv(vixMap.get(dates[i0 + h]));
        row.res[label][h] = callPrice(S, K, T0 - h / 252, v) / c0 - 1;
      }
      // 期间最低（看会不会归零）
      let worst = 0;
      for (let h = 1; h <= 252; h += 1) { const S = tqqq.get(dates[i0 + h]); const v = iv(vixMap.get(dates[i0 + h])); worst = Math.min(worst, callPrice(S, K, T0 - h / 252, v) / c0 - 1); }
      row.res[label].worst = worst;
    }
    row.shares = Object.fromEntries(HORIZONS.map((h) => [h, tqqq.get(dates[i0 + h]) / S0 - 1]));
    rows.push(row);
  }
}
rows.sort((a, b) => a.date.localeCompare(b.date) || a.tier - b.tier);
const pct = (v) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)}%`;
console.log('date        档 牛熊 VIX  IV   | 平值 ATM: 3月 / 6月 / 12月 / 期间最差 | 虚值1.5x: 3月 / 6月 / 12月 / 最差 | 正股 3/6/12月');
for (const r of rows) {
  const a = r.res.ATM; const o = r.res.OTM;
  console.log(`${r.date}  ${r.tier}  ${r.bear ? '熊' : '牛'}  ${r.vix.toFixed(0).padStart(3)} ${(r.iv0 * 100).toFixed(0).padStart(3)}% | ${pct(a[63])} / ${pct(a[126])} / ${pct(a[252])} / ${pct(a.worst)} | ${pct(o[63])} / ${pct(o[126])} / ${pct(o[252])} / ${pct(o.worst)} | ${pct(r.shares[63])} / ${pct(r.shares[126])} / ${pct(r.shares[252])}`);
}
const median = (xs) => { const v = [...xs].sort((a, b) => a - b); const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
console.log('\n中位数（12 个月后 / 期间最差），按 档 × 牛熊：');
for (const tier of [2, 3, 4]) for (const bear of [false, true]) {
  const g = rows.filter((r) => r.tier === tier && r.bear === bear); if (!g.length) continue;
  console.log(`  第${tier}档 ${bear ? '熊市' : '牛市'} ${g.length} 次: 平值 ${pct(median(g.map((r) => r.res.ATM[252])))} / 最差 ${pct(median(g.map((r) => r.res.ATM.worst)))} · 虚值 ${pct(median(g.map((r) => r.res.OTM[252])))} / 最差 ${pct(median(g.map((r) => r.res.OTM.worst)))} · 正股 ${pct(median(g.map((r) => r.shares[252])))}  归零(虚值12月<-90%) ${g.filter((r) => r.res.OTM[252] < -0.9).length}/${g.length}`);
}
