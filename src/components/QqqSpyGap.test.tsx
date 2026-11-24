import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseQqqSpyGap, type QqqSpyGap } from '../qqqSpyGap';
import { QqqSpyGapCard, QqqSpyGapChart } from './QqqSpyGap';

// 仿 2026-11-23 收盘（复权）：QQQ +6.34%、SPY +6.75%；上一轮 3/30 → 6/22 超涨 14.2 点；10/6 高点以来 QQQ 多跌 7 点
const NOW: QqqSpyGap = {
  asOf: '2026-11-23', baseDate: '2025-12-31', levels: { ok: 3, warn: 5, urgent: 10 },
  ytd: { qqqPct: 6.34, spyPct: 6.75, spread: -0.41, level: 'even', tone: 0, label: '同步', action: 'QQQ 和 SPY 涨幅差不多' },
  episode: { startDate: '2026-03-30', peakDate: '2026-06-22', qqqPct: 32.33, spyPct: 18.09, spread: 14.24, ongoing: false, ytdSpreadAtPeak: 10.67 },
  decline: { highDate: '2026-10-06', qqqPct: -14.3, spyPct: -7.29, extra: -7.01 },
  series: [
    { date: '2026-06-22', qqq: 21.2, spy: 10.53, spread: 10.67 },
    { date: '2026-11-20', qqq: -0.62, spy: 1.95, spread: -2.56 },
    { date: '2026-11-23', qqq: 6.34, spy: 6.75, spread: -0.41 },
  ],
};
const HOT: QqqSpyGap = {
  ...NOW,
  ytd: { qqqPct: 21.2, spyPct: 10.53, spread: 10.67, level: 'hot2', tone: 2, label: '严重超涨', action: '赶紧减 QQQ / TQQQ / 科技股' },
  episode: { ...NOW.episode!, ongoing: true },
  decline: null,
};
const html = (node: React.ReactElement) => renderToStaticMarkup(node).replace(/<!-- -->/g, '');

describe('总览：QQQ vs SPY 年涨幅卡片', () => {
  it('同步：大字写差几个点、两边今年涨幅；记住上一轮超涨多少、回落时 QQQ 多跌多少', () => {
    const out = html(<QqqSpyGapCard gap={NOW} />);
    expect(out).toContain('data-qqq-spy-card="even"');
    expect(out).toMatch(/data-gap-spread="true">−0\.4 点</);
    expect(out).toMatch(/data-gap-qqq="true">\+6\.34%</);
    expect(out).toMatch(/data-gap-spy="true">\+6\.75%</);
    expect(out).toMatch(/data-gap-label="true">同步</);
    expect(out).toContain('QQQ 和 SPY 涨幅差不多');
    expect(out).toContain('上一轮');
    expect(out).toContain('3/30 → 6/22：QQQ +32.3% vs SPY +18.1%，超涨 14.2 点');
    expect(out).toContain('现在 −0.4 点');
    expect(out).toContain('10/6 高点以来：QQQ −14.3% vs SPY −7.3%，QQQ 多跌 7.0 点');
  });

  it('严重超涨：卡片红框，结论红底闪烁「赶紧减 QQQ / TQQQ / 科技股」；还在这一轮写「本轮」', () => {
    const out = html(<QqqSpyGapCard gap={HOT} />);
    expect(out).toContain('border-red-600/80');
    expect(out).toMatch(/data-gap-verdict="hot2"[^>]*>🚨 赶紧减 QQQ \/ TQQQ \/ 科技股</);
    expect(out).toContain('alert-pulse');
    expect(out).toContain('本轮');
    expect(out).not.toContain('data-gap-decline');
  });

  it('还没读到：写读取中', () => {
    expect(html(<QqqSpyGapCard gap={null} />)).toContain('读取中');
    expect(html(<QqqSpyGapCard gap={null} failed />)).toContain('暂时取不到');
  });
});

describe('日志：年涨幅差走势', () => {
  it('写现在差多少，底下记上一轮和回落段，注明以 SPY 为基准、复权', () => {
    const out = html(<QqqSpyGapChart gap={NOW} />);
    expect(out).toContain('QQQ − SPY 年涨幅差');
    expect(out).toContain('−0.4 点 · 同步');
    expect(out).toContain('上一轮 3/30 → 6/22');
    expect(out).toContain('以 SPY 为基准 · 复权收盘（含分红）· 年初 = 2025-12-31 收盘');
  });
});

describe('接口解析', () => {
  it('available = false 或格式不对 → null', () => {
    expect(parseQqqSpyGap({ gap: NOW })).toBe(NOW);
    expect(parseQqqSpyGap({ gap: { available: false, reason: 'x' } })).toBeNull();
    expect(parseQqqSpyGap(null)).toBeNull();
  });
});
