import { describe, expect, it } from 'vitest';
import type { DecisionAction } from './decisionAction';
import { applyTqqqGate, gateIsOpen, parseTqqqGate, tierLabel, tqqqRoom, tqqqSharesValue } from './tqqqGate';
import { CLOSED, OPEN } from './tqqqGate.fixtures';
import type { PortfolioMetrics } from './types';

function metrics(tqqq = 5_000): PortfolioMetrics {
  return {
    totalValue: 150_000,
    holdingsMetrics: [
      { holding: { symbol: 'TQQQ', name: 'TQQQ' }, marketValue: tqqq },
      { holding: { symbol: 'TQQQ 270115C70', name: 'opt', assetType: 'option' }, marketValue: 700 },
      { holding: { symbol: 'QQQ', name: 'QQQ' }, marketValue: 9_000 },
    ],
  } as unknown as PortfolioMetrics;
}

const buyAction: DecisionAction = { kind: 'buy', label: '可按计划买入', reason: '回撤到位', next: '核对仓位', detail: 'Z 跌破下沿' };

describe('分档取数', () => {
  it('格式不对、取不到都按不开处理', () => {
    expect(parseTqqqGate({ nope: 1 }).state).toBe('unknown');
    expect(gateIsOpen(parseTqqqGate(null))).toBe(false);
    expect(gateIsOpen(null)).toBe(false);
    expect(gateIsOpen(parseTqqqGate({ gate: OPEN }))).toBe(true);
  });

  it('档位文字', () => {
    expect(tierLabel(OPEN)).toBe('第 2 档（恐慌）');
    expect(tierLabel(null)).toBe('');
  });
});

describe('决策页 TQQQ 标签', () => {
  it('第 1 档：哪怕通道说到买点，TQQQ 也写「不开 TQQQ」，并写出进第 2 档还差什么', () => {
    const action = applyTqqqGate(buyAction, 'TQQQ', CLOSED);
    expect(action.kind).toBe('wait');
    expect(action.label).toBe('第 1 档（回调） · 不开 TQQQ');
    expect(action.reason).toContain('进第 2 档还差');
    expect(action.reason).toContain('VIX 收盘 28.00');
    expect(action.reason).not.toContain('200 日线');
    expect(action.next).toContain('QQQM 可以加');
  });

  it('第 2 档：写档位和上限 15%，提醒一档只买一批', () => {
    const action = applyTqqqGate({ ...buyAction, kind: 'wait', label: '等待机会' }, 'TQQQ', OPEN);
    expect(action.kind).toBe('buy');
    expect(action.label).toBe('第 2 档（恐慌） · TQQQ 上限 15%');
    expect(action.next).toContain('只买一批');
    expect(action.next).toContain('5 个交易日');
  });

  it('其他标的、以及 TQQQ 已触发的卖出结论不覆盖', () => {
    expect(applyTqqqGate(buyAction, 'QQQ', CLOSED)).toBe(buyAction);
    const sell: DecisionAction = { ...buyAction, kind: 'sell', label: '按计划减仓' };
    expect(applyTqqqGate(sell, 'TQQQ', CLOSED)).toBe(sell);
  });

  it('取不到分档也按不开处理', () => {
    expect(applyTqqqGate(buyAction, 'tqqq', null).label).toBe('分档读不到 · 不开 TQQQ');
  });
});

describe('TQQQ 额度', () => {
  it('只算 TQQQ 正股，期权不算', () => {
    expect(tqqqSharesValue(metrics())).toBe(5_000);
  });

  it('第 2 档：上限 15% = $22,500，持有 $5,000 → 还能买 $17,500', () => {
    const room = tqqqRoom(OPEN, metrics())!;
    expect(room.allowedValue).toBeCloseTo(22_500);
    expect(room.roomValue).toBeCloseTo(17_500);
    expect(room.overValue).toBe(0);
  });

  it('第 1 档：还能买 0；手痒买满硬顶 30% = $45,000，按历史会亏 $32,850～$44,100', () => {
    const room = tqqqRoom(CLOSED, metrics())!;
    expect(room.roomValue).toBe(0);
    expect(room.itchBuyValue).toBeCloseTo(45_000);
    expect(room.itchLossRange[0]).toBeCloseTo(32_850);
    expect(room.itchLossRange[1]).toBeCloseTo(44_100);
  });

  it('第 2 档但已经超出 15%', () => {
    expect(tqqqRoom(OPEN, metrics(25_000))!.overValue).toBeCloseTo(2_500);
  });
});
