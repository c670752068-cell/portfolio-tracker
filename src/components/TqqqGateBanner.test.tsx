import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CLOSED, OPEN } from '../tqqqGate.fixtures';
import type { ExchangeRates, PortfolioMetrics } from '../types';
import { TierDetail, TqqqGateBanner } from './TqqqGateBanner';

const metrics = {
  totalValue: 150_000,
  holdingsMetrics: [
    { holding: { symbol: 'TQQQ', name: 'TQQQ' }, marketValue: 10_000 },
    { holding: { symbol: 'QQQM', name: 'QQQM' }, marketValue: 20_000 },
  ],
} as unknown as PortfolioMetrics;
const rates = { USD: 1 } as unknown as ExchangeRates;
type Props = Parameters<typeof TqqqGateBanner>[0];
const html = (gate: Props['gate'], extra: Partial<Props> = {}) =>
  renderToStaticMarkup(<TqqqGateBanner gate={gate} metrics={metrics} displayCurrency="USD" rates={rates} {...extra} />);

/** 卡片上直接看得到的部分（去掉 ⓘ 里藏起来的规则说明） */
const visible = (out: string) => out.replace(/<div role="tooltip"[\s\S]*?<\/div><\/div><\/span>/, '');

const blockedLimits = {
  room: 0, binding: 'total' as const, pending: false,
  lines: [
    { kind: 'ladder' as const, label: '分档', room: 9_335, text: '这一档 TQQQ 最多 15%，现在 9.2%' },
    { kind: 'total' as const, label: '总仓位', room: 0, text: '仓位 61.9%，上限 50%，超了 11.9 个点' },
    { kind: 'beta' as const, label: 'Beta', room: 0, text: '组合 Beta 1.43，上限 1.43，已到上限' },
  ],
};
const beta = { beta: 1.4305, cap: 1.43, capSetOn: '2026-11-21', over: 0.0005, contributions: [], missing: [], asOf: '2026-11-20' };

describe('TQQQ 分档卡片：简洁版', () => {
  it('第 1 档：结论一句话「不开 TQQQ · QQQM 可以加」，五档条标出当前档', () => {
    const out = html(CLOSED);
    expect(out).toContain('data-tqqq-gate="closed"');
    expect(out).toContain('第 1 档 · 回调');
    expect(out).toMatch(/data-tqqq-verdict="true">不开 TQQQ · QQQM 可以加</);
    expect(out).toMatch(/data-tier="1" aria-current="true"/);
    expect(out.match(/>不开</g)).toHaveLength(2);
    for (const cap of ['≤15%', '≤20%', '≤30%']) expect(out).toContain(cap);
  });

  it('第 2 档、三个上限都没卡：写「TQQQ 还能买 $X」', () => {
    // 上限 15% × 150,000 = 22,500，已有 TQQQ 10,000 → 还能买 12,500
    expect(html(OPEN)).toMatch(/data-tqqq-verdict="true">TQQQ 还能买 \$12,500\.00</);
  });

  it('分档开着但总仓位超了：结论「现在不能买 TQQQ · 总仓位卡住」，三个上限是三个小标签', () => {
    const out = html(OPEN, { limits: blockedLimits, beta });
    expect(out).toContain('现在不能买 TQQQ · 总仓位卡住');
    expect(out).toContain('data-binding="total"');
    expect(out.match(/data-limit=/g)).toHaveLength(3);
    expect(out).toContain('✓ 分档 $9,335.00');
    expect(out).toContain('✗ 总仓位');
  });

  it('Beta 显示「1.43 / 1.43」，正好在上限：红色「到上限」', () => {
    const out = html(OPEN, { limits: blockedLimits, beta });
    expect(out).toContain('data-portfolio-beta="1.43"');
    expect(out).toMatch(/data-chip="beta" data-level="3"/);
    expect(out).toContain('到上限');
  });

  it('读数按严重程度上色：SPY -11.5% 和 VIX 35.89 都是「恐慌」（橙），200 日线向上是「正常」', () => {
    const out = html(OPEN, { limits: blockedLimits, beta });
    expect(out).toMatch(/data-chip="spy" data-level="2"/);
    expect(out).toMatch(/data-chip="vix" data-level="2"/);
    expect(out).toMatch(/data-chip="trend" data-level="0"/);
    expect(out).toContain('bg-orange-500/15');
    expect(out).toContain('向上·正常');
  });

  it('五档都是按钮，可以点开看详情；颜色从灰到深红', () => {
    const out = html(OPEN);
    expect(out.match(/data-tier-button=/g)).toHaveLength(5);
    expect(out).toContain('bg-red-800/25');
  });

  it('牛 / 熊：只显示 TQQQ、QQQM 会再亏多少，加一句话', () => {
    const bull = html(OPEN, { regime: 'bull' });
    expect(bull).toContain('data-scenario-loss="TQQQ"');
    expect(bull).toContain('$1,790.00'); // 10,000 × 17.9%
    expect(bull).toContain('$960.00'); // 20,000 × 4.8%
    expect(bull).toContain('牛长熊短，但分不清时，多买 QQQM、不买 TQQQ。');
    const bear = html(OPEN, { regime: 'bear' });
    expect(bear).toContain('data-regime="bear"');
    expect(bear).toContain('$7,120.00'); // 10,000 × 71.2%
    expect(bear).toContain('熊市：TQQQ 不开，只加 QQQM。');
  });

  it('规则说明都藏在 ⓘ 里（鼠标移上去 / 手机点一下才出来），卡片上看不到', () => {
    const out = html(OPEN, { limits: blockedLimits, beta });
    expect(out).toContain('data-rules-trigger');
    expect(out).toContain('role="tooltip"');
    expect(out).toMatch(/group-hover:visible/);
    expect(out).toMatch(/group-focus-within:visible/);
    expect(out).toContain('一档只买一批');
    expect(visible(out)).not.toContain('一档只买一批');
    expect(visible(out)).not.toContain('进第 3 档还差');
    expect(out).toContain('进第 3 档还差');
  });

  it('收盘已到更高档但间隔没满：一句话写还要等几天', () => {
    const out = html({ ...OPEN, marketTier: 3, nextBatchInSessions: 3 });
    expect(out).toContain('收盘已到第 3 档，再过 3 个交易日才放开');
  });

  it('盘中到了更高档：提示等收盘', () => {
    const out = html({ ...CLOSED, preview: { vix: 37.2, spy: 600, drawdownPct: -12.3, tier: 2, wouldOpen: true } });
    expect(out).toContain('盘中已到第 2 档，等收盘确认，现在不要买');
  });

  it('还没读到：按不开处理', () => {
    expect(html(null)).toContain('TQQQ 分档读取中');
    expect(html(null)).toMatch(/data-tqqq-verdict="true">不开 TQQQ</);
  });
});

describe('数据还在路上', () => {
  it('总仓位 / Beta 没算出来时，结论写「先别买 · 核对中」，不显示金额', () => {
    const out = renderToStaticMarkup(<TqqqGateBanner gate={OPEN} metrics={metrics} displayCurrency="USD" rates={rates}
      limits={{ room: 0, binding: null, pending: true, lines: [{ kind: 'ladder', label: '分档', room: 12_500, text: 'x' }, { kind: 'total', label: '总仓位', room: null, text: 'x' }, { kind: 'beta', label: 'Beta', room: null, text: 'x' }] }} />);
    expect(out).toMatch(/data-tqqq-verdict="true">TQQQ 先别买 · 总仓位和 Beta 核对中</);
    expect(out).not.toContain('TQQQ 还能买');
  });
});

describe('点开某一档', () => {
  const tier3 = { tier: 3, name: '深度恐慌', spyDrawdownMinPct: 15, vixCloseMin: 36, tqqqCapPct: 20, qqqm: '可以加' };
  it('第 3 档：写还差多少（SPY 3.5 个点、VIX 0.11），到了能买 20%', () => {
    const out = renderToStaticMarkup(<TierDetail level={tier3} current={2} drawdownPct={-11.5} vix={35.89} trendOk gap={5} />);
    expect(out).toContain('还没到');
    expect(out).toContain('还差 3.5 个点');
    expect(out).toContain('还差 0.11');
    expect(out).toContain('TQQQ 最多到总资产 20%');
  });
  it('当前档写「现在就在这一档」；200 日线下坡时提醒会降一档', () => {
    const tier2 = { ...tier3, tier: 2, name: '恐慌', spyDrawdownMinPct: 10, vixCloseMin: 30, tqqqCapPct: 15 };
    const out = renderToStaticMarkup(<TierDetail level={tier2} current={2} drawdownPct={-11.5} vix={35.89} trendOk={false} gap={5} />);
    expect(out).toContain('现在就在这一档');
    expect(out).toContain('会降一档');
  });
});

describe('档位条显示你现在的仓位、期权规则', () => {
  const withOptions = {
    totalValue: 150_000,
    holdingsMetrics: [
      { holding: { symbol: 'TQQQ', name: 'TQQQ' }, marketValue: 15_000 },
      { holding: { symbol: 'QQQM', name: 'QQQM' }, marketValue: 30_000 },
      { holding: { symbol: 'TQQQ 280121C100', name: 'opt', assetType: 'option', option: { underlying: 'TQQQ' } }, marketValue: 1_500 },
    ],
  } as unknown as PortfolioMetrics;

  it('一行写 TQQQ / TQQQ 期权 / QQQM 占总资产多少；期权预算超了写「预算已超，不能买」；2/3/4 档各有一条进度条', () => {
    const out = renderToStaticMarkup(<TqqqGateBanner gate={OPEN} metrics={withOptions} displayCurrency="USD" rates={rates} optionBudgetOver />);
    expect(out).toContain('TQQQ 10.0%');
    expect(out).toContain('TQQQ 期权 1.0%');
    expect(out).toContain('QQQM 20.0%');
    expect(out).toContain('预算已超，不能买');
    expect(out.match(/data-tier-held=/g)).toHaveLength(3);
    const ok = renderToStaticMarkup(<TqqqGateBanner gate={OPEN} metrics={withOptions} displayCurrency="USD" rates={rates} />);
    expect(ok).toContain('可以（只买 QQQ 深实值）');
    const tier1 = renderToStaticMarkup(<TqqqGateBanner gate={CLOSED} metrics={withOptions} displayCurrency="USD" rates={rates} />);
    expect(tier1).toContain('现在不买');
  });

  it('点开第 3 档：写你现在 TQQQ 多少、到这一档还能再加多少、期权可以用全部预算（只买 QQQ 深实值）', () => {
    const tier3 = { tier: 3, name: '深度恐慌', spyDrawdownMinPct: 15, vixCloseMin: 36, tqqqCapPct: 20, qqqm: '可以加', optionsShare: 1 };
    const out = renderToStaticMarkup(<TierDetail level={tier3} current={2} drawdownPct={-11.5} vix={35.89} trendOk gap={5} heldPct={9.2} nav={160_000} />);
    expect(out).toContain('你现在 TQQQ 9.2%');
    expect(out).toContain('最多再加 <strong>10.8%</strong>');
    expect(out).toContain('$17,280');
    expect(out).toContain('期权：可以用全部期权预算，只买 QQQ 深实值');
  });

  it('第 2 档：期权最多用一半预算、分两批', () => {
    const tier2 = { tier: 2, name: '恐慌', spyDrawdownMinPct: 10, vixCloseMin: 30, tqqqCapPct: 15, qqqm: '可以加', optionsShare: 0.5 };
    const out = renderToStaticMarkup(<TierDetail level={tier2} current={2} drawdownPct={-11.5} vix={35.89} trendOk gap={5} heldPct={16} nav={160_000} />);
    expect(out).toContain('期权：最多用期权预算的一半，只买 QQQ 深实值');
    expect(out).toContain('第二批等 VIX 回落到 30 以下');
    expect(out).toContain('已经超过这一档的 15%');
  });
});
