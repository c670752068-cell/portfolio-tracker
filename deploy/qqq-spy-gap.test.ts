import { describe, expect, it } from 'vitest';
import { QQQ_SPY_LEVELS, adjustedClosesFromYahoo, buildQqqSpyGap, qqqSpyStatus } from './qqq-spy-gap.mjs';

// 虚构日线：从 2025-09-01 起每天一根（规则只看先后顺序和年份分界）
const dateOf = (index: number) => new Date(Date.UTC(2025, 8, 1) + index * 86_400_000).toISOString().slice(0, 10);
const YEAR_START = (Date.UTC(2026, 0, 1) - Date.UTC(2025, 8, 1)) / 86_400_000; // 2026-01-01 的下标
/** 2025 年一直 100；2026 年按 path(i) 走（i = 2026 年第几天，从 1 起） */
function build(days2026: number, qqqPath: (i: number) => number, spyPath: (i: number) => number) {
  const qqq = [];
  const spy = [];
  for (let index = 0; index < YEAR_START + days2026; index += 1) {
    const i = index - YEAR_START + 1;
    qqq.push({ date: dateOf(index), close: i < 1 ? 100 : qqqPath(i) });
    spy.push({ date: dateOf(index), close: i < 1 ? 100 : spyPath(i) });
  }
  return { qqq, spy };
}
const lerp = (from: number, to: number, i: number, n: number) => from + ((to - from) * Math.min(i, n)) / n;

describe('年涨幅差的档位（以 SPY 为基准）', () => {
  it('多 10 点以上严重超涨、5 点以上超涨、3～5 点偏强；少 5 点以上超跌、10 点以上严重超跌', () => {
    expect(QQQ_SPY_LEVELS).toEqual({ ok: 3, warn: 5, urgent: 10 });
    expect([12, 10, 5, 4, 0, -4, -5, -9.9, -10].map((x) => qqqSpyStatus(x).label))
      .toEqual(['严重超涨', '严重超涨', '超涨', '偏强', '同步', '偏弱', '超跌', '超跌', '严重超跌']);
    expect(qqqSpyStatus(10.5).action).toBe('赶紧减 QQQ / TQQQ / 科技股');
    expect(qqqSpyStatus(6).action).toContain('要么 SPY 补涨，要么 QQQ 补跌');
  });
});

describe('buildQqqSpyGap', () => {
  it('今年 QQQ +25%、SPY +10%：年涨幅差 +15 点 → 严重超涨；这一轮还在进行', () => {
    const { qqq, spy } = build(100, (i) => lerp(100, 125, i, 100), (i) => lerp(100, 110, i, 100));
    const gap = buildQqqSpyGap({ qqq, spy });
    expect(gap.baseDate).toBe('2025-12-31');
    expect(gap.ytd).toMatchObject({ qqqPct: 25, spyPct: 10, spread: 15, label: '严重超涨', tone: 2 });
    expect(gap.series).toHaveLength(100);
    expect(gap.series.at(-1)).toEqual({ date: gap.asOf, qqq: 25, spy: 10, spread: 15 });
    expect(gap.episode).toMatchObject({ spread: 15, ongoing: true });
    expect(gap.decline).toBeNull();
  });

  it('先超涨 15 点、回落时 QQQ 多跌回去：年涨幅差回到 0 附近 → 同步，不算超跌；记住上一轮，回落段写 QQQ 多跌多少', () => {
    const { qqq, spy } = build(
      160,
      (i) => (i <= 100 ? lerp(100, 125, i, 100) : lerp(125, 105.5, i - 100, 60)),
      (i) => (i <= 100 ? lerp(100, 110, i, 100) : lerp(110, 105, i - 100, 60)),
    );
    const gap = buildQqqSpyGap({ qqq, spy });
    expect(gap.ytd.spread).toBeCloseTo(0.5, 6);
    expect(gap.ytd.label).toBe('同步');
    expect(gap.episode).toMatchObject({ peakDate: dateOf(YEAR_START + 99), qqqPct: 25, spyPct: 10, spread: 15, ongoing: false, ytdSpreadAtPeak: 15 });
    expect(gap.decline).toMatchObject({ highDate: dateOf(YEAR_START + 99), spyPct: -4.55, qqqPct: -15.6, extra: -11.05 });
  });

  it('今年 QQQ −8%、SPY +2%：少 10 点 → 严重超跌', () => {
    const { qqq, spy } = build(80, (i) => lerp(100, 92, i, 80), (i) => lerp(100, 102, i, 80));
    expect(buildQqqSpyGap({ qqq, spy }).ytd).toMatchObject({ spread: -10, label: '严重超跌', tone: -2 });
  });

  it('上一轮从半年内 SPY 最低那天起算', () => {
    // 2026 年前 40 天 SPY 跌到 90、QQQ 跌到 85，之后 SPY 回到 99、QQQ 涨到 102
    const { qqq, spy } = build(
      100,
      (i) => (i <= 40 ? lerp(100, 85, i, 40) : lerp(85, 102, i - 40, 60)),
      (i) => (i <= 40 ? lerp(100, 90, i, 40) : lerp(90, 99, i - 40, 60)),
    );
    const gap = buildQqqSpyGap({ qqq, spy });
    expect(gap.episode.startDate).toBe(dateOf(YEAR_START + 39));
    expect(gap.episode.qqqPct).toBeCloseTo(20, 6);
    expect(gap.episode.spyPct).toBeCloseTo(10, 6);
  });

  it('没有去年最后一天 / 日线不够：available = false', () => {
    expect(buildQqqSpyGap({ qqq: [], spy: [] }).available).toBe(false);
    const rows = [{ date: '2026-01-02', close: 1 }, { date: '2026-01-05', close: 2 }];
    expect(buildQqqSpyGap({ qqq: rows, spy: rows })).toMatchObject({ available: false, reason: '没有去年最后一天的收盘' });
  });
});

describe('Yahoo 日线 → 复权收盘', () => {
  const ts = (date: string) => Date.parse(`${date}T14:30:00Z`) / 1000;
  const payload = {
    chart: { result: [{
      timestamp: [ts('2026-11-19'), ts('2026-11-20'), ts('2026-11-23')],
      indicators: { quote: [{ close: [10, 11, 12] }], adjclose: [{ adjclose: [9.9, 10.9, 12] }] },
    }] },
  };

  it('用复权收盘；lastClosed 之后的（盘中）不要', () => {
    expect(adjustedClosesFromYahoo(payload, { lastClosed: '2026-11-20' })).toEqual([
      { date: '2026-11-19', close: 9.9 }, { date: '2026-11-20', close: 10.9 },
    ]);
  });

  it('不知道最后完整收盘：去掉今天那一根', () => {
    expect(adjustedClosesFromYahoo(payload, { today: '2026-11-23' }).map((row) => row.date)).toEqual(['2026-11-19', '2026-11-20']);
    expect(adjustedClosesFromYahoo(null)).toEqual([]);
  });
});
