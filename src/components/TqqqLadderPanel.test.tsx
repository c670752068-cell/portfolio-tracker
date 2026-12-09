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
    expect(out).toContain('🚫 到了也不能买 —— 总仓位已超');
  });

  it('档内台阶：第 3 档写「−15% · 30%」「−17.5% · 35%」「−20% · 40%」，没到的档看「这一档最多」', () => {
    const out = render();
    expect(out).toContain('data-tier-plan');
    expect(out.match(/data-plan-step="[\d.]+"/g)).toEqual(['data-plan-step="15"', 'data-plan-step="17.5"', 'data-plan-step="20"']);
    expect(out).toMatch(/data-plan-step="20" data-active="true"[^>]*>−20% · 40%</);
    expect(out).toContain('这一档最多（台阶给满）');
    expect(out).toMatch(/data-plan-total="true">≤ 40%</);
    expect(out).toMatch(/data-plan-qqqm="true">≤ 15%</);
    expect(out).toMatch(/data-plan-options="true">≤ 5%</);
    expect(out).toContain('只买 QQQ 深实值');
    expect(out).toMatch(/data-plan-first="true"[\s\S]*?QQQ 期权/);
    expect(out).toMatch(/data-plan-avoid="true"[\s\S]*?TQQQ 期权、个股期权/);
  });

  it('当前第 2 档、SPY −11.5%：这一步是 −10%，合计 ≤ 10%、只给 QQQM，TQQQ、期权不能买', () => {
    const now = renderToStaticMarkup(<TqqqLadderPanel model={{ ...model, defaultTier: 2 }} displayCurrency="USD" rates={rates} />).replace(/<!-- -->/g, '');
    expect(now).toMatch(/data-plan-step="10" data-active="true"[^>]*>−10% · 10%</);
    expect(now).toContain('这一步 · SPY 跌到 −10%');
    expect(now).toMatch(/data-plan-total="true">≤ 10%</);
    expect(now).toMatch(/data-plan-qqqm="true">≤ 10%</);
    expect(now).toMatch(/data-tier-cap="true">不能买</);
    expect(now).toMatch(/data-plan-options="true">不能买</);
  });

  it('第 1 档（回调）：台阶 −5% 0% · −7.5% 5% · −10% 10%，最多 10% 全 QQQM，TQQQ、期权不能买', () => {
    const tier1 = renderToStaticMarkup(<TqqqLadderPanel model={{ ...model, defaultTier: 1 }} displayCurrency="USD" rates={rates} />).replace(/<!-- -->/g, '');
    expect(tier1).toMatch(/data-tier-detail="1"/);
    expect(tier1).toContain('−5% · 0%');
    expect(tier1).toContain('−7.5% · 5%');
    expect(tier1).toContain('−10% · 10%');
    expect(tier1).toMatch(/data-plan-total="true">≤ 10%</);
    expect(tier1).toMatch(/data-tier-cap="true">不能买</);
    expect(tier1).toMatch(/data-plan-options="true">不能买</);
    expect(tier1).toMatch(/data-plan-avoid="true"[\s\S]*?TQQQ、期权</);
    expect(tier1).toContain('回调买了也赚不到多少');
  });

  it('熊市视角：换熊市表——第 2 档 −10% 只给 QQQM 5%；第 3 档最多 20%（TQQQ 7.5%）', () => {
    const bear = buildLadderModel({ gate, metrics, guard, beta, tqqqBeta: 3.8, bearMode: true, limits: model.ctx.limits });
    const now = renderToStaticMarkup(<TqqqLadderPanel model={{ ...bear, defaultTier: 2 }} displayCurrency="USD" rates={rates} />).replace(/<!-- -->/g, '');
    expect(now).toContain('档内台阶（熊市表）');
    expect(now).toMatch(/data-plan-qqqm="true">≤ 5%</);
    expect(now).toMatch(/data-tier-cap="true">不能买</);
    const t3 = renderToStaticMarkup(<TqqqLadderPanel model={bear} displayCurrency="USD" rates={rates} />).replace(/<!-- -->/g, '');
    expect(t3).toMatch(/data-plan-total="true">≤ 20%</);
    expect(t3).toMatch(/data-tier-cap="true">≤ 7.5%</);
  });

  it('规则都藏在 ⓘ 里（悬停 / 点一下才出来）', () => {
    const out = render();
    expect(out).toContain('data-rules-trigger');
    expect(out).toMatch(/group-hover:visible/);
    expect(out).toContain('判定顺序');
  });

  it('情景亏损：牛市 TQQQ −$2,640、QQQM −$979；熊市 TQQQ −$10,501，写「用熊市表」', () => {
    const bull = render('bull');
    expect(bull).toContain('−$2,640.03');
    expect(bull).toContain('−$979.13');
    expect(bull).toContain('牛熊难辨时，多买 QQQM、不买 TQQQ。');
    const bear = render('bear');
    expect(bear).toContain('−$10,501.11');
    expect(bear).toContain('熊市：用熊市表，回调档不买，深档仓位减半。');
  });

  it('还没读到：显示读取中，按不能买处理', () => {
    const empty = buildLadderModel({ gate: null, metrics, guard: null, beta: null, limits: null, tqqqBeta: null });
    expect(renderToStaticMarkup(<TqqqLadderPanel model={empty} displayCurrency="USD" rates={rates} />)).toContain('读到之前按不能买处理');
  });
});

describe('第 0 档 = 卖出档：只写拿着的哪些该卖、卖多少', () => {
  const watch = {
    asOf: '2026-11-23',
    fedAlarm: { on: true, text: '债券在报警：市场还押着加息' },
    items: [
      { symbol: 'AAPL', name: '苹果', z: 1.62, action: 'all' as const, shares: 20, value: 3_000, sellShares: 20, sellValue: 3_000, weightPct: 3, pnlPct: 18 },
      { symbol: 'WMT', name: '沃尔玛', z: 1.12, action: 'half' as const, shares: 15, value: 1_500, sellShares: 7, sellValue: 700, weightPct: 1.5, pnlPct: -6 },
      { symbol: 'MSFT', name: '微软', z: 1.06, action: 'watch' as const, shares: 4, value: 2_000, sellShares: 0, sellValue: 0, weightPct: 2, pnlPct: 11 },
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
    expect(out).toContain('快到 Z +1.5：MSFT +1.06');
    expect(out).toMatch(/data-sell-fed-alarm="true"[^>]*>🚨 债券在报警：市场还押着加息 → 冲上沿的卖完</);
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

  it('现在在回调档 −7.3%：这一步是 −5%，观望、QQQM 只定投，一句「买了也赚不到多少」', () => {
    const out = html(1, 1);
    expect(out).toMatch(/data-plan-step="5" data-active="true"/);
    expect(out).toMatch(/data-plan-total="true">观望</);
    expect(out).toMatch(/data-plan-qqqm="true">只定投</);
    expect(out).toMatch(/data-tier-cap="true">不能买</);
    expect(out).toMatch(/data-plan-first="true"[\s\S]*?观望/);
    expect(out).toContain('回调买了也赚不到多少 · 仓位放小，基本不买');
  });

  it('五档按钮第一个叫「卖出档」', () => {
    expect(html()).toMatch(/data-tier-button="0"[\s\S]*?卖出档/);
  });
});

describe('市场位置：实时读数和收盘确认', () => {
  const friday = { ...gate, tier: 1, tierName: '回调', marketTier: 1, spy: { ...gate.spy!, close: 728.32, drawdownPct: -6.52 }, vix: { close: 23.81 } };
  const make = (live: { spy: number; vix: number; session: string } | null) => buildLadderModel({
    gate: friday, metrics, guard, beta, tqqqBeta: 3.8, live,
    limits: { room: 0, binding: 'ladder', pending: false, lines: [] },
  });
  const html = (m: ReturnType<typeof make>) => renderToStaticMarkup(<TqqqLadderPanel model={m} displayCurrency="USD" rates={rates} />).replace(/<!-- -->/g, '');

  it('休市：SPY 写「休市 $731.30」，右边写收盘 $728.32；档位一样就不出实时徽章', () => {
    const out = html(make({ spy: 731.3, vix: 23.81, session: 'closed' }));
    expect(out).toMatch(/data-session-chip="true">休市</);
    expect(out).toContain('$731.30');
    expect(out).toMatch(/data-spy-close="true"[^>]*>收盘 \$728\.32 · −6\.5%</);
    expect(out).not.toContain('data-live-pill');
    expect(out).not.toContain('data-vix-close');
  });

  it('盘中到了第 2 档：闪一个「盘中 第 2 档」，收盘那个写「第 1 档 · 回调 · 收盘」，第 2 档按钮写「盘中」', () => {
    const out = html(make({ spy: 779.09 * 0.895, vix: 31, session: 'regular' }));
    expect(out).toMatch(/data-live-pill="2"[^>]*>盘中 第 2 档</);
    expect(out).toMatch(/data-stage-pill="true"[^>]*>第 1 档 · 回调 · 收盘</);
    expect(out).toMatch(/data-tier-button="2"[\s\S]*?第 2 档 · 盘中/);
    expect(out).toMatch(/data-vix-close="true">收盘 23\.81</);
    expect(out).toContain('盘中已到第 2 档，等收盘确认，现在不要买');
  });

  it('没有实时价：标「收盘」', () => {
    expect(html(make(null))).toMatch(/data-session-chip="true">收盘</);
  });
});
