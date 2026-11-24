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

  it('买入状态：三样都「不能买」时整张卡变红，顶上一条实心红色「禁止加仓」，写超了多少', () => {
    const out = render();
    expect(out.match(/data-allowed="false"/g)).toHaveLength(3);
    expect(out).toContain('data-all-blocked="true"');
    expect(out).toMatch(/data-block-banner="true"[^>]*>|role="alert" data-block-banner/);
    expect(out).toContain('禁止加仓');
    expect(out).toContain('总仓位超 11.9 个点（约 $19,111.20）');
    expect(out).toContain('alert-pulse');
    expect(out).toContain('总仓位已超');
    expect(out).toContain('期权预算已超');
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

  it('市场位置：卡片按第 2 档染橙色，档位徽章实心；SPY、VIX 数字按严重程度上色', () => {
    const out = render();
    expect(out).toContain('data-tone="2"');
    expect(out).toContain('border-orange-500');
    expect(out).toContain('$689.81');
    expect(out).toContain('$662.23');
    expect(out).toContain('⚠ 第 2 档 · 恐慌');
    expect(out).toContain('background:#ea580c');
    expect(out.match(/data-tier-button=/g)).toHaveLength(5);
    expect(out).toContain('data-ruler-fill');
  });

  it('默认展开第 3 档：大字写规则「跌 ≥ 15%」「≥ 36」「20%」，小字写现在差多少，最后一行写到了也不能买', () => {
    const out = render();
    expect(out).toMatch(/data-tier-detail="3"/);
    expect(out).toContain('第 3 档 · 深度恐慌');
    expect(out).toMatch(/data-tier-spy-rule="true">跌 ≥ 15%</);
    expect(out).toMatch(/data-tier-vix-rule="true">≥ 36</);
    expect(out).toMatch(/data-tier-cap="true">≤ 20%</);
    expect(out).toMatch(/data-tier-spy="true">✗ 现在 −11\.5% · 再跌 4\.0%</);
    expect(out).toMatch(/data-tier-vix="true">✗ 现在 35\.89 · 差 0\.11</);
    expect(out).toContain('你现在 9.2%');
    expect(out).toContain('本档可加 10.8%');
    expect(out).toContain('🚫 到了也不能买 —— 总仓位已超');
  });

  it('每一档写清楚能买 / 不能买：总仓位上限、TQQQ、期权，先买什么、不买什么（不写原因）', () => {
    const out = render();
    expect(out).toContain('data-tier-plan');
    expect(out).toMatch(/data-plan-total="true">50%</);
    expect(out).toContain('你现在 61.9%');
    expect(out).toMatch(/data-plan-options="true">≤ 5%</);
    expect(out).toContain('只买 QQQ 深实值');
    expect(out).toMatch(/data-plan-first="true"[\s\S]*?TQQQ → QQQ 期权/);
    expect(out).toMatch(/data-plan-avoid="true"[\s\S]*?TQQQ 期权、个股期权/);
    expect(out.match(/✓ 能买/g)).toHaveLength(2);
  });

  it('第 1 档：总仓位不加，TQQQ、期权都写「不能买」，只做 QQQM 定投', () => {
    const tier1 = renderToStaticMarkup(<TqqqLadderPanel model={{ ...model, defaultTier: 1 }} displayCurrency="USD" rates={rates} />).replace(/<!-- -->/g, '');
    expect(tier1).toMatch(/data-tier-detail="1"/);
    expect(tier1).toMatch(/data-plan-total="true">不加</);
    expect(tier1).toMatch(/data-tier-cap="true">不能买</);
    expect(tier1).toMatch(/data-plan-options="true">不能买</);
    expect(tier1).toMatch(/data-plan-first="true"[\s\S]*?QQQM</);
    expect(tier1).toMatch(/data-plan-avoid="true"[\s\S]*?TQQQ、期权、加仓</);
  });

  it('熊市视角：第 2 档起 TQQQ、期权也写不能买，只买 QQQM', () => {
    const bear = buildLadderModel({ gate, metrics, guard, beta, tqqqBeta: 3.8, bearMode: true, limits: model.ctx.limits });
    const out = renderToStaticMarkup(<TqqqLadderPanel model={bear} displayCurrency="USD" rates={rates} />).replace(/<!-- -->/g, '');
    expect(out).toMatch(/data-tier-cap="true">不能买</);
    expect(out).toMatch(/data-plan-first="true"[\s\S]*?QQQM</);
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

describe('第 0 档 = 卖出档：只写拿着的哪些该卖、卖多少', () => {
  const watch = {
    asOf: '2026-11-23',
    items: [
      { symbol: 'AAPL', name: '苹果', z: 1.62, action: 'all' as const, shares: 20, value: 3_000, sellShares: 20, sellValue: 3_000, weightPct: 3, pnlPct: 18 },
      { symbol: 'WMT', name: '沃尔玛', z: 1.12, action: 'half' as const, shares: 15, value: 1_500, sellShares: 7, sellValue: 700, weightPct: 1.5, pnlPct: -6 },
      { symbol: 'MSFT', name: '微软', z: 0.86, action: 'watch' as const, shares: 4, value: 2_000, sellShares: 0, sellValue: 0, weightPct: 2, pnlPct: 11 },
    ],
    sellCount: 2, sellValue: 3_700,
    sentiment: { cnn: 80, cnnLabel: '极度贪婪', vix: 13, level: 'hot' as const, label: '过热' },
  };
  const modelAt = (tier: number) => buildLadderModel({
    gate: { ...gate, tier, tierName: tier === 0 ? '卖出档' : '回调', marketTier: tier, spy: { ...gate.spy!, close: 770, drawdownPct: tier === 0 ? -1.2 : -7.3 } },
    metrics, guard, beta, tqqqBeta: 3.8, sellWatch: watch,
    limits: { room: 0, binding: 'ladder', pending: false, lines: [] },
  });
  const html = (tier = 0, open = 0) => renderToStaticMarkup(<TqqqLadderPanel model={{ ...modelAt(tier), defaultTier: open }} displayCurrency="USD" rates={rates} />).replace(/<!-- -->/g, '');

  it('在卖出档：每只写「卖完 / 卖一半」、多少股、约多少钱，最后一行合计', () => {
    const out = html();
    expect(out).toContain('data-sell-zone');
    expect(out).toContain('现在就在这一档');
    expect(out).toMatch(/data-sell-item="AAPL"[\s\S]*?data-sell-action="all"[^>]*>卖完<[\s\S]*?20 股 ≈ \$3,000\.00/);
    expect(out).toMatch(/data-sell-item="WMT"[\s\S]*?data-sell-action="half"[^>]*>卖一半<[\s\S]*?7 股 ≈ \$700\.00/);
    expect(out).toContain('快到 Z +1：MSFT +0.86');
    expect(out).toMatch(/data-sell-verdict="sell"[^>]*>要卖 2 只 · 合计约 \$3,700\.00</);
  });

  it('不写 SPY、VIX、TQQQ 仓位；只一行规则和情绪', () => {
    const box = html().split('data-sell-zone')[1].split('data-ladder-card="scenario"')[0];
    expect(box).toContain('Z ≥ 1.5 ');
    expect(box).toMatch(/data-sell-mood="true"[^>]*>过热</);
    expect(box).not.toContain('data-tier-plan');
    expect(box).not.toContain('SPY 回撤');
    expect(box).not.toContain('TQQQ');
  });

  it('还没到卖出档：照样列出来，但最后一行写「先不卖」', () => {
    const out = html(1, 0);
    expect(out).toContain('还没到');
    expect(out).toMatch(/data-sell-verdict="wait"[^>]*>还没到卖出档 · 先不卖</);
  });

  it('回调档：总仓位「不加」，TQQQ、期权不能买，只做 QQQM 定投，一句「买了也赚不到多少」', () => {
    const out = html(1, 1);
    expect(out).toMatch(/data-plan-total="true">不加</);
    expect(out).toMatch(/data-tier-cap="true">不能买</);
    expect(out).toMatch(/data-plan-first="true"[\s\S]*?QQQM 定投/);
    expect(out).toMatch(/data-plan-avoid="true"[\s\S]*?TQQQ、期权、加仓/);
    expect(out).toContain('回调买了也赚不到多少 · 仓位放小，基本不买');
  });

  it('五档按钮第一个叫「卖出档」', () => {
    expect(html()).toMatch(/data-tier-button="0"[\s\S]*?卖出档/);
  });
});
