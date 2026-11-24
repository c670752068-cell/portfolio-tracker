import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ExchangeRates } from '../types';
import type { ShameWallData } from '../shameWall';
import { ShameWallView } from './ShameWall';

const rates = { USD: 1 } as unknown as ExchangeRates;
const wall: ShameWallData = {
  minLossPct: 10, count: 2, totalLoss: -9_418,
  entries: [
    {
      key: 'held:NKE 55C', status: 'held', symbol: 'NKE', label: 'NKE 55C 2027-01', assetType: 'option',
      cost: 662, value: 7, pnl: -655, pnlPct: -98.9, lesson: '第 0 档（卖出档）就买期权，VIX 17——期权第 2 档起才买，只买 QQQ 深实值',
      buys: [{ date: '2026-11-04', qty: 3, price: 2.2, tier: 0, vix: 16.6, cnn: 20, qqqDrawdownPct: 3 }],
    },
    {
      key: 'held:TQQQ', status: 'held', symbol: 'TQQQ', label: 'TQQQ', assetType: 'stock',
      cost: 23_512, value: 14_749, pnl: -8_763, pnlPct: -37.3, lesson: '第 0 档（卖出档）就买了杠杆，VIX 20——TQQQ 类第 2 档起才开',
      buys: [{ date: '2026-10-16', qty: 100, price: 60, tier: 0, vix: 20, cnn: 18, qqqDrawdownPct: 6 }, { date: '2026-11-20', qty: 10, price: 41, tier: 2, vix: 36, cnn: 10, qqqDrawdownPct: 17 }],
    },
  ],
};

describe('耻辱柱页面', () => {
  it('顶上写合计亏多少；每条大字写亏损幅度和金额、一句教训', () => {
    const out = renderToStaticMarkup(<ShameWallView wall={wall} displayCurrency="USD" rates={rates} />);
    expect(out).toContain('耻辱柱 · 亏损 ≥ 10% 的买入');
    expect(out).toMatch(/data-shame-total="true">-\$9,418\.00</);
    expect(out).toContain('-98.9%');
    expect(out).toContain('-$8,763.00');
    expect(out).toContain('期权第 2 档起才买，只买 QQQ 深实值');
    expect(out).toContain('还拿着');
  });

  it('每笔买入标出日期、第几档（按档位上色）、VIX', () => {
    const out = renderToStaticMarkup(<ShameWallView wall={wall} displayCurrency="USD" rates={rates} />);
    expect(out).toContain('10-16 买 · 第0档卖出档 · VIX 20');
    expect(out).toContain('11-20 买 · 第2档恐慌 · VIX 36');
    expect(out).toContain('bg-orange-500/15');
  });

  it('已卖的置顶（确认亏损），卖价待补的写「卖价待补」和成本；还拿着的在下面', () => {
    const mixed: ShameWallData = {
      ...wall, count: 4, soldCount: 2, soldLoss: -1_200, heldLoss: -9_418, totalLoss: -10_618,
      entries: [
        { key: 'sold:GDX|stock', status: 'sold', symbol: 'GDX', label: 'GDX', assetType: 'stock', cost: 6_000, value: 4_800, pnl: -1_200, pnlPct: -20, soldAt: '2026-11-19', buys: [], lesson: null },
        { key: 'sold:PDD|option', status: 'sold', symbol: 'PDD', label: 'PDD 期权', assetType: 'option', cost: 286.51, value: null, pnl: null, pnlPct: null, pricePending: true, soldAt: '2026-11-23', buys: [], lesson: null },
        ...wall.entries,
      ],
    };
    const out = renderToStaticMarkup(<ShameWallView wall={mixed} displayCurrency="USD" rates={rates} />).replace(/<!-- -->/g, '');
    expect(out).toMatch(/data-shame-group="sold"[\s\S]*data-shame-entry="GDX"[\s\S]*data-shame-entry="PDD 期权"[\s\S]*data-shame-group="held"[\s\S]*data-shame-entry="NKE 55C 2027-01"/);
    expect(out).toContain('已卖出 11-19 · 确认亏损');
    expect(out).toMatch(/data-shame-pending="true">卖价待补</);
    expect(out).toContain('成本 $286.51');
    expect(out).toContain('去「决策日志」补上卖出价');
    expect(out).toMatch(/data-shame-sold-total="true">-\$1,200\.00 \+ 1 笔待补</);
    // 已卖的全都卖价待补：不写 $0.00
    const onlyPending = { ...mixed, soldLoss: 0, entries: mixed.entries.filter((e) => e.key !== 'sold:GDX|stock') };
    expect(renderToStaticMarkup(<ShameWallView wall={onlyPending} displayCurrency="USD" rates={rates} />)).toMatch(/data-shame-sold-total="true">卖价待补</);
  });

  it('加载中 / 取不到 / 没有亏损的', () => {
    expect(renderToStaticMarkup(<ShameWallView wall={null} loading displayCurrency="USD" rates={rates} />)).toContain('加载中');
    expect(renderToStaticMarkup(<ShameWallView wall={null} error="暂时取不到" displayCurrency="USD" rates={rates} />)).toContain('暂时取不到');
    expect(renderToStaticMarkup(<ShameWallView wall={{ minLossPct: 10, count: 0, totalLoss: 0, entries: [] }} displayCurrency="USD" rates={rates} />)).toContain('现在没有亏损');
  });
});
