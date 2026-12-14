import { describe, expect, it } from 'vitest';
import { fedPivotEvents, fedPivotStage } from './fed-pivot.mjs';

// 全部是假数据
const series = (y2: number, moves: [string, number][] = [['2026-01-01', 3.75], ['2026-09-17', 4]], extra: Record<string, [string, number][]> = {}) => ({
  DGS2: [['2026-12-01', 4.8], ['2026-12-09', y2]] as [string, number][],
  DFEDTARU: moves,
  ...extra,
});

describe('转鸽进度（服务器版）', () => {
  it('最近一次是加息：按 2 年期离政策利率上限多远分三步', () => {
    expect(fedPivotStage(series(4.78))?.stage).toBe('hiking');
    expect(fedPivotStage(series(4.2))?.stage).toBe('near');
    expect(fedPivotStage(series(3.95))).toMatchObject({ stage: 'pivot', upper: 4, recession: false });
  });
  it('最近一次是降息：不在加息周期', () => {
    expect(fedPivotStage(series(3.5, [['2026-01-01', 4], ['2026-09-17', 3.75]]))?.stage).toBe('off');
  });
  it('衰退红灯：萨姆规则 ≥ 0.5 或高收益债利差 ≥ 6%', () => {
    expect(fedPivotStage(series(3.9, undefined, { SAHMREALTIME: [['2026-11-01', 0.53]] }))?.recession).toBe(true);
    expect(fedPivotStage(series(3.9, undefined, { BAMLH0A0HYM2: [['2026-12-08', 6.2]] }))?.recession).toBe(true);
  });
  it('第一次只记状态；进入快转鸽、转鸽确认、转鸽取消各推一条；同一阶段不重复', () => {
    const hiking = fedPivotStage(series(4.78))!;
    expect(fedPivotEvents(null, hiking)).toEqual({ events: [], state: { stage: 'hiking', asOf: '2026-12-09' } });
    const near = fedPivotEvents({ stage: 'hiking' }, fedPivotStage(series(4.2))!);
    expect(near.events[0]).toMatchObject({ title: '美联储：快转鸽了', dedupe_key: 'fed-pivot:near:2026-12-09' });
    const pivot = fedPivotEvents({ stage: 'near' }, fedPivotStage(series(3.95))!);
    expect(pivot.events[0].title).toBe('美联储：转鸽确认');
    expect(pivot.events[0].body).toContain('QQQM / VOO');
    const bad = fedPivotEvents({ stage: 'near' }, fedPivotStage(series(3.95, undefined, { SAHMREALTIME: [['2026-11-01', 0.6]] }))!);
    expect(bad.events[0].title).toBe('美联储：转鸽了，但是衰退型');
    expect(fedPivotEvents({ stage: 'pivot' }, hiking).events[0].title).toBe('美联储：转鸽取消');
    expect(fedPivotEvents({ stage: 'near' }, fedPivotStage(series(4.21))!).events).toEqual([]);
    expect(fedPivotEvents({ stage: 'pivot' }, fedPivotStage(series(3.5, [['2026-01-01', 4], ['2026-09-17', 3.75]]))!).events).toEqual([]);
  });
});
