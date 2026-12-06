import { describe, expect, it } from 'vitest';
import { eventRunUp, pastReactions, projectEarnings, runUp, upcomingCatalysts, usElectionDays, type EarningsCompany } from './catalysts';
import type { FedWatchData, FredSeries } from './fedWatch';

// 全部是假数据

const day = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
/** 从 2025-01-01 起每天一个收盘，价格由 f(i) 给 */
const series = (n: number, f: (i: number) => number): FredSeries => Array.from({ length: n }, (_, i) => [day(i), f(i)]);

const DATES = ['2025-12-11', '2026-03-04', '2026-06-03', '2026-09-02'];

describe('估下次财报日', () => {
  it('去年同季 + 364 天（同一个星期几），往后排一年', () => {
    expect(projectEarnings(DATES, '2026-12-06')).toEqual([
      { date: '2026-12-10', overdue: false },
      { date: '2027-03-03', overdue: false },
      { date: '2027-06-02', overdue: false },
      { date: '2027-09-01', overdue: false },
      { date: '2027-12-09', overdue: false },
    ]);
  });
  it('早该出还没出：10 天内标「就这几天」，再久就不显示', () => {
    expect(projectEarnings(DATES, '2026-12-15')[0]).toEqual({ date: '2026-12-10', overdue: true });
    expect(projectEarnings(DATES, '2026-12-25')[0].date).toBe('2027-03-03');
  });
  it('刚出过的那一季不会再估一次', () => {
    expect(projectEarnings([...DATES, '2026-12-09'], '2026-12-10').map((row) => row.date)[0]).toBe('2027-03-03');
  });
  it('没有历史就没有', () => {
    expect(projectEarnings([], '2026-12-06')).toEqual([]);
  });
});

describe('美国大选日', () => {
  it('偶数年 11 月第一个星期一后的星期二', () => {
    expect(usElectionDays(2026, 2028)).toEqual([
      { date: '2026-11-03', title: '美国中期选举' },
      { date: '2028-11-07', title: '美国总统大选' },
    ]);
  });
});

describe('事件前的状态', () => {
  it('前一个月涨 ≥10% 且贴着高点 = 涨上来了', () => {
    const closes = series(300, (i) => (i < 270 ? 100 : 100 + (i - 269) * 0.5));
    const run = runUp(closes, day(299), 'stock');
    expect(run?.state).toBe('hot');
    expect(run?.fromHigh).toBe(0);
  });
  it('离高点 ≥20% = 已经跌过', () => {
    const closes = series(300, (i) => (i < 200 ? 100 : 75));
    expect(runUp(closes, day(299), 'stock')?.state).toBe('beaten');
  });
  it('纳指门槛更低：涨 6% 贴高点就算涨上来了，跌 12% 算跌过', () => {
    expect(runUp(series(300, (i) => (i < 285 ? 100 : 106)), day(299), 'index')?.state).toBe('hot');
    expect(runUp(series(300, (i) => (i < 285 ? 100 : 106)), day(299), 'stock')?.state).toBe('normal');
    expect(runUp(series(300, (i) => (i < 200 ? 100 : 88)), day(299), 'index')?.state).toBe('beaten');
  });
  it('按 asOf 那天算，不偷看后面', () => {
    const closes = series(300, (i) => (i < 290 ? 100 : 50));
    expect(runUp(closes, day(280), 'stock')?.state).toBe('normal');
    expect(runUp(closes, day(10), 'stock')).toBeNull();
  });
});

describe('契机列表', () => {
  const company: EarningsCompany = { name: '假公司', dates: DATES, closes: series(700, (i) => 100 + i * 0.01) };
  const data = {
    fetchedAt: '2026-12-06T00:00:00Z',
    series: { NASDAQ100: series(700, () => 100) },
    mpt: null,
    fomc: [
      { start: '2026-10-27', end: '2026-10-28', sep: false },
      { start: '2026-12-08', end: '2026-12-09', sep: true },
      { start: '2027-01-26', end: '2027-01-27', sep: false },
    ],
    earnings: { FAKE: company },
    errors: [],
  } as FedWatchData;

  it('议息 + 财报 + 大选按日期排，开过的会不算', () => {
    const events = upcomingCatalysts(data, '2026-12-06', 800);
    expect(events.slice(0, 4).map((event) => `${event.date} ${event.title}`)).toEqual([
      '2026-12-09 议息会议（带点阵图）',
      '2026-12-10 假公司财报',
      '2027-01-27 议息会议',
      '2027-03-03 假公司财报',
    ]);
    expect(events[0].releaseText).toBe('北京时间 12 月 10 日 周四 03:00');
    expect(events.find((event) => event.kind === 'election')?.date).toBe('2028-11-07');
  });
  it('财报看那只股票，议息看纳指', () => {
    const [fomc, earnings] = upcomingCatalysts(data, '2026-12-06');
    expect(eventRunUp(data, fomc, '2026-12-04')?.date).toBe('2026-12-01'); // 假数据最后一天
    expect(eventRunUp(data, earnings, '2026-12-04')?.run1m).toBeGreaterThan(0);
  });
  it('过去几次财报次日涨跌', () => {
    const closes = series(700, (i) => (day(i) === '2026-06-04' ? 90 : 100));
    const rows = pastReactions({ ...company, closes });
    expect(rows.map((row) => row.date)).toEqual(DATES);
    expect(rows[2].nextDay).toBeCloseTo(-10);
    expect(rows[3].nextDay).toBeCloseTo(0);
  });
});
