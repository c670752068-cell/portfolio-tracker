import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CLOSED, OPEN } from '../tqqqGate.fixtures';
import type { ExchangeRates, PortfolioMetrics } from '../types';
import { TqqqGateBanner } from './TqqqGateBanner';

const metrics = {
  totalValue: 150_000,
  holdingsMetrics: [{ holding: { symbol: 'TQQQ', name: 'TQQQ' }, marketValue: 5_000 }],
} as unknown as PortfolioMetrics;
const rates = { USD: 1 } as unknown as ExchangeRates;
const html = (gate: Parameters<typeof TqqqGateBanner>[0]['gate']) =>
  renderToStaticMarkup(<TqqqGateBanner gate={gate} metrics={metrics} displayCurrency="USD" rates={rates} />);

describe('总览 TQQQ 闸门横幅', () => {
  it('关着：红色「禁止开仓」、三个条件、手痒的代价、现有持仓不能再加', () => {
    const out = html(CLOSED);
    expect(out).toContain('data-tqqq-gate="closed"');
    expect(out).toContain('🔒 TQQQ 禁止开仓');
    expect(out).toContain('VIX 收盘 35.89（要 ≥ 36）');
    expect(out).toContain('价格看起来再便宜也不买');
    expect(out).toContain('73%（2022-01）');
    expect(out).toContain('不能再加');
  });

  it('关着但盘中已满足：提示等收盘、现在不要买', () => {
    const out = html({ ...CLOSED, preview: { vix: 37.2, spy: 600, drawdownPct: -12.3, wouldOpen: true } });
    expect(out).toContain('等今天收盘确认');
    expect(out).toContain('现在不要买');
  });

  it('开着：绿色，写第几批、还能买多少、下一批什么时候', () => {
    const out = html(OPEN);
    expect(out).toContain('data-tqqq-gate="open"');
    expect(out).toContain('TQQQ 允许开仓 · 第 1/3 批');
    expect(out).toContain('还能买');
    expect(out).toContain('再过 10 个交易日');
    expect(out).not.toContain('价格看起来再便宜也不买');
  });

  it('还没读到：按关闭处理', () => {
    expect(html(null)).toContain('读到之前按关闭处理');
  });
});
