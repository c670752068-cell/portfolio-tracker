import { describe, expect, it } from 'vitest';
import {
  buildFedView, fedLadderNote, inflationBreakdown, marketPricing, oilBaseEffect, rateHistory, recessionCheck, valueAt,
  type FedWatchData, type FredSeries,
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
