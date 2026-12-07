import { describe, expect, it } from 'vitest';
import { applyChannelEntryGate, isFundSymbol, qqqChannelNote } from './channelEntryGate';
import type { DecisionAction } from './decisionAction';
import type { Holding, QuantChannelAlert } from './types';

// 全部是假数据

const buy: DecisionAction = { kind: 'buy', label: '可按计划买入', reason: '回撤到位', next: '按原计划', detail: '原裁决' };
const alert = (z: number | null, lower = 90, close = 100): QuantChannelAlert => ({
  available: z !== null, state: 'neutral', signal: 'neutral', label: '', as_of: z === null ? null : '2026-12-04',
  close, lower_band: lower, z_score: z ?? undefined, complete_close: true, decision_use: false, buy_veto: false, reason: '',
});

describe('个股建仓锁：收盘击穿通道下沿才允许买', () => {
  it('没击穿：原规则说能买也要等', () => {
    const out = applyChannelEntryGate(buy, { symbol: 'FAKE', held: false, fund: false, alert: alert(-1.2) });
    expect(out.kind).toBe('wait');
    expect(out.label).toBe('没击穿下沿 · 不建仓');
    expect(out.next).toContain('$90.00');
  });
  it('击穿了：首笔 5%', () => {
    const out = applyChannelEntryGate(buy, { symbol: 'FAKE', held: false, fund: false, alert: alert(-1.6) });
    expect(out.kind).toBe('buy');
    expect(out.label).toBe('已击穿下沿 · 可建仓 5%');
    expect(out.next).toContain('首笔 5%');
  });
  it('已经持有也一样：没击穿不加仓，击穿了按原计划加', () => {
    expect(applyChannelEntryGate(buy, { symbol: 'FAKE', held: true, fund: false, alert: alert(-1.0) }).label).toBe('没击穿下沿 · 不加仓');
    expect(applyChannelEntryGate(buy, { symbol: 'FAKE', held: true, fund: false, alert: alert(-1.5) }).next).toBe('按原计划');
  });
  it('读不到通道按不能买处理', () => {
    expect(applyChannelEntryGate(buy, { symbol: 'FAKE', held: false, fund: false, alert: alert(null) }).kind).toBe('wait');
    expect(applyChannelEntryGate(buy, { symbol: 'FAKE', held: false, fund: false }).kind).toBe('wait');
  });
  it('原规则不让买的，击穿了也不会变成买；基金不走这把锁', () => {
    const wait: DecisionAction = { ...buy, kind: 'wait', label: '等待机会' };
    expect(applyChannelEntryGate(wait, { symbol: 'FAKE', held: false, fund: false, alert: alert(-2) })).toBe(wait);
    expect(applyChannelEntryGate(buy, { symbol: 'QQQ', held: false, fund: true, alert: alert(-1) })).toBe(buy);
  });
});

describe('哪些算基金', () => {
  it('常见指数 / ETF / 杠杆 ETF，或持仓里标成基金的', () => {
    expect(isFundSymbol('qqq')).toBe(true);
    expect(isFundSymbol('TQQQ')).toBe(true);
    expect(isFundSymbol('FAKE')).toBe(false);
    // SPCX 在网站上是 SpaceX 个股，不是基金
    expect(isFundSymbol('SPCX')).toBe(false);
    const holdings = [
      { symbol: 'FAKEETF', assetType: 'etf' },
      { symbol: 'FAKE', assetType: 'option' },
    ] as Holding[];
    expect(isFundSymbol('FAKEETF', holdings)).toBe(true);
    // 期权的代码是正股代码，不能因此把正股当基金
    expect(isFundSymbol('FAKE', holdings)).toBe(false);
  });
});

describe('QQQ 下沿参考线', () => {
  it('收盘离下沿还差多少', () => {
    const note = qqqChannelNote(alert(-0.6, 600, 654));
    expect(note?.gapPct).toBeCloseTo(9);
    expect(qqqChannelNote(alert(-1.7, 600, 590))?.gapPct).toBeLessThan(0);
    expect(qqqChannelNote(null)).toBeNull();
  });
});
