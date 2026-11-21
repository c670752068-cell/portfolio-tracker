import { describe, expect, it } from 'vitest';
import { BETA_CONFIG, betaSymbolsFromPositions, computeBetaStats, optionDelta } from './portfolio-beta.mjs';

// 虚构行情：每天一个日期（自然日），收益率按 SPY 的日子对齐
const dateOf = (i: number) => new Date(Date.UTC(2023, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
const prices = (returns: number[], start = 100) => {
  let p = start;
  return [{ date: dateOf(0), close: p }, ...returns.map((r, i) => { p *= 1 + r; return { date: dateOf(i + 1), close: p }; })];
};
// 伪随机但固定的 SPY 日收益
const spyReturns = Array.from({ length: 1200 }, (_, i) => 0.01 * Math.sin(i * 1.7) + 0.004 * Math.cos(i * 0.37));

describe('持仓 Beta：照用户表格口径', () => {
  it('SPY 自己 Beta = 1；两倍 SPY 的东西 Beta = 2；和 SPY 无关的 Beta ≈ 0', () => {
    const stats = computeBetaStats({
      benchmark: prices(spyReturns),
      series: {
        SPY: prices(spyReturns),
        DOUBLE: prices(spyReturns.map((r) => 2 * r)),
        HALF: prices(spyReturns.map((r) => 0.5 * r + 0.0001)),
        FLAT: prices(spyReturns.map((_, i) => 0.0001 * Math.cos(i * 11.3))),
      },
    });
    expect(stats.symbols.SPY.beta).toBeCloseTo(1, 6);
    expect(stats.symbols.DOUBLE.beta).toBeCloseTo(2, 6);
    expect(stats.symbols.HALF.beta).toBeCloseTo(0.5, 6);
    expect(Math.abs(stats.symbols.FLAT.beta)).toBeLessThan(0.05);
    expect(stats.cap).toBe(BETA_CONFIG.cap);
  });

  it('只看最近 3 年：起始日 = 最后一天 - ROUND(365.25 × 3) 天', () => {
    const stats = computeBetaStats({ benchmark: prices(spyReturns), series: {} });
    expect(stats.asOf).toBe(dateOf(1200));
    expect(stats.start).toBe(dateOf(1200 - 1096));
    expect(stats.days).toBe(1097);
  });

  it('某天没价格就留空，不拿前一天顶上；历史太短给 null 和原因', () => {
    const gappy = prices(spyReturns.map((r) => 3 * r)).filter((_, i) => i % 10 !== 5);
    const short = prices(spyReturns.slice(0, 30)).map((row, i) => ({ ...row, date: dateOf(1170 + i) }));
    const stats = computeBetaStats({ benchmark: prices(spyReturns), series: { GAPPY: gappy, NEW: short } });
    expect(stats.symbols.GAPPY.beta).toBeCloseTo(3, 1);
    expect(stats.symbols.GAPPY.n).toBeLessThan(stats.days - 1);
    expect(stats.symbols.NEW.beta).toBeNull();
    expect(stats.symbols.NEW.reason).toContain('不足');
  });

  it('Black-Scholes Delta：平值约 0.5+，深度价内接近 1，深度价外接近 0，到期按价内/价外', () => {
    // 平值、1 年、波动率 30%、利率 4%：d1 = (0.04 + 0.045) / 0.3 = 0.2833 → N(d1) = 0.6115
    expect(optionDelta({ spot: 100, strike: 100, years: 1, vol: 0.3 })).toBeCloseTo(0.6115, 3);
    expect(optionDelta({ spot: 200, strike: 100, years: 1, vol: 0.3 })).toBeGreaterThan(0.99);
    expect(optionDelta({ spot: 42.75, strike: 100, years: 1.17, vol: 0.632 })).toBeCloseTo(0.20, 1);
    expect(optionDelta({ spot: 100, strike: 100, years: 1, vol: 0.3, type: 'put' })).toBeCloseTo(0.6115 - 1, 3);
    expect(optionDelta({ spot: 110, strike: 100, years: 0, vol: 0.3 })).toBe(1);
    expect(optionDelta({ spot: 0, strike: 100, years: 1, vol: 0.3 })).toBeNull();
  });

  it('从持仓快照取要算的标的：正股和期权标的，去掉 US. 前缀、去重', () => {
    expect(betaSymbolsFromPositions([
      { symbol: 'TQQQ', asset_type: 'etf' }, { symbol: 'US.TQQQ', asset_type: 'option' }, { symbol: 'nvda' }, { symbol: '' },
    ])).toEqual(['NVDA', 'TQQQ']);
  });
});
