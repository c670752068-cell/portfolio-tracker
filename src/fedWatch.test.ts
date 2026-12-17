import { describe, expect, it } from 'vitest';
import {
  alarmStatusText,
  beijingTime, buildFedView, expectationView, fedLadderNote, fomcReleaseAt, inflationBreakdown, marketPricing, meetingReaction, meetingsAround,
  buyHistory, buyOutcome, buyText, hawkTurns, oilBaseEffect, withLiveIndex, rateHistory, recessionCheck, valueAt,
  fedPivot, smartMoneyBlock, smartMoneyLead, smartMoneyView,
  type BuyPoint, type FedWatchData, type FredSeries,
} from './fedWatch';

// 全部是假数据

/** 从 2026-01-01 起连续 n 天（不管周末，测试够用） */
function days(n: number, start = '2026-01-01'): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i += 1) out.push(new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
  return out;
}

/** 政策利率 3.50–3.75（中值 3.625），2 年期按给的值走 */
function series(y2: number[], extra: FedWatchData['series'] = {}): FedWatchData['series'] {
  const dates = days(y2.length);
  return {
    DGS2: dates.map((date, i) => [date, y2[i]]),
    DFEDTARU: [['2025-12-01', 3.75]],
    DFEDTARL: [['2025-12-01', 3.5]],
    ...extra,
  };
}

const flat = (n: number, v: number) => Array.from({ length: n }, () => v);

/** 月度序列：从 2025-01 起，每月按 monthly 复合增长 */
function monthly(n: number, start: number, growth: (i: number) => number): FredSeries {
  const rows: FredSeries = [];
  let value = start;
  for (let i = 0; i < n; i += 1) {
    const y = 2025 + Math.floor(i / 12);
    rows.push([`${y}-${String((i % 12) + 1).padStart(2, '0')}-01`, value]);
    value *= 1 + growth(i);
  }
  return rows;
}

describe('利率逆风灯', () => {
  it('押加息 ≥ 50bp 且一个月升 ≥ 30bp → 强逆风；之后至少亮 21 天，再退回逆风', () => {
    // 前 30 天 4.0%（+37.5bp，中性），然后一天跳到 4.40%（+77.5bp，一个月 +40bp），之后横着
    const history = rateHistory(series([...flat(30, 4.0), ...flat(60, 4.4)]));
    expect(history[29].light).toBe('neutral');
    expect(history[30].light).toBe('strong');
    expect(history[30].spreadBp).toBeCloseTo(77.5);
    expect(history[30].changeBp).toBeCloseTo(40);
    // 第 31~50 天一个月变化还 ≥ 30（窗口里还有 4.0），第 51 天起变化归零，再保持 20 天
    expect(history[70].light).toBe('strong');
    expect(history[71].light).toBe('headwind');
  });

  it('只押加息不加速 → 逆风；只加速但在押降息 → 不算强逆风', () => {
    expect(rateHistory(series(flat(40, 4.3))).at(-1)?.light).toBe('headwind');
    // 3.0 → 3.35：一个月 +35bp，但比政策利率低 27.5bp（押降息）
    const rising = rateHistory(series([...flat(30, 3.0), ...flat(5, 3.35)]));
    expect(rising.at(-1)?.light).toBe('tailwind');
  });

  it('valueAt 取当天或之前最近的值', () => {
    const rows: FredSeries = [['2026-01-01', 1], ['2026-01-05', 2]];
    expect(valueAt(rows, '2026-01-04')).toBe(1);
    expect(valueAt(rows, '2026-01-05')).toBe(2);
    expect(valueAt(rows, '2025-12-31')).toBeNull();
  });
});

describe('降息类型', () => {
  it('萨姆规则 ≥ 0.5 → 衰退信号；押降息 + 衰退 → 衰退型降息', () => {
    const data: FedWatchData = {
      fetchedAt: '', errors: [], mpt: null,
      series: series(flat(30, 3.0), { SAHMREALTIME: [['2026-11-01', 0.6]], UNRATE: [['2026-11-01', 4.9]] }),
    };
    expect(recessionCheck(data.series).level).toBe('recession');
    expect(buildFedView(data)?.cutKind).toBe('recession');
  });

  it('押降息、就业信用都稳 → 预防型；押加息 → 没在押降息', () => {
    const calm = { SAHMREALTIME: [['2026-11-01', 0.0]] as FredSeries, BAMLH0A0HYM2: [['2026-11-01', 3.2]] as FredSeries };
    expect(buildFedView({ fetchedAt: '', errors: [], mpt: null, series: series(flat(30, 3.0), calm) })?.cutKind).toBe('preventive');
    expect(buildFedView({ fetchedAt: '', errors: [], mpt: null, series: series(flat(30, 4.5), calm) })?.cutKind).toBe('none');
  });

  it('失业金申请 4 周均值比一年最低高 20% → 留意', () => {
    const claims: FredSeries = days(60).filter((_, i) => i % 7 === 0).map((date, i, all) => [date, i >= all.length - 4 ? 240_000 : 200_000]);
    const check = recessionCheck({ ICSA: claims });
    expect(check.claimsRisePct).toBeCloseTo(20);
    expect(check.level).toBe('watch');
  });
});

describe('通胀拆解和油价基数', () => {
  it('能源同比超过 10% 标「在推」', () => {
    const rows = inflationBreakdown({
      CPIENGSL: monthly(24, 100, (i) => (i >= 12 ? 0.015 : 0)),
      CPILFESL: monthly(24, 100, () => 0.002),
    });
    const energy = rows.find((row) => row.key === 'energy');
    expect(energy?.yoy).toBeGreaterThan(10);
    expect(energy?.pushing).toBe(true);
    expect(rows.find((row) => row.key === 'core')?.pushing).toBe(false);
  });

  it('去年 3 月起油价贵：按现价，明年 3 月起同比转负', () => {
    const rows: FredSeries = [];
    for (const date of days(370, '2025-11-01')) {
      const price = date >= '2026-03-01' && date < '2026-11-01' ? 100 : 60;
      rows.push([date, price]);
    }
    rows.push(['2026-11-06', 83]);
    const oil = oilBaseEffect(rows);
    expect(oil?.price).toBe(83);
    expect(oil?.turnsNegative).toBe('2027-03');
  });
});

describe('市场押注', () => {
  it('算出比现在多押几次、一年后那个季度一个月改了多少', () => {
    const pricing = marketPricing({
      latest: { date: '2026-12-03', targetBp: [375, 400], horizons: [
        { start: '2026-12-16', mean: 430, p25: null, p75: null, cut: 0, hike: 98 },
        { start: '2027-03-17', mean: 460, p25: null, p75: null, cut: 2, hike: 95 },
        { start: '2027-06-16', mean: 477, p25: null, p75: null, cut: 8, hike: 89 },
        { start: '2027-09-15', mean: 481, p25: null, p75: null, cut: 13, hike: 83 },
      ] },
      weekAgo: null,
      monthAgo: { date: '2026-11-03', targetBp: [375, 400], horizons: [{ start: '2027-09-15', mean: 450, p25: null, p75: null, cut: null, hike: null }] },
    });
    expect(pricing?.targetMidBp).toBe(387.5);
    expect(pricing?.peak?.start).toBe('2027-09-15');
    expect(pricing?.peak?.moves).toBeCloseTo(3.74);
    expect(pricing?.oneYearChangeBp).toBeCloseTo(31);
  });
});

describe('提前看：押注怎么变 + 见顶风险', () => {
  /** 每天一行押注；纳指同一天的值 */
  function data(points: { e6: number; ndx: number }[], latestWindows?: { now: number; monthAgo: number }): FedWatchData {
    const dates = days(points.length, '2026-06-01');
    return {
      fetchedAt: '', errors: [],
      series: { NASDAQ100: dates.map((date, i) => [date, points[i].ndx]) },
      mpt: {
        latest: latestWindows ? { date: dates.at(-1) as string, targetBp: [375, 400], horizons: [{ start: '2026-12-16', mean: 387.5 + latestWindows.now, p25: null, p75: null, cut: null, hike: null }] } : null,
        weekAgo: null,
        monthAgo: latestWindows ? { date: dates[0], targetBp: [375, 400], horizons: [{ start: '2026-12-16', mean: 387.5 + latestWindows.monthAgo, p25: null, p75: null, cut: null, hike: null }] } : null,
        history: dates.map((date, i) => ({ date, midBp: 387.5, e3: points[i].e6 / 2, e6: points[i].e6, e12: points[i].e6 * 1.5 })),
      },
    };
  }

  it('高位（离一年高点 3% 内）+ 6 个月内押 ≥ 25bp → 见顶风险；不在高位就不算', () => {
    const top = expectationView(data([...Array.from({ length: 30 }, () => ({ e6: 40, ndx: 100 })), { e6: 40, ndx: 98 }]), undefined, '2026-01-01');
    expect(top?.topRisk).toBe(true);
    expect(top?.ndxFromHigh).toBeCloseTo(-2);
    const fallen = expectationView(data([...Array.from({ length: 30 }, () => ({ e6: 40, ndx: 100 })), { e6: 40, ndx: 90 }]), undefined, '2026-01-01');
    expect(fallen?.topRisk).toBe(false);
    const cuts = expectationView(data(Array.from({ length: 31 }, () => ({ e6: -30, ndx: 100 }))), undefined, '2026-01-01');
    expect(cuts?.topRisk).toBe(false);
  });

  it('6 个月押注一个月少 ≥ 20bp → 变鸽；多 ≥ 20bp → 变鹰', () => {
    const dovish = expectationView(data([...Array.from({ length: 21 }, () => ({ e6: 50, ndx: 100 })), { e6: 25, ndx: 100 }]));
    expect(dovish?.horizons[1].month).toBeCloseTo(-25);
    expect(dovish?.shift).toBe('dovish');
    const hawkish = expectationView(data([...Array.from({ length: 21 }, () => ({ e6: 25, ndx: 100 })), { e6: 50, ndx: 100 }]));
    expect(hawkish?.shift).toBe('hawkish');
  });

  it('最近的季度窗口：原来押 50bp、现在押 25bp', () => {
    const view = expectationView(data(Array.from({ length: 22 }, () => ({ e6: 30, ndx: 100 })), { now: 25, monthAgo: 50 }));
    expect(view?.next).toMatchObject({ start: '2026-12-16', now: 25, monthAgo: 50 });
  });
});

describe('现在买，是在跟美联储作对吗', () => {
  const START = '2025-01-01';
  /**
   * 造一段每天的数据：标普 / 纳指按 spx(i)，2 年期按 y2(i)，政策利率 3.75–4.00（中值 3.875），
   * 油价按 oil(i)，核心 CPI 每月按 coreMonthly 涨（默认 0.2%/月 ≈ 2.4% 同比，没加速）。
   */
  function makeData(n: number, { spx, y2, oil = () => 70, coreMonthly = () => 0.002 }: { spx: (i: number) => number; y2: (i: number) => number; oil?: (i: number) => number; coreMonthly?: (i: number) => number }): FedWatchData {
    const dates = days(n, START);
    return {
      fetchedAt: '', errors: [], mpt: null,
      series: {
        SP500: dates.map((date, i) => [date, spx(i)]),
        NASDAQ100: dates.map((date, i) => [date, spx(i) * 4]),
        DGS2: dates.map((date, i) => [date, y2(i)]),
        DFEDTARU: [['2024-01-01', 4]],
        DFEDTARL: [['2024-01-01', 3.75]],
        DCOILWTICO: dates.map((date, i) => [date, oil(i)]),
        CPILFESL: monthly(48, 300, coreMonthly).map(([date, value]) => [date.replace(/^2025/, '2023').replace(/^2026/, '2024').replace(/^2027/, '2025').replace(/^2028/, '2026'), value] as [string, number]),
      },
    };
  }
  const last = (data: FedWatchData) => buyHistory(data, '2025-12-01').at(-1) as BuyPoint;

  it('还没跌到 10%，市场押加息 ≥ 25bp → 在作对，拿了利润先走', () => {
    const point = last(makeData(400, { spx: () => 100, y2: () => 4.4 }));
    expect(point.answer).toBe('fight');
    expect(point.spreadBp).toBeCloseTo(52.5);
    expect(buyText(point).action).toContain('拿了利润先走');
  });

  it('跌了 ≥ 10% + 油价没涨 + 核心通胀没加速 → 可以买；还押着加息就提醒小额', () => {
    const calm = last(makeData(400, { spx: (i) => (i < 300 ? 100 : 85), y2: () => 3.8 }));
    expect(calm.answer).toBe('buy');
    expect(calm.checks).toMatchObject({ fallen: true, noHikes: true, oilOk: true, inflOk: true });
    const hikes = last(makeData(400, { spx: (i) => (i < 300 ? 100 : 85), y2: () => 4.4 }));
    expect(hikes.answer).toBe('buy');
    expect(buyText(hikes).action).toContain('小额');
  });

  it('跌了 ≥ 10% 但油价在涨或核心通胀在加速 → 先别急', () => {
    const oil = last(makeData(400, { spx: (i) => (i < 300 ? 100 : 85), y2: () => 3.8, oil: (i) => 60 + i * 0.1 }));
    expect(oil.answer).toBe('wait');
    expect(buyText(oil).why).toContain('油价');
    // 最后几个已公布的月份（2025-09 起）核心 CPI 每月涨 0.6%（年化 7%+）
    const core = last(makeData(400, { spx: (i) => (i < 300 ? 100 : 85), y2: () => 3.8, coreMonthly: (i) => (i >= 32 ? 0.006 : 0.002) }));
    expect(core.checks.inflOk).toBe(false);
    expect(core.answer).toBe('wait');
  });

  it('押加息从 25bp 以上回落到 15–25bp：还算作对；跌破 15bp 才解除', () => {
    const data = makeData(400, { spx: () => 100, y2: (i) => (i < 380 ? 4.2 : i < 390 ? 4.07 : 3.95) });
    const points = buyHistory(data, '2025-12-01');
    const at = (i: number) => points.find((point) => point.date === days(400, START)[i]) as BuyPoint;
    expect(at(379).answer).toBe('fight');
    expect(at(385).spreadBp).toBeCloseTo(19.5);
    expect(at(385).answer).toBe('fight');
    expect(at(395).answer).toBe('hold');
  });

  it('放鹰：2 年期一周涨 ≥ 15bp 算一次，隔 15 天以上才算下一次；同一轮里往上数', () => {
    const y2: FredSeries = days(60, START).map((date, i) => [date, i < 10 ? 4 : i < 30 ? 4.2 : 4.4]);
    const rows = hawkTurns(y2);
    expect(rows.at(-1)?.count).toBe(2);
    expect(rows.at(-1)?.last).toMatchObject({ date: days(60, START)[30], nth: 2 });
    // 第 10 天起连涨几天，只算一次
    expect(rows[14].count).toBe(1);
  });

  it('接到分档上：作对 → 清杠杆；可以买 → 按阶梯（反弹中只小额）；先别急在恐慌档 → 小额；不动不说话', () => {
    expect(fedLadderNote({ answer: 'fight', small: false }, 0)?.text).toContain('拿了利润先走');
    expect(fedLadderNote({ answer: 'buy', small: false }, 2)?.level).toBe('buy');
    expect(fedLadderNote({ answer: 'buy', small: true }, 0)?.text).toContain('不加杠杆');
    expect(fedLadderNote({ answer: 'wait', small: false }, 3)?.text).toContain('小额');
    expect(fedLadderNote({ answer: 'hold', small: false }, 1)).toBeNull();
    expect(fedLadderNote(null, 1)).toBeNull();
  });

  it('3 个月内跌到过 10%、现在反弹：不算「在作对」；通胀还在推 → 小额买；还在 −10% 以下 → 先别急', () => {
    // 第 300 天跌到 85（−15%），第 340 天起反弹到 95（−5%）；市场押加息、核心通胀加速
    const spx = (i: number) => (i < 300 ? 100 : i < 340 ? 85 : 95);
    const accel = (i: number) => (i >= 32 ? 0.006 : 0.002);
    const bounced = last(makeData(400, { spx, y2: () => 4.4, coreMonthly: accel }));
    expect(bounced.troughPct).toBeCloseTo(-15);
    expect(bounced.answer).toBe('buy');
    expect(bounced.small).toBe(true);
    expect(buyText(bounced).title).toContain('小额');
    expect(buyText(bounced).why).toContain('跌到过');
    const stillDown = buyHistory(makeData(400, { spx, y2: () => 4.4, coreMonthly: accel }), '2025-06-01').find((point) => point.date === days(400, START)[320]) as BuyPoint;
    // 只从最近几天开始算，也要看得到之前那次下跌（buildFedView 就是这样调的）
    expect(buyHistory(makeData(400, { spx, y2: () => 4.4, coreMonthly: accel }), days(400, START)[395]).at(-1)?.troughPct).toBeCloseTo(-15);
    expect(stillDown.answer).toBe('wait');
    // 跌过的那天超过 3 个月（63 个交易日），又回到押加息 → 在作对
    const old = last(makeData(500, { spx: (i) => (i < 300 ? 100 : i < 340 ? 85 : 99), y2: () => 4.4 }));
    expect(old.answer).toBe('fight');
  });

  it('聪明钱报警：跌过一轮了，但押加息 ≥ 75bp → 不准买（不是小额买）', () => {
    const point = last(makeData(400, { spx: (i) => (i < 300 ? 100 : i < 340 ? 85 : 95), y2: () => 4.7 }));
    expect(point.spreadBp).toBeCloseTo(82.5);
    expect(point.smartAlarm).toBe(true);
    expect(point.answer).toBe('wait');
    expect(point.small).toBe(false);
    expect(buyText(point).title).toContain('不准买');
    expect(buyText(point).action).toContain('TQQQ 都不加');
    expect(buyText(point).action).toContain('只准小额买指数');
  });

  it('聪明钱报警回落到 50–75bp 还亮着，跌破 50bp 才解除', () => {
    const spx = (i: number) => (i < 300 ? 100 : i < 340 ? 85 : 95);
    const points = buyHistory(makeData(400, { spx, y2: (i) => (i < 370 ? 4.7 : i < 385 ? 4.5 : 4.3) }), '2025-12-01');
    const at = (i: number) => points.find((point) => point.date === days(400, START)[i]) as BuyPoint;
    expect(at(375).spreadBp).toBeCloseTo(62.5);
    expect(at(375).smartAlarm).toBe(true);
    expect(at(375).answer).toBe('wait');
    expect(at(395).smartAlarm).toBe(false);
    expect(at(395)).toMatchObject({ answer: 'buy', small: true });
    // 一开始就在 50–75bp：没报警
    expect(last(makeData(400, { spx, y2: () => 4.5 })).smartAlarm).toBe(false);
  });

  it('没跌过一轮 + 押加息 ≥ 75bp → 跑', () => {
    const point = last(makeData(400, { spx: () => 100, y2: () => 4.7 }));
    expect(point).toMatchObject({ answer: 'fight', smartAlarm: true });
    expect(buyText(point).action).toContain('跑');
  });

  it('聪明钱的买入锁：没报警不管；报警不准买；恐慌期（VIX ≥ 30 且标普 −10%）只准买指数', () => {
    expect(smartMoneyBlock({ smartAlarm: false, spreadBp: 60 }, 20, -5)).toBeNull();
    expect(smartMoneyBlock(null, 20, -5)).toBeNull();
    expect(smartMoneyBlock({ smartAlarm: true, spreadBp: 92 }, 23, -7)).toMatchObject({ noBuy: true, noLever: true });
    expect(smartMoneyBlock({ smartAlarm: true, spreadBp: 92 }, 23, -7)?.short).toContain('92bp');
    expect(smartMoneyBlock({ smartAlarm: true, spreadBp: 92 }, 32, -12)).toMatchObject({ noBuy: false, noLever: true });
    expect(smartMoneyBlock({ smartAlarm: true, spreadBp: 92 }, 32, -6)?.noBuy).toBe(true);
    expect(fedLadderNote({ answer: 'wait', small: false, smartAlarm: true }, 0)?.text).toContain('不准买入');
    expect(fedLadderNote({ answer: 'wait', small: false, smartAlarm: true }, 2)?.text).toContain('只准按阶梯小额买指数');
  });

  it('聪明钱时间表：第 1 次放鹰到美联储真加息早了多少天；这期间纳指还在涨', () => {
    const dates = days(260, START);
    const y2 = (i: number) => (i < 100 ? 3.6 : i < 150 ? 3.8 : 4.0);
    const data: FedWatchData = {
      fetchedAt: '', errors: [], mpt: null,
      series: {
        DGS2: dates.map((date, i) => [date, y2(i)]),
        DGS10: dates.map((date, i) => [date, y2(i) + 0.4]),
        DFEDTARU: [['2024-01-01', 4], [dates[200], 4.25]],
        DFEDTARL: [['2024-01-01', 3.75], [dates[200], 4]],
        NASDAQ100: dates.map((date, i) => [date, i < 180 ? 1000 + i : 1180 - (i - 180)]),
      },
    };
    const view = smartMoneyView(data);
    expect(view?.roundStart).toBe(dates[100]);
    expect(view?.firstHike).toBe(dates[200]);
    expect(view?.leadDays).toBe(100);
    expect(view?.events.map((event) => event.kind)).toEqual(['hawk', 'hawk', 'hike']);
    expect(view?.events[2].moveBp).toBe(25);
    expect(view?.y10Start).toBeCloseTo(4.2);
    expect(view?.level).toBe('calm');
    const lead = smartMoneyLead(view!);
    expect(lead).toContain('聪明钱提前动了');
    expect(lead).toContain('早了 100 天');
    expect(lead).toContain('纳指还涨了 7%（到 6/30）');
    // 还没加息：说押了多少天
    const noHike = smartMoneyView({ ...data, series: { ...data.series, DFEDTARU: [['2024-01-01', 4]], DFEDTARL: [['2024-01-01', 3.75]] } });
    expect(noHike?.firstHike).toBeNull();
    expect(smartMoneyLead(noHike!)).toContain('美联储还没真加息');
    // 押加息 ≥ 75bp → 报警
    expect(noHike?.spreadBp).toBeCloseTo(12.5);
    expect(smartMoneyView(data, true)?.level).toBe('alarm');
  });

  it('实时价接到序列后面：同一天替换，更早的不要', () => {
    const data: FedWatchData = { fetchedAt: '', errors: [], mpt: null, series: { SP500: [['2026-12-02', 100], ['2026-12-03', 101]], NASDAQ100: [['2026-12-03', 400]] } };
    expect(withLiveIndex(data, { date: '2026-12-04', spx: 99, ndx: null })?.series.SP500?.at(-1)).toEqual(['2026-12-04', 99]);
    expect(withLiveIndex(data, { date: '2026-12-04', spx: 99, ndx: null })?.series.NASDAQ100).toEqual([['2026-12-03', 400]]);
    expect(withLiveIndex(data, { date: '2026-12-03', spx: 98, ndx: 390 })?.series.SP500).toEqual([['2026-12-02', 100], ['2026-12-03', 98]]);
    expect(withLiveIndex(data, { date: '2026-12-01', spx: 98, ndx: 390 })?.series.SP500).toHaveLength(2);
  });

  it('回看某天：之后 1 / 3 个月纳指走了多少', () => {
    const points = buyHistory(makeData(500, { spx: (i) => 100 + i * 0.1, y2: () => 3.8 }), '2025-12-01');
    const outcome = buyOutcome(points, points[0].date);
    expect(outcome.month1).toBeCloseTo(((points[21].ndx as number) / (points[0].ndx as number) - 1) * 100);
    expect(buyOutcome(points, points.at(-1)?.date as string).month3).toBeNull();
  });
});

describe('议息会议', () => {
  const fomc = [
    { start: '2026-10-27', end: '2026-10-28', sep: false },
    { start: '2026-12-08', end: '2026-12-09', sep: true },
  ];

  it('下一次 / 上一次会议；北京时间（冬令时美东 14:00 = 北京次日 03:00，夏令时 02:00）', () => {
    expect(meetingsAround(fomc, '2026-12-06')).toEqual({ next: fomc[1], last: fomc[0] });
    expect(meetingsAround(fomc, '2026-12-09').next).toEqual(fomc[1]);
    expect(fomcReleaseAt('2026-12-09').toISOString()).toBe('2026-12-09T19:00:00.000Z');
    expect(fomcReleaseAt('2026-07-29').toISOString()).toBe('2026-07-29T18:00:00.000Z');
    expect(beijingTime(fomcReleaseAt('2026-12-09'))).toMatch(/^12 月 10 日 周四 03:00$/);
  });

  it('会后押注变了 ≥ 10bp 才算偏鹰 / 偏鸽；会后还没有新数据就不说', () => {
    const history = [
      { date: '2026-12-08', midBp: 387.5, e3: null, e6: 80, e12: null },
      { date: '2026-12-10', midBp: 412.5, e3: null, e6: 65, e12: null },
    ];
    expect(meetingReaction(history, fomc[1])).toMatchObject({ before: 80, after: 65, read: 'dovish' });
    expect(meetingReaction(history.slice(0, 1), fomc[1])).toBeNull();
  });
});

describe('转鸽进度', () => {
  const data = (y2: number, moves: [string, number][] = [['2026-01-01', 3.75], ['2026-09-17', 4]], extra: FedWatchData['series'] = {}): FedWatchData => ({
    fetchedAt: '', errors: [], mpt: null,
    series: { DGS2: [['2026-12-08', 4.83], ['2026-12-09', y2]], DFEDTARU: moves, DFEDTARL: moves.map(([d, v]) => [d, v - 0.25] as [string, number]), ...extra },
  });
  it('还没转鸽：三步都没到，写清 2 年期要跌到哪', () => {
    const pivot = fedPivot(data(4.78))!;
    expect(pivot.stage).toBe('hiking');
    expect(pivot.lastMove).toEqual({ date: '2026-09-17', bp: 25 });
    expect(pivot.steps.map((s) => [s.key, +s.y2Below.toFixed(3), s.reached])).toEqual([['clear', 4.375, false], ['near', 4.25, false], ['pivot', 4, false]]);
    expect(pivot.title).toContain('跌破 4.00%');
  });
  it('快转鸽 → 转鸽确认；衰退红灯时是衰退型', () => {
    expect(fedPivot(data(4.2))).toMatchObject({ stage: 'near' });
    expect(fedPivot(data(4.2))!.steps.map((s) => s.reached)).toEqual([true, true, false]);
    const pivot = fedPivot(data(3.95))!;
    expect(pivot.stage).toBe('pivot');
    expect(pivot.action).toContain('买指数');
    const bad = fedPivot(data(3.95, undefined, { SAHMREALTIME: [['2026-11-01', 0.6]] }))!;
    expect(bad.recession).toBe('recession');
    expect(bad.title).toContain('衰退型');
  });
  it('最近一次是降息：不在加息周期', () => {
    expect(fedPivot(data(3.4, [['2026-01-01', 4], ['2026-09-17', 3.75]]))?.stage).toBe('off');
  });
});

describe('报警的说法', () => {
  it('≥ 75bp 说超过报警线；50–75bp 说还没解除、还差多少', () => {
    expect(alarmStatusText(80)).toBe('超过 75bp 报警线');
    expect(alarmStatusText(54)).toBe('报警还没解除：要回落到 50bp 以下才解除，还差 5bp');
    expect(alarmStatusText(50)).toBe('报警还没解除：要回落到 50bp 以下才解除，还差 1bp');
  });
});
