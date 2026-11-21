import { describe, expect, it } from 'vitest';
import type { DecisionAction } from './decisionAction';
import { applyTqqqGate, gateIsOpen, parseTqqqGate, tqqqRoom, tqqqSharesValue } from './tqqqGate';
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

describe('闸门取数', () => {
  it('格式不对、取不到都按关闭处理', () => {
    expect(parseTqqqGate({ nope: 1 }).state).toBe('unknown');
    expect(gateIsOpen(parseTqqqGate(null))).toBe(false);
    expect(gateIsOpen(null)).toBe(false);
    expect(gateIsOpen(parseTqqqGate({ gate: OPEN }))).toBe(true);
  });
});

describe('决策页 TQQQ 标签', () => {
  it('闸门关着：哪怕通道说到买点，TQQQ 也写「禁止开仓」，并写出差哪个条件', () => {
    const action = applyTqqqGate(buyAction, 'TQQQ', CLOSED);
    expect(action.kind).toBe('wait');
    expect(action.label).toBe('闸门关闭 · 禁止开仓');
    expect(action.reason).toContain('VIX 收盘 35.89');
    expect(action.reason).not.toContain('SPY 离');
  });

  it('闸门开着：写允许第几批和上限', () => {
    const action = applyTqqqGate({ ...buyAction, kind: 'wait', label: '等待机会' }, 'TQQQ', OPEN);
    expect(action.kind).toBe('buy');
    expect(action.label).toBe('闸门开 · 允许第 1/3 批');
    expect(action.next).toContain('6.7%');
  });

  it('其他标的、以及 TQQQ 已触发的卖出结论不覆盖', () => {
    expect(applyTqqqGate(buyAction, 'QQQ', CLOSED)).toBe(buyAction);
    const sell: DecisionAction = { ...buyAction, kind: 'sell', label: '按计划减仓' };
    expect(applyTqqqGate(sell, 'TQQQ', CLOSED)).toBe(sell);
  });

  it('取不到闸门也按关闭处理', () => {
    expect(applyTqqqGate(buyAction, 'tqqq', null).label).toBe('闸门关闭 · 禁止开仓');
  });
});

describe('TQQQ 额度', () => {
  it('只算 TQQQ 正股，期权不算', () => {
    expect(tqqqSharesValue(metrics())).toBe(5_000);
  });

  it('闸门开第 1 批：上限 6.67% = $10,000，持有 $5,000 → 还能买 $5,000', () => {
    const room = tqqqRoom(OPEN, metrics())!;
    expect(room.allowedValue).toBeCloseTo(10_000);
    expect(room.roomValue).toBeCloseTo(5_000);
    expect(room.overValue).toBe(0);
  });

  it('闸门关着：还能买 0；手痒买满 20% = $30,000，按历史会亏 $21,900～$29,400', () => {
    const room = tqqqRoom(CLOSED, metrics())!;
    expect(room.roomValue).toBe(0);
    expect(room.itchBuyValue).toBeCloseTo(30_000);
    expect(room.itchLossRange[0]).toBeCloseTo(21_900);
    expect(room.itchLossRange[1]).toBeCloseTo(29_400);
  });

  it('开着但已经超出这一批上限', () => {
    expect(tqqqRoom(OPEN, metrics(12_000))!.overValue).toBeCloseTo(2_000);
  });
});
