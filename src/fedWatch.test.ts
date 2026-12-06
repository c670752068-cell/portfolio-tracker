import { describe, expect, it } from 'vitest';
import {
  beijingTime, buildFedView, expectationView, fedLadderNote, fomcReleaseAt, inflationBreakdown, marketPricing, meetingReaction, meetingsAround,
  oilBaseEffect, rateHistory, recessionCheck, regimeHistory, regimeOutcome, regimeText, valueAt,
  type FedWatchData, type FredSeries, type RegimePoint,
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

describe('接到分档上', () => {
  it('第 0/1 档强逆风：提示减杠杆；逆风：别手痒；恐慌档：照阶梯买；中性：不说话', () => {
    expect(fedLadderNote('strong', 1)?.level).toBe('strong');
    expect(fedLadderNote('strong', 0)?.text).toContain('考虑先减');
    expect(fedLadderNote('headwind', 1)?.level).toBe('headwind');
    expect(fedLadderNote('strong', 2)?.level).toBe('panic');
    expect(fedLadderNote('strong', 3)?.text).toContain('不看加息');
    expect(fedLadderNote('neutral', 1)).toBeNull();
    expect(fedLadderNote('tailwind', 0)).toBeNull();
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

  it('见顶风险时分档提示清杠杆、正股考虑减；恐慌档照阶梯买', () => {
    expect(fedLadderNote('neutral', 0, true)?.level).toBe('top');
    expect(fedLadderNote('strong', 1, true)?.text).toContain('正股考虑减仓或清仓');
    expect(fedLadderNote('neutral', 2, true)?.level).toBe('panic');
  });
});

describe('一句话结论：风险还是机会', () => {
  /** 每天一行：6 个月押注 + 纳指；纳指从 100 起按给的值 */
  function regimeData(points: { e6: number; ndx: number }[]): FedWatchData {
    const dates = days(points.length, '2026-01-01');
    return {
      fetchedAt: '', errors: [],
      series: { NASDAQ100: dates.map((date, i) => [date, points[i].ndx]) },
      mpt: { latest: null, weekAgo: null, monthAgo: null, history: dates.map((date, i) => ({ date, midBp: 387.5, e3: null, e6: points[i].e6, e12: null })) },
    };
  }
  const run = (n: number, e6: (i: number) => number, ndx: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ e6: e6(i), ndx: ndx(i) }));

  it('押加息 + 两个月涨 ≥ 5% + 在高位 → 风险，标「不太对」', () => {
    const points = regimeHistory(regimeData(run(60, () => 50, (i) => 100 + i * 0.2)));
    const last = points.at(-1);
    expect(last?.level).toBe('risk');
    expect(last?.market).toBe('up');
    expect(regimeText(last as RegimePoint)).toMatchObject({ divergence: true });
    expect(regimeText(last as RegimePoint).title).toContain('不太对');
  });

  it('押降息 + 两个月跌 ≥ 5% → 机会，标「不太对」；没押加息只是跌也是机会', () => {
    const dovish = regimeHistory(regimeData(run(60, () => -40, (i) => 100 - i * 0.2))).at(-1) as RegimePoint;
    expect(dovish.level).toBe('opportunity');
    expect(regimeText(dovish).divergence).toBe(true);
    const flat = regimeHistory(regimeData(run(60, () => 0, (i) => 100 - i * 0.2))).at(-1) as RegimePoint;
    expect(flat.level).toBe('opportunity');
    expect(regimeText(flat).divergence).toBe(false);
  });

  it('押加息 + 在跌 → 中性（跌得有原因，等恐慌档）；离高点超过 8% 不再喊风险', () => {
    const falling = regimeHistory(regimeData(run(60, () => 60, (i) => 100 - i * 0.2))).at(-1) as RegimePoint;
    expect(falling.level).toBe('neutral');
    expect(regimeText(falling).title).toContain('消化加息');
    // 先从 100 跌到 85，再横着：两个月涨跌不到 5%，但离高点 −15%
    const deep = regimeHistory(regimeData(run(120, () => 60, (i) => (i < 40 ? 100 - i * 0.375 : 85)))).at(-1) as RegimePoint;
    expect(deep.market).toBe('flat');
    expect(deep.level).toBe('neutral');
  });

  it('风险 / 机会出现后至少保持 10 个交易日，中性可以马上变', () => {
    // 第 42 天起能算（风险），第 46 天押注突然归零：风险才亮了 4 天，要撑到满 10 天再变中性
    const points = regimeHistory(regimeData(run(80, (i) => (i < 46 ? 50 : 0), (i) => 100 + i * 0.2)));
    expect(points[0].level).toBe('risk');
    expect(points[4].rawLevel).toBe('neutral');
    expect(points[4].level).toBe('risk');
    expect(points[9].level).toBe('risk');
    expect(points[10].level).toBe('neutral');
  });

  it('回看某天：之后 1 / 3 个月纳指走了多少', () => {
    const points = regimeHistory(regimeData(run(150, () => 0, (i) => 100 + i)));
    const outcome = regimeOutcome(points, points[0].date);
    expect(outcome.month1).toBeCloseTo(((points[21].ndx as number) / (points[0].ndx as number) - 1) * 100);
    expect(outcome.worstDrop).toBeCloseTo(0);
    expect(regimeOutcome(points, points.at(-1)?.date as string).month3).toBeNull();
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
