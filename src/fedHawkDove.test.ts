import { describe, expect, it } from 'vitest';
import { hawkDoveChart, hawkDoveSummary, meetingHistory, monthlyHeat, recentChanges, stanceOf, valueAt, type HawkDoveData, type HawkDoveRow } from './fedHawkDove';

// 全部是假数据
const series: HawkDoveRow[] = [
  { date: '2025-11-05', index: -0.8, dispersion: 2, fomcMeeting: -0.5, decision: 'cut', decisionBp: 25 },
  { date: '2025-12-10', index: 0.2, dispersion: 1.8, decision: 'hold' },
  { date: '2026-01-15', index: 0.6, flow: 0.9, officialRiskBalance: 0.4 },
  { date: '2026-03-18', index: 1.0, dispersion: 1.5, fomcMeeting: 1.2, decision: 'hike', decisionBp: 25 },
  { date: '2026-03-20', index: 1.3, flow: 1.6, officialRiskBalance: 0.9 },
  { date: '2026-03-25', index: 1.2, dispersion: 1.4 },
];
const data: HawkDoveData = { asOf: '2026-03-25', nextMeeting: '2026-04-29', page: 'https://example.test', attribution: '假', fetchedAt: '2026-03-26T00:00:00Z', series };

describe('鹰鸽指数', () => {
  it('±0.5 以外算鹰 / 鸽', () => {
    expect(stanceOf(0.5)).toBe('鹰');
    expect(stanceOf(-0.5)).toBe('鸽');
    expect(stanceOf(0.49)).toBe('中性');
  });
  it('两次读数之间沿用上一次', () => {
    expect(valueAt(series, 'flow', '2026-03-19')).toBe(0.9);
    expect(valueAt(series, 'flow', '2025-12-31')).toBeNull();
  });
  it('摘要：最新读数、较上次会议、三个分项、今年会议次数', () => {
    const s = hawkDoveSummary(data)!;
    expect(s).toMatchObject({ date: '2026-03-25', index: 1.2, stance: '鹰', change: 0.2, nextMeeting: '2026-04-29' });
    expect(s.lastMeeting).toEqual({ date: '2026-03-18', decision: 'hike', bp: 25, index: 1.0 });
    expect(s.dispersion).toEqual({ value: 1.4, change: -0.1 });
    expect(s.flow).toEqual({ value: 1.6, change: 0.7 });
    expect(s.risk).toEqual({ value: 0.9, change: 0.5 });
    expect(s.year).toEqual({ year: '2026', hike: 1, cut: 0, hold: 0 });
  });
  it('有官方的会议读数（会前那一刻）就用官方的', () => {
    const official = { ...data, latest: { date: '2026-03-25', index: 1.2, changeSinceLastMeeting: 0.15, lastMeeting: { date: '2026-03-18', index: 1.05 } } };
    const s = hawkDoveSummary(official)!;
    expect(s.change).toBe(0.15);
    expect(s.lastMeeting?.index).toBe(1.05);
    const rows = meetingHistory(series, 8, official.latest.lastMeeting);
    expect(rows[0]).toMatchObject({ index: 1.05, change: 0.85 });
  });
  it('最近读数变化：和上一次比', () => {
    expect(recentChanges(series, 2)).toEqual([{ date: '2026-03-20', index: 1.3, change: 0.3 }, { date: '2026-03-25', index: 1.2, change: -0.1 }]);
  });
  it('议息对照：新的在前，较上次会议', () => {
    const rows = meetingHistory(series);
    expect(rows.map((r) => r.date)).toEqual(['2026-03-18', '2025-12-10', '2025-11-05']);
    expect(rows[0]).toMatchObject({ decision: 'hike', bp: 25, index: 1.0, change: 0.8, fomcMeeting: 1.2 });
    expect(rows[2].change).toBeNull();
  });
  it('画图：按时间段截取，线沿用上一次', () => {
    const longer: HawkDoveRow[] = [{ date: '2024-06-01', index: -2, officialRiskBalance: 0.3 }, ...series];
    const points = hawkDoveChart(longer, '6M');
    // 2026-03-25 往前 6 个月 = 2025-09-25：2024 年那行不画，但它的读数沿用下来
    expect(points[0].date).toBe('2025-11-05');
    expect(points[0].officialRiskBalance).toBe(0.3);
    expect(points.find((p) => p.date === '2026-03-18')?.decision).toBe('hike');
    expect(hawkDoveChart(longer, 'ALL')).toHaveLength(7);
  });
  it('月度热力：每月最后一个读数，没新读数的月份沿用并标出来；新年份在前', () => {
    const heat = monthlyHeat(series);
    expect(heat.map((r) => r.year)).toEqual([2026, 2025]);
    const y2026 = heat[0].cells;
    expect(y2026[0]).toMatchObject({ value: 0.6, carried: false });
    expect(y2026[1]).toMatchObject({ value: 0.6, carried: true });
    expect(y2026[2]).toMatchObject({ value: 1.2, carried: false, date: '2026-03-25' });
    expect(y2026[3].value).toBeNull();
    expect(heat[1].cells[9].value).toBeNull();
  });
});
