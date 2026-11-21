import { describe, expect, it } from 'vitest';
import { betaSeverity, spySeverity, trendSeverity, vixSeverity } from './marketSeverity';

describe('读数严重程度（分界和分档一致）', () => {
  it('SPY 回撤：<5 平静，5–10 紧张，10–15 恐慌，15–20 深度，≥20 极端', () => {
    expect([-2, -5, -11.5, -15, -19.9, -20, -34].map(spySeverity)).toEqual([0, 1, 2, 3, 3, 4, 4]);
  });
  it('VIX：<20 平静，20–30 紧张，30–36 恐慌，36–45 深度，≥45 极端', () => {
    expect([15, 20, 29.9, 35.89, 36, 44.9, 45, 82].map(vixSeverity)).toEqual([0, 1, 1, 2, 3, 3, 4, 4]);
  });
  it('200 日线下坡是深度；Beta 按离上限远近', () => {
    expect(trendSeverity(false).level).toBe(3);
    expect(trendSeverity(true).level).toBe(0);
    expect(betaSeverity(1.2, 1.43).label).toBe('有余量');
    expect(betaSeverity(1.36, 1.43).label).toBe('接近上限');
    expect(betaSeverity(1.4305, 1.43).label).toBe('到上限');
    expect(betaSeverity(1.5, 1.43).label).toBe('超了');
  });
});
