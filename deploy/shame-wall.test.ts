import { describe, expect, it } from 'vitest';
import { buildShameWall, shameLesson } from './shame-wall.mjs';

const ind = (vix: number) => ({ vix, cnn_fear_greed: 20, qqq_drawdown_pct: 6 });
const trade = (o: Record<string, unknown>) => ({ status: 'pending_note', asset_type: 'stock', indicators: ind(20), ...o });
const tierAt = (date: string) => (date >= '2026-11-20' ? 2 : 0);

describe('耻辱柱', () => {
  it('还拿着的：按券商成本算，亏 ≥10% 才挂；按亏损幅度排序；附上每笔买入在第几档', () => {
    const wall = buildShameWall({
      positions: [
        { symbol: 'TQQQ', asset_type: 'etf', qty: 345, cost_basis: 23_511.73, market_value: 14_748.75 },
        { symbol: 'SOXL', asset_type: 'etf', qty: 45, cost_basis: 4_027.88, market_value: 1_501.62 },
        { symbol: 'MCD', asset_type: 'stock', qty: 15, cost_basis: 3_829, market_value: 4_080 },
        { symbol: 'GOOG', asset_type: 'stock', qty: 47, cost_basis: 14_148, market_value: 13_000 },
        { symbol: 'NVDA', asset_type: 'stock', qty: 0.005, cost_basis: -5_376, market_value: 0.7 },
      ],
      trades: [
        trade({ symbol: 'TQQQ', side: 'BUY', asset_type: 'etf', qty: 100, price: 60, trade_time: '2026-10-16T20:00:00Z' }),
        trade({ symbol: 'TQQQ', side: 'BUY', asset_type: 'etf', qty: 0.01, price: 60, trade_time: '2026-10-17T20:00:00Z' }), // 零碎，不算
      ],
      tierAt,
    });
    expect(wall.entries.map((e: { label: string }) => e.label)).toEqual(['SOXL', 'TQQQ']);
    const tqqq = wall.entries[1];
    expect(tqqq.status).toBe('held');
    expect(tqqq.pnlPct).toBeCloseTo((14_748.75 / 23_511.73 - 1) * 100, 6);
    expect(tqqq.buys).toHaveLength(1);
    expect(tqqq.buys[0]).toMatchObject({ date: '2026-10-16', tier: 0, vix: 20 });
    expect(tqqq.lesson).toBe('第 0 档（卖出档）就买了杠杆，VIX 20——TQQQ 类第 2 档起才开');
    expect(wall.totalLoss).toBeCloseTo((1_501.62 - 4_027.88) + (14_748.75 - 23_511.73), 4);
  });

  it('期权：按合约分开挂，第 3 档之前买的写「期权第 3 档起才买」', () => {
    const wall = buildShameWall({
      positions: [{ symbol: 'NKE', asset_type: 'option', qty: 3, cost_basis: 662.43, market_value: 7.5, strike: 55, expiry: '2027-01-15', option_type: 'call' }],
      trades: [trade({ symbol: 'NKE', side: 'BUY', asset_type: 'option', qty: 3, price: 2.2, trade_time: '2026-11-04T20:00:00Z', indicators: ind(16.6) })],
      tierAt,
    });
    expect(wall.entries[0].label).toBe('NKE 55C 2027-01');
    expect(wall.entries[0].lesson).toBe('第 0 档（卖出档）就买期权，VIX 17——期权第 2 档起才买，只买 QQQ 深实值');
  });

  it('已卖出的：先进先出配对；卖价没记录就用卖出当天收盘价', () => {
    const wall = buildShameWall({
      positions: [],
      trades: [
        trade({ symbol: 'AVL', side: 'BUY', qty: 50, price: 20, trade_time: '2026-10-20T20:00:00Z' }),
        trade({ symbol: 'AVL', side: 'BUY', qty: 25, price: 16, trade_time: '2026-10-25T20:00:00Z' }),
        trade({ symbol: 'AVL', side: 'SELL', qty: 75, price: 0, trade_time: '2026-11-18T20:00:00Z' }),
        trade({ symbol: 'FAS', side: 'BUY', qty: 10, price: 150, trade_time: '2026-10-20T20:00:00Z' }),
        trade({ symbol: 'FAS', side: 'SELL', qty: 10, price: 156, trade_time: '2026-10-22T20:00:00Z' }), // 赚的，不挂
      ],
      closeAt: (symbol: string, date: string) => (symbol === 'AVL' && date === '2026-11-18' ? 12 : null),
      tierAt,
    });
    expect(wall.entries).toHaveLength(1);
    const avl = wall.entries[0];
    expect(avl.status).toBe('sold');
    expect(avl.cost).toBeCloseTo(50 * 20 + 25 * 16);
    expect(avl.value).toBeCloseTo(75 * 12);
    expect(avl.pnlPct).toBeCloseTo((900 / 1400 - 1) * 100, 6);
    expect(avl.sells[0]).toMatchObject({ estimated: true, price: 12 });
  });

  it('没有买入记录（10-12 之前买的）也挂，并说明', () => {
    expect(shameLesson({ symbol: 'NVDA', assetType: 'stock', buys: [] })).toBe('10-12 之前买的，没有买入记录');
  });

  it('第 2 档买的 TQQQ 期权：时机对了，品种不对', () => {
    expect(shameLesson({ symbol: 'TQQQ', assetType: 'option', buys: [{ date: '2026-11-20', qty: 1, price: 1, tier: 2, vix: 36, cnn: 10, qqqDrawdownPct: 15 }] }))
      .toBe('买了 TQQQ 期权——只买 QQQ 深实值长期期权');
  });

  it('第 2 档按规则买的杠杆不算「不该买」', () => {
    expect(shameLesson({ symbol: 'TQQQ', assetType: 'stock', buys: [{ date: '2026-11-20', qty: 1, price: 1, tier: 2, vix: 36, cnn: 10, qqqDrawdownPct: 15 }] }))
      .toBe('第 2 档（恐慌）买入，VIX 36');
  });
});

describe('确认卖出 = 确认亏损：已卖的置顶，按亏损金额从大到小（2026-11-24）', () => {
  const wall = buildShameWall({
    positions: [
      // 还拿着、亏得比例最大（−70%），但还没卖，排在已卖的下面
      { symbol: 'NKE', asset_type: 'option', qty: 2, cost_basis: 1_560, market_value: 470, strike: 45, expiry: '2028-01-21', option_type: 'call' },
      { symbol: 'SOXL', asset_type: 'etf', qty: 45, cost_basis: 4_000, market_value: 1_900 },
    ],
    trades: [
      // AVL：卖了亏 $600（−30%）
      trade({ symbol: 'AVL', side: 'BUY', qty: 100, price: 20, trade_time: '2026-10-20T20:00:00Z' }),
      trade({ symbol: 'AVL', side: 'SELL', qty: 100, price: 14, trade_time: '2026-11-18T20:00:00Z' }),
      // GDX：卖了亏 $1,200（−20%），金额更大，排在 AVL 前面
      trade({ symbol: 'GDX', side: 'BUY', qty: 100, price: 60, trade_time: '2026-10-20T20:00:00Z' }),
      trade({ symbol: 'GDX', side: 'SELL', qty: 100, price: 48, trade_time: '2026-11-19T20:00:00Z' }),
      // TSLL 期权：1 张 = 100 股，买 3.00 卖 0.50 → 亏 $250
      trade({ symbol: 'TSLL', side: 'BUY', asset_type: 'option', qty: 1, price: 3, trade_time: '2026-10-21T20:00:00Z' }),
      trade({ symbol: 'TSLL', side: 'SELL', asset_type: 'option', qty: 1, price: 0.5, trade_time: '2026-11-20T20:00:00Z' }),
      // PDD 期权：卖价没记录 → 卖价待补
      trade({ symbol: 'PDD', side: 'BUY', asset_type: 'option', qty: 1, price: 2.865082, trade_time: '2026-10-30T20:30:00Z' }),
      trade({ symbol: 'PDD', side: 'SELL', asset_type: 'option', qty: 1, price: null, trade_time: '2026-11-23T21:30:00Z' }),
    ],
    tierAt,
  });

  it('顺序：已卖（GDX −$1,200 → AVL −$600 → TSLL 期权 −$250）→ 卖价待补的 PDD 期权 → 还拿着的', () => {
    expect(wall.entries.map((e: { label: string; status: string }) => `${e.status}:${e.label}`)).toEqual([
      'sold:GDX', 'sold:AVL', 'sold:TSLL 期权', 'sold:PDD 期权', 'held:NKE 45C 2028-01', 'held:SOXL',
    ]);
  });

  it('期权一张按 100 股算；PDD 卖价没记录：成本 $286.51、亏多少待补', () => {
    const tsll = wall.entries.find((e: { label: string }) => e.label === 'TSLL 期权');
    expect(tsll).toMatchObject({ cost: 300, value: 50, pnl: -250, assetType: 'option', soldAt: '2026-11-20' });
    const pdd = wall.entries.find((e: { label: string }) => e.label === 'PDD 期权');
    expect(pdd).toMatchObject({ pricePending: true, pnl: null, pnlPct: null, value: null, soldAt: '2026-11-23' });
    expect(pdd.cost).toBeCloseTo(286.5082, 4);
  });

  it('合计分开算：已卖确认亏损 −$2,050（待补的不算进去），还拿着浮亏', () => {
    expect(wall.soldCount).toBe(4);
    expect(wall.soldLoss).toBeCloseTo(-2_050, 6);
    expect(wall.heldLoss).toBeCloseTo((470 - 1_560) + (1_900 - 4_000), 6);
    expect(wall.totalLoss).toBeCloseTo(wall.soldLoss + wall.heldLoss, 6);
  });

  it('卖了但亏不到 10% 的不挂', () => {
    const small = buildShameWall({
      trades: [
        trade({ symbol: 'MCD', side: 'BUY', qty: 10, price: 100, trade_time: '2026-10-20T20:00:00Z' }),
        trade({ symbol: 'MCD', side: 'SELL', qty: 10, price: 95, trade_time: '2026-11-18T20:00:00Z' }),
      ],
      tierAt,
    });
    expect(small.entries).toEqual([]);
  });
});

describe('耻辱柱不算已作废的成交', () => {
  it('读空恢复重复记的 TSLA「买入 17」作废以后，买入记录里只剩真的那几笔', () => {
    const phantom = (date: string) => trade({
      symbol: 'TSLA', side: 'BUY', qty: 17, price: 380.293984, trade_time: `${date}T21:30:00Z`,
      voided: true, voided_reason: '读空恢复重复记账',
    });
    const wall = buildShameWall({
      positions: [{ symbol: 'TSLA', asset_type: 'stock', qty: 17, cost_basis: 6_465, market_value: 5_000 }],
      trades: [
        phantom('2026-10-30'), phantom('2026-11-02'), phantom('2026-11-09'),
        trade({ symbol: 'TSLA', side: 'BUY', qty: 3, price: 300, trade_time: '2026-11-20T21:30:00Z' }),
      ],
      tierAt,
    });
    expect(wall.entries[0].buys.map((b: { date: string; qty: number }) => [b.date, b.qty])).toEqual([['2026-11-20', 3]]);
  });
});

describe('耻辱柱：10-12 之前的底仓用作废的读空恢复记录还原成本', () => {
  const restore = (o: Record<string, unknown>) => trade({ side: 'BUY', voided: true, voided_reason: '读空恢复重复记账', ...o });

  it('AVL：恢复记录 75 @ 32.541745 减掉 10-22 真买的 25 @ 29.614213，底仓 50 @ 34.00551 先卖掉', () => {
    const wall = buildShameWall({
      trades: [
        trade({ symbol: 'AVL', side: 'BUY', qty: 25, price: 29.614213, trade_time: '2026-10-22T20:30:00Z' }),
        restore({ symbol: 'AVL', qty: 75, price: 32.541745, trade_time: '2026-10-30T20:30:00Z' }),
        restore({ symbol: 'AVL', qty: 75, price: 32.541745, trade_time: '2026-11-09T21:30:00Z' }),
        trade({ symbol: 'AVL', side: 'SELL', qty: 75, price: 12, trade_time: '2026-11-18T21:30:00Z' }),
      ],
      tierAt,
    });
    const avl = wall.entries.find((e: { label: string }) => e.label === 'AVL');
    expect(avl.cost).toBeCloseTo(75 * 32.541745, 4);
    expect(avl.value).toBeCloseTo(75 * 12, 6);
    // 作废的恢复记录不出买入记录；底仓也没有买入日期
    expect(avl.buys.map((b: { date: string; qty: number }) => [b.date, b.qty])).toEqual([['2026-10-22', 25]]);
  });

  it('PDD 期权：只有作废的恢复记录和一笔卖出——底仓成本 $286.51 挂上、卖价待补、写「10-12 之前买的」', () => {
    const wall = buildShameWall({
      trades: [
        restore({ symbol: 'PDD', asset_type: 'option', qty: 1, price: 2.865082, trade_time: '2026-10-30T20:30:00Z' }),
        restore({ symbol: 'PDD', asset_type: 'option', qty: 1, price: 2.865082, trade_time: '2026-11-23T21:30:00Z' }),
        trade({ symbol: 'PDD', side: 'SELL', asset_type: 'option', qty: 1, price: null, trade_time: '2026-11-23T21:30:00Z' }),
      ],
      tierAt,
    });
    const pdd = wall.entries.find((e: { label: string }) => e.label === 'PDD 期权');
    expect(pdd).toMatchObject({ status: 'sold', pricePending: true, pnl: null, buys: [], lesson: '10-12 之前买的，没有买入记录' });
    expect(pdd.cost).toBeCloseTo(286.5082, 4);
  });

  it('恢复记录全是日志里真买过的（NVDA 20 → 恢复 20）：没有底仓，不多算', () => {
    const wall = buildShameWall({
      trades: [
        trade({ symbol: 'NVDA', side: 'BUY', qty: 20, price: 216.375716, trade_time: '2026-10-16T20:30:00Z' }),
        restore({ symbol: 'NVDA', qty: 20, price: 216.375716, trade_time: '2026-10-30T20:30:00Z' }),
        trade({ symbol: 'NVDA', side: 'SELL', qty: 20, price: 150, trade_time: '2026-11-20T21:30:00Z' }),
      ],
      tierAt,
    });
    const nvda = wall.entries.find((e: { label: string }) => e.label === 'NVDA');
    expect(nvda.cost).toBeCloseTo(20 * 216.375716, 4);
    expect(nvda.buys).toHaveLength(1);
  });
});

