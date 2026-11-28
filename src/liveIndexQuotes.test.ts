import { describe, expect, it } from 'vitest';
import { liveIndexFrom } from './liveIndexQuotes';

describe('总览实时 SPY、VIX（和日志同一个行情代理）', () => {
  it('取 SPY、^VIX 的价和时段', () => {
    expect(liveIndexFrom({ session: 'overnight', quotes: [{ symbol: 'SPY', price: 731.3 }, { symbol: '^VIX', price: 23.81 }] }))
      .toEqual({ spy: 731.3, vix: 23.81, session: 'overnight' });
  });
  it('标了 stale 的价不用；都没有就是 null', () => {
    expect(liveIndexFrom({ session: 'pre', quotes: [{ symbol: 'SPY', price: 731.3, stale: true }, { symbol: '^VIX', price: 23.81 }] }))
      .toEqual({ spy: null, vix: 23.81, session: 'pre' });
    expect(liveIndexFrom({ quotes: [] })).toBeNull();
  });
});
