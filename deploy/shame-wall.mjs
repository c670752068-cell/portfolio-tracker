// 耻辱柱（2026-11-22 用户要求）：把亏得多的买入挂出来，时不时回去看一眼。
//
// 两类：
//   · 还拿着的：按券商成本（cost_basis，覆盖全部历史买入）算浮亏；下面列出决策日志里记录的
//     每一笔买入（日期、价格、买的时候在第几档、VIX、CNN）。
//   · 已经卖掉的：决策日志里的买卖按先进先出配对算实亏；卖价没记录的按卖出当天收盘价。
//     期权也算（一张 = 100 股；决策日志里期权只记到标的，不分行权价）；期权卖价没记录就标「卖价待补」，
//     去决策日志补上卖出价才算得出亏多少。
//     10-12 之前就拿着的底仓没有买入记录：用读空恢复时记下、后来作废的那条买入里的券商整仓均价
//     还原出底仓成本，先进先出时最先卖掉它（没有买入日期，教训写「10-12 之前买的」）。
// 只挂亏损 ≥ 10% 的（卖价待补的先挂上）。排序（2026-11-24 用户要求）：确认卖出 = 确认亏损，
// 已卖的置顶、按亏损金额从大到小；卖价待补的排在已卖最后；还拿着的在下面，按亏损幅度从大到小。
// 每条配一句教训（买的时候在第几档）。

import { RESTORE_VOID_REASON, isDustTrade } from './decision-log.mjs';

export const SHAME_MIN_LOSS_PCT = 10;
const LEVERAGED = new Set(['TQQQ', 'SOXL', 'TSLL', 'NVDL', 'FNGU', 'FAS', 'UDOW', 'NAIL', 'UPRO', 'SPXL', 'TECL', 'SQQQ', 'QLD', 'SSO']);
const TIER_NAMES = ['卖出档', '回调', '恐慌', '深度恐慌', '极端'];
const OPTION_MULTIPLIER = 100;

function finite(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
const norm = (symbol) => String(symbol || '').trim().toUpperCase().replace(/^US\./, '');
const dateOf = (iso) => (typeof iso === 'string' ? iso.slice(0, 10) : null);
const groupKey = (t) => `${norm(t.symbol)}|${t.asset_type === 'option' ? 'option' : 'stock'}`;

/**
 * 10-12 之前就拿着的仓位，决策日志里没有买入记录；卖掉时先进先出要先吃掉这部分底仓。
 * 读空恢复时记下、后来作废的那几条买入，带着券商的整仓均价：取每个标的最早的一条，
 * 减掉它之前日志里真买的，剩下的就是底仓（数量、成本）。底仓没有买入日期，不出买入记录。
 */
function openingLots(trades, live) {
  const earliest = new Map();
  const restores = trades
    .filter((t) => t && t.voided === true && t.voided_reason === RESTORE_VOID_REASON && t.side === 'BUY')
    .sort((a, b) => String(a.trade_time).localeCompare(String(b.trade_time)));
  for (const t of restores) if (!earliest.has(groupKey(t))) earliest.set(groupKey(t), t);
  const lots = new Map();
  for (const [key, restore] of earliest) {
    const qty = finite(restore.qty);
    const price = finite(restore.price);
    if (!(qty > 0) || !(price > 0)) continue;
    let heldQty = 0;
    let heldCost = 0;
    const before = live
      .filter((t) => groupKey(t) === key && String(t.trade_time) <= String(restore.trade_time))
      .sort((a, b) => String(a.trade_time).localeCompare(String(b.trade_time)));
    for (const t of before) {
      const q = finite(t.qty) ?? 0;
      if (t.side === 'BUY' && finite(t.price) > 0) { heldQty += q; heldCost += q * finite(t.price); }
      if (t.side === 'SELL' && heldQty > 0) { const left = Math.max(0, heldQty - q); heldCost *= left / heldQty; heldQty = left; }
    }
    const openQty = qty - heldQty;
    const openCost = qty * price - heldCost;
    if (openQty > 1e-9 && openCost > 0) lots.set(key, { qty: openQty, price: openCost / openQty, record: null });
  }
  return lots;
}

function buyRecord(trade, tierAt) {
  const date = dateOf(trade.trade_time);
  const ind = trade.indicators || {};
  const tier = date && tierAt ? tierAt(date) : null;
  return {
    date,
    qty: finite(trade.qty),
    price: finite(trade.price),
    tier,
    vix: finite(ind.vix),
    cnn: finite(ind.cnn_fear_greed),
    qqqDrawdownPct: finite(ind.qqq_drawdown_pct),
  };
}

/** 一句教训：看这几笔买入里最「不该买」的那一笔。 */
export function shameLesson({ symbol, assetType, buys }) {
  const leveraged = assetType === 'option' || LEVERAGED.has(symbol);
  const withTier = buys.filter((b) => b.tier !== null && b.tier !== undefined);
  if (withTier.length === 0) return buys.length ? null : '10-12 之前买的，没有买入记录';
  const worst = withTier.reduce((a, b) => (b.tier < a.tier ? b : a));
  const where = `第 ${worst.tier} 档（${TIER_NAMES[worst.tier] ?? ''}）`;
  const vix = worst.vix !== null ? `，VIX ${worst.vix.toFixed(0)}` : '';
  if (assetType === 'option' && worst.tier < 2) return `${where}就买期权${vix}——期权第 2 档起才买，只买 QQQ 深实值`;
  if (assetType === 'option' && symbol !== 'QQQ') return `买了 ${symbol} 期权——只买 QQQ 深实值长期期权`;
  if (leveraged && worst.tier < 2) return `${where}就买了杠杆${vix}——TQQQ 类第 2 档起才开`;
  if (worst.tier === 0) return `${where}就加仓${vix}，市场还没跌`;
  if (worst.qqqDrawdownPct !== null && worst.qqqDrawdownPct >= 10 && worst.tier < 2) return `只看 QQQ 跌了 ${worst.qqqDrawdownPct.toFixed(0)}% 就买，SPY 还没到`;
  return `${where}买入${vix}`;
}

/**
 * positions：券商持仓快照的 positions；trades：决策日志 trades；
 * closeAt(symbol, date) → 那天（或之前最近一天）的收盘价；tierAt(date) → 那天收盘的分档（0–4）或 null。
 */
export function buildShameWall({ positions = [], trades = [], closeAt = () => null, tierAt = () => null, minLossPct = SHAME_MIN_LOSS_PCT } = {}) {
  // 零碎成交不算；但卖价没记录（price 为 0）的卖出不是零碎，isDustTrade 会把它误判掉，单独放行
  const unknownPrice = (t) => !(finite(t.price) > 0) && Math.abs(finite(t.qty) ?? 0) >= 1;
  // 已作废的（读空恢复重复记的买入、零碎持仓）不算
  const live = (Array.isArray(trades) ? trades : []).filter((t) => t && t.status !== 'void' && t.voided !== true && !t.draft && (unknownPrice(t) || !isDustTrade(t)));
  const entries = [];

  // ── 还拿着的：按券商成本 ──
  for (const p of Array.isArray(positions) ? positions : []) {
    const symbol = norm(p.symbol);
    const cost = finite(p.cost_basis);
    const value = finite(p.market_value);
    if (!symbol || cost === null || cost <= 0 || value === null) continue;
    const assetType = p.asset_type === 'option' ? 'option' : 'stock';
    const pnl = value - cost;
    const pnlPct = (pnl / cost) * 100;
    if (pnlPct > -minLossPct) continue;
    const buys = live
      .filter((t) => t.side === 'BUY' && norm(t.symbol) === symbol && ((t.asset_type === 'option') === (assetType === 'option')))
      .map((t) => buyRecord(t, tierAt))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const label = assetType === 'option'
      ? `${symbol} ${finite(p.strike) ?? ''}${p.option_type === 'put' ? 'P' : 'C'} ${String(p.expiry || '').slice(0, 7)}`.trim()
      : symbol;
    entries.push({
      key: `held:${label}`, status: 'held', symbol, label, assetType,
      qty: finite(p.qty), cost, value, pnl, pnlPct, buys,
      lesson: shameLesson({ symbol, assetType, buys }),
    });
  }

  // ── 已经卖掉的：正股 / ETF、期权分开，各自按先进先出配对 ──
  const groups = new Map();
  for (const t of live) {
    const assetType = t.asset_type === 'option' ? 'option' : 'stock';
    const symbol = norm(t.symbol);
    const key = groupKey(t);
    if (!groups.has(key)) groups.set(key, { key, symbol, assetType, list: [] });
    groups.get(key).list.push(t);
  }
  const opening = openingLots(Array.isArray(trades) ? trades : [], live);
  for (const { key, symbol, assetType, list } of groups.values()) {
    const multiplier = assetType === 'option' ? OPTION_MULTIPLIER : 1;
    list.sort((a, b) => String(a.trade_time).localeCompare(String(b.trade_time)));
    const lots = opening.has(key) ? [{ ...opening.get(key) }] : [];
    // pending = 卖价没记录（期权没有收盘价可补）的那部分成本
    const closed = { cost: 0, proceeds: 0, pendingCost: 0, buys: [], sells: [] };
    for (const t of list) {
      const qty = finite(t.qty);
      if (!qty || qty <= 0) continue;
      if (t.side === 'BUY') {
        const price = finite(t.price);
        if (price && price > 0) lots.push({ qty, price, record: buyRecord(t, tierAt) });
        continue;
      }
      const date = dateOf(t.trade_time);
      let exit = finite(t.price);
      if ((!exit || exit <= 0) && assetType === 'stock') exit = date ? finite(closeAt(symbol, date)) : null;
      const priced = Boolean(exit && exit > 0);
      if (!priced && assetType === 'stock') continue;
      let remaining = qty;
      let matched = false;
      while (remaining > 1e-9 && lots.length) {
        const lot = lots[0];
        const take = Math.min(lot.qty, remaining);
        if (priced) {
          closed.cost += take * lot.price * multiplier;
          closed.proceeds += take * exit * multiplier;
        } else {
          closed.pendingCost += take * lot.price * multiplier;
        }
        if (lot.record && !closed.buys.includes(lot.record)) closed.buys.push(lot.record);
        lot.qty -= take;
        remaining -= take;
        matched = true;
        if (lot.qty <= 1e-9) lots.shift();
      }
      if (matched) closed.sells.push({ date, qty, price: priced ? exit : null, estimated: !(finite(t.price) > 0) });
    }
    if (closed.cost <= 0 && closed.pendingCost <= 0) continue;
    const pricePending = closed.pendingCost > 0;
    const pnl = pricePending ? null : closed.proceeds - closed.cost;
    const pnlPct = pnl === null ? null : (pnl / closed.cost) * 100;
    if (pnlPct !== null && pnlPct > -minLossPct) continue;
    const label = assetType === 'option' ? `${symbol} 期权` : symbol;
    entries.push({
      key: `sold:${symbol}|${assetType}`, status: 'sold', symbol, label, assetType,
      qty: null,
      cost: closed.cost + closed.pendingCost,
      value: pricePending ? null : closed.proceeds,
      pnl, pnlPct, pricePending,
      soldAt: closed.sells.length ? closed.sells[closed.sells.length - 1].date : null,
      buys: closed.buys, sells: closed.sells,
      lesson: shameLesson({ symbol, assetType, buys: closed.buys }),
    });
  }

  // 已卖的置顶：按亏损金额从大到小，卖价待补的排在已卖最后；还拿着的按亏损幅度从大到小
  const rank = (e) => (e.status === 'sold' ? (e.pnl === null ? 1 : 0) : 2);
  entries.sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? a.pnl - b.pnl : rank(a) === 2 ? a.pnlPct - b.pnlPct : 0));
  const lossOf = (list) => list.reduce((sum, e) => sum + Math.min(0, e.pnl ?? 0), 0);
  const sold = entries.filter((e) => e.status === 'sold');
  return {
    minLossPct,
    count: entries.length,
    totalLoss: lossOf(entries),
    soldCount: sold.length,
    soldLoss: lossOf(sold),
    heldLoss: lossOf(entries.filter((e) => e.status === 'held')),
    entries,
  };
}
