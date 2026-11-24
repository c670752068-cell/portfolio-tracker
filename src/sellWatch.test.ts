import { describe, expect, it } from 'vitest';
import { buildSellWatch, cnnLabel, halfShares, sellActionFor, sentimentOf } from './sellWatch';
import type { PortfolioMetrics, QuantChannelAlert } from './types';

const alert = (z: number): QuantChannelAlert => ({ available: true, state: 'neutral', signal: 'neutral', label: '', as_of: '2026-11-23', z_score: z, complete_close: true, decision_use: false, buy_veto: false, reason: '' });
// AAPL 已突破、WMT 到 +1、MSFT 快到、KO 没拿着、QQQM 定投底仓、NVDA 在下沿
const alerts = { AAPL: alert(1.62), WMT: alert(1.12), MSFT: alert(0.86), KO: alert(1.86), QQQM: alert(1.7), NVDA: alert(-1.9) };
const metrics = {
  totalValue: 100_000,
  holdingsMetrics: [
    { holding: { symbol: 'US.AAPL', shares: 20 }, marketValue: 3_000, cost: 2_500, costKnown: true },
    { holding: { symbol: 'WMT', shares: 15 }, marketValue: 1_500, cost: 1_600, costKnown: true },
    { holding: { symbol: 'MSFT', shares: 4 }, marketValue: 2_000, cost: 1_800, costKnown: true },
    { holding: { symbol: 'QQQM', shares: 50 }, marketValue: 12_000, cost: 10_000, costKnown: true },
    { holding: { symbol: 'NVDA', shares: 10 }, marketValue: 1_800, cost: 2_000, costKnown: true },
  ],
} as unknown as PortfolioMetrics;
const held = new Set(['AAPL', 'WMT', 'MSFT', 'QQQM', 'NVDA']);
const build = () => buildSellWatch({ alerts, metrics, held, cnn: 50, vix: 18 })!;

describe('情绪', () => {
  it('CNN 分级：≥75 极度贪婪、55–75 贪婪、45–55 中性、25–45 恐惧、≤25 极度恐惧', () => {
    expect([90, 60, 50, 30, 10].map(cnnLabel)).toEqual(['极度贪婪', '贪婪', '中性', '恐惧', '极度恐惧']);
  });
  it('过热：CNN ≥ 75，或 CNN ≥ 55 且 VIX < 15；VIX ≥ 30 或 CNN ≤ 25 算恐慌', () => {
    expect(sentimentOf(80, 18).level).toBe('hot');
    expect(sentimentOf(60, 13).level).toBe('hot');
    expect(sentimentOf(60, 18).level).toBe('warm');
    expect(sentimentOf(50, 18).level).toBe('normal');
    expect(sentimentOf(10, 35).level).toBe('fear');
  });
});

describe('卖出档：拿着的哪些该卖、卖多少', () => {
  it('Z ≥ 1.5 卖完，Z ≥ 1 卖一半，0.75 起快到了，再低不管', () => {
    expect([1.5, 1.49, 1, 0.99, 0.75, 0.74].map(sellActionFor)).toEqual(['all', 'half', 'half', 'watch', 'watch', null]);
  });

  it('卖一半：整数股向下取整、1 股就卖 1 股、碎股按一半', () => {
    expect([15, 20, 1, 0.5].map(halfShares)).toEqual([7, 10, 1, 0.25]);
  });

  it('只列拿着的（没拿着的 KO 不列）、QQQM 定投底仓不列；按 Z 从高到低', () => {
    expect(build().items.map((i) => [i.symbol, i.action])).toEqual([['AAPL', 'all'], ['WMT', 'half'], ['MSFT', 'watch']]);
  });

  it('写清卖多少股、约多少钱：AAPL 卖完 20 股 $3,000；WMT 卖一半 7 股 $700；合计 2 只 $3,700', () => {
    const w = build();
    expect(w.items[0]).toMatchObject({ shares: 20, sellShares: 20, sellValue: 3_000 });
    expect(w.items[0].pnlPct).toBeCloseTo(20);
    expect(w.items[1]).toMatchObject({ shares: 15, sellShares: 7, sellValue: 700 });
    expect(w.items[2]).toMatchObject({ sellShares: 0, sellValue: 0 });
    expect(w.sellCount).toBe(2);
    expect(w.sellValue).toBe(3_700);
  });

  it('通道数据还没到：返回 null', () => {
    expect(buildSellWatch({ alerts: null, metrics, held, cnn: 50, vix: 18 })).toBeNull();
  });
});
