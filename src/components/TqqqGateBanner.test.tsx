import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CLOSED, OPEN } from '../tqqqGate.fixtures';
import type { ExchangeRates, PortfolioMetrics } from '../types';
import { TqqqGateBanner } from './TqqqGateBanner';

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

  it('Beta 显示「1.43 / 1.43」，正好在上限不标红', () => {
    const out = html(OPEN, { limits: blockedLimits, beta });
    expect(out).toContain('data-portfolio-beta="1.43"');
    expect(out).toMatch(/text-ink-primary">1\.43 \/ 1\.43</);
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
