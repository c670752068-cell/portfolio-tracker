import { describe, expect, it } from 'vitest';
import { liveIndexLevelsFrom } from './useFedWatch';

// 全部是假数据
describe('实时标普 / 纳指', () => {
  it('取 ^GSPC / ^NDX；日期按美东；标了 stale 的不用', () => {
    const body = {
      quotes: [
        { symbol: '^GSPC', price: 7000, priceTime: '2026-12-05T01:30:00.000Z', stale: false },
        { symbol: '^NDX', price: 26000, priceTime: '2026-12-05T01:30:00.000Z', stale: true },
      ],
    };
    expect(liveIndexLevelsFrom(body)).toEqual({ date: '2026-12-04', spx: 7000, ndx: null });
    expect(liveIndexLevelsFrom({ quotes: [] })).toBeNull();
    expect(liveIndexLevelsFrom(null)).toBeNull();
  });
});
