import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PortfolioBeta } from '../portfolioBeta';
import type { PositionGuard } from '../positionGuard';
import { OPEN } from '../tqqqGate.fixtures';
import { buildLadderModel } from '../tqqqLadderModel';
import type { ExchangeRates, PortfolioMetrics } from '../types';
import { TqqqLadderPanel } from './TqqqLadderPanel';

const NAV = 160_564;
const rates = { USD: 1 } as unknown as ExchangeRates;
const metrics = {
  totalValue: NAV,
  holdingsMetrics: [{ holding: { symbol: 'TQQQ' }, marketValue: 14_748.75 }, { holding: { symbol: 'QQQM' }, marketValue: 20_398.51 }],
} as unknown as PortfolioMetrics;
const line = { value: 8_910.06, costValue: 8_910.06, marketValue: 0, costMissing: 0, weight: 8_910.06 / NAV, cap: 0.05, limitValue: NAV * 0.05, remainingValue: 0, overByValue: 881.87, overLimit: true };
const guard = { positionPct: 61.9, capPct: 50, overPct: 11.9, overValue: 19_111.2, signals: { panicOpen: true, cnn: 9.7, vix: 35.89 }, options: { total: line, tqqq: line } } as unknown as PositionGuard;
const beta: PortfolioBeta = { beta: 1.43, cap: 1.43, over: 0, contributions: [], missing: [], asOf: null };
const gate = { ...OPEN, spy: { ...OPEN.spy!, close: 689.81, high: 779.09, highDate: '2026-10-06', drawdownPct: -11.46 } };
const model = buildLadderModel({
  gate, metrics, guard, beta, tqqqBeta: 3.8,
  limits: { room: 0, binding: 'total', pending: false, lines: [{ kind: 'ladder', label: '分档', room: 9_335.83, text: '' }, { kind: 'total', label: '总仓位', room: 0, text: '' }, { kind: 'beta', label: 'Beta', room: 0, text: '' }] },
});
// 去掉 React 静态渲染插在相邻文字之间的 <!-- --> 标记，方便按显示的文字断言
const render = (regime: 'bull' | 'bear' = 'bull') => renderToStaticMarkup(<TqqqLadderPanel model={model} displayCurrency="USD" rates={rates} regime={regime} />).replace(/<!-- -->/g, '');

describe('TQQQ 分档与仓位（ChatGPT 设计稿）', () => {
  it('四块：买入状态、当前总仓位、市场位置、情景亏损', () => {
    const out = render();
    for (const key of ['decisions', 'position', 'market', 'scenario']) expect(out).toContain(`data-ladder-card="${key}"`);
    expect(out).toContain('TQQQ 分档与仓位');
  });

  it('买入状态：TQQQ / QQQM / 期权都「不能买」，写原因，提示暂停加仓', () => {
    const out = render();
    expect(out.match(/data-allowed="false"/g)).toHaveLength(3);
    expect(out).toContain('总仓位已超');
    expect(out).toContain('期权预算已超');
    expect(out).toContain('暂停加仓');
  });

  it('当前总仓位：大字 61.9%、/ 50% 上限、超 11.9 个点、约 $19,111.20，超出部分红色；Beta 1.43 / 1.43 到上限', () => {
    const out = render();
    expect(out).toMatch(/data-position-pct="true">61\.9%</);
    expect(out).toContain('超 11.9 个点');
    expect(out).toContain('约 $19,111.20');
    expect(out).toContain('data-position-excess');
    expect(out).toContain('到上限');
    expect(out).toContain('期权成本 ');
  });

  it('市场位置：SPY $689.81 −11.5%，刻度带各档价格；默认展开「距第 3 档」：SPY 再跌 4.0%、VIX 差 0.11', () => {
    const out = render();
    expect(out).toContain('$689.81');
    expect(out).toContain('$662.23');
    expect(out).toContain('第 2 档 · 恐慌');
    expect(out).toMatch(/data-tier-detail="3"/);
    expect(out).toContain('距第 3 档');
    expect(out).toMatch(/data-tier-spy="true">再跌 4\.0%</);
    expect(out).toMatch(/data-tier-vix="true">差 0\.11</);
    expect(out.match(/data-tier-button=/g)).toHaveLength(5);
  });

  it('规则都藏在 ⓘ 里（悬停 / 点一下才出来）', () => {
    const out = render();
    expect(out).toContain('data-rules-trigger');
    expect(out).toMatch(/group-hover:visible/);
    expect(out).toContain('判定顺序');
  });

  it('情景亏损：牛市 TQQQ −$2,640、QQQM −$979；熊市 TQQQ −$10,501，写「只加 QQQM」', () => {
    const bull = render('bull');
    expect(bull).toContain('−$2,640.03');
    expect(bull).toContain('−$979.13');
    expect(bull).toContain('牛熊难辨时，多买 QQQM、不买 TQQQ。');
    const bear = render('bear');
    expect(bear).toContain('−$10,501.11');
    expect(bear).toContain('只加 QQQM');
  });

  it('还没读到：显示读取中，按不能买处理', () => {
    const empty = buildLadderModel({ gate: null, metrics, guard: null, beta: null, limits: null, tqqqBeta: null });
    expect(renderToStaticMarkup(<TqqqLadderPanel model={empty} displayCurrency="USD" rates={rates} />)).toContain('读到之前按不能买处理');
  });
});
