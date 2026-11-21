import { describe, expect, it, vi } from 'vitest';
import { emptyAlertLog } from './alert-log.mjs';
import { realtimeDefaults } from './realtime-push.mjs';
import { estimatedZFromPrice, feedStateReading, intradayZPreview, monitorSymbols, nearBreakoutReading, runRealtimeTick, sessionZReading } from './realtime-monitor.mjs';

const base = {
  now: new Date('2026-10-17T01:30:00.000Z'), // 美东 21:30 → 夜盘
  session: 'overnight',
  qqqPreviousHigh: 759.66,
  qqqPeakDate: '2026-10-15',
  cnnScore: 18,
  previousCnnScore: 28,
  quotes: {
    QQQ: { price: 712.3, previousClose: 721.53, changePercent: -0.0128, session: 'overnight' },
    VIX: { price: 21.96, previousClose: 16.46, changePercent: 0.334, session: 'overnight' },
  },
  intradayZ: {},
  sellLines: {},
  heldSymbols: [],
  settings: realtimeDefaults(),
};

describe('实时监控的一次轮询', () => {
  it('夜盘 QQQ -6.2%：写回撤、VIX 飙升、CNN 恐慌和共振，默认不推送', async () => {
    const dispatch = vi.fn();
    const result = await runRealtimeTick({ ...base, store: emptyAlertLog(), dispatch });

    const texts = result.alerts.map((item) => item.text);
    expect(texts.some((text) => text.includes('[夜盘]') && text.includes('本轮首次跌破 -5%'))).toBe(true);
    expect(texts.some((text) => text.includes('VIX') && text.includes('波动率飙升'))).toBe(true);
    expect(texts.some((text) => text.includes('CNN 恐惧贪婪 18'))).toBe(true);
    expect(texts.some((text) => text.includes('多指标共振'))).toBe(true);
    // 默认全部关闭：只写日志，不推送
    expect(dispatch).not.toHaveBeenCalled();
    expect(result.store.alerts.every((item) => item.pushed === false)).toBe(true);
  });

  it('QQQ 回撤和共振后面附上 TQQQ 闸门状态，VIX 提醒不附', async () => {
    const note = 'TQQQ 闸门：关（VIX 收盘未到）· 不开仓';
    const result = await runRealtimeTick({ ...base, store: emptyAlertLog(), dispatch: vi.fn(), tqqqGateNote: note });
    const qqq = result.alerts.filter((item) => item.symbol === 'QQQ');
    expect(qqq.length).toBeGreaterThan(0);
    expect(qqq.every((item) => item.text.endsWith(` · ${note}`))).toBe(true);
    expect(result.alerts.filter((item) => item.symbol === 'VIX').every((item) => !item.text.includes('闸门'))).toBe(true);
  });

  it('同一轮再跑一次不会重复写', async () => {
    const first = await runRealtimeTick({ ...base, store: emptyAlertLog(), dispatch: vi.fn() });
    const second = await runRealtimeTick({ ...base, store: first.store, dispatch: vi.fn() });

    expect(second.alerts).toEqual([]);
    expect(second.store.alerts).toHaveLength(first.store.alerts.length);
  });

  it('开关打开后重要提醒连发 3 条，试运行模式不真发', async () => {
    const dispatch = vi.fn().mockResolvedValue({ status: 'sent' });
    const settings = { ...realtimeDefaults(), enabled: true, qqqDrawdown: true, vix: true, cnn: true, resonance: true };

    const dry = await runRealtimeTick({ ...base, store: emptyAlertLog(), settings, dispatch, dryRun: true });
    expect(dispatch).not.toHaveBeenCalled();
    expect(dry.dryRunPushes.filter((item) => item.level === 'important').length).toBeGreaterThan(0);
    expect(dry.dryRunPushes.find((item) => item.level === 'important')!.repeat).toBe(3);
    expect(dry.store.alerts.every((item) => item.text.includes('[测试]'))).toBe(true);

    const real = await runRealtimeTick({ ...base, store: emptyAlertLog(), settings, dispatch });
    expect(dispatch).toHaveBeenCalled();
    const titles = dispatch.mock.calls.map((call) => call[0].title);
    expect(titles.some((title: string) => title.includes('重要 1/3'))).toBe(true);
    expect(titles.some((title: string) => title.includes('重要 3/3'))).toBe(true);
    expect(real.store.alerts.some((item) => item.pushed === true)).toBe(true);
  });

  it('免打扰期间只记日志，重要的排进汇总', async () => {
    const dispatch = vi.fn().mockResolvedValue({ status: 'quiet_hours' });
    const settings = { ...realtimeDefaults(), enabled: true, qqqDrawdown: true };
    const result = await runRealtimeTick({ ...base, store: emptyAlertLog(), settings, dispatch, quiet: true });

    expect(dispatch).not.toHaveBeenCalled();
    expect(result.quietQueue.length).toBeGreaterThan(0);
    expect(result.store.alerts.some((item) => item.push_state === 'quiet_hours')).toBe(true);
  });

  it('盘中 Z 从 -0.75 到 -1.01 写一行「跌得更深」', async () => {
    const result = await runRealtimeTick({
      ...base,
      session: 'regular',
      intradayZ: { TSLA: { previousZ: -0.75, currentZ: -1.01, price: 353.14 } },
      store: emptyAlertLog(),
      dispatch: vi.fn(),
    });

    expect(result.alerts.some((item) => item.text.includes('TSLA') && item.text.includes('跌得更深'))).toBe(true);
  });

  it('现金类 ETF（SGOV）稳步上涨不报盘中 Z，其他标的照常', async () => {
    const result = await runRealtimeTick({
      ...base,
      session: 'regular',
      intradayZ: {
        SGOV: { previousZ: 1.4, currentZ: 1.5, price: 100.67 },
        TSLA: { previousZ: -0.75, currentZ: -1.01, price: 353.14 },
      },
      store: emptyAlertLog(),
      dispatch: vi.fn(),
    });

    expect(result.alerts.filter((item) => item.symbol === 'SGOV')).toEqual([]);
    expect(result.alerts.some((item) => item.symbol === 'TSLA' && item.category === 'zscore')).toBe(true);
  });

  it('实时价格到卖出线写一行重要提醒', async () => {
    const result = await runRealtimeTick({
      ...base,
      session: 'post',
      quotes: { ...base.quotes, AVGO: { price: 447.1, previousClose: 441, changePercent: 0.014, session: 'post' } },
      sellLines: { AVGO: { trigger: 446.56, reference: 447.1, label: '正股分批' } },
      heldSymbols: ['AVGO'],
      store: emptyAlertLog(),
      dispatch: vi.fn(),
    });

    const hit = result.alerts.find((item) => item.kind === 'sell_line');
    expect(hit).toMatchObject({ level: 'important', symbol: 'AVGO' });
    expect(hit!.text).toContain('卖出线');
  });

  it('监控范围 = QQQ + VIX + 持仓 + 决策标的，有上限', () => {
    const symbols = monitorSymbols({
      held: ['AVGO', 'TSLA'],
      decision: Array.from({ length: 50 }, (_, index) => `S${index}`),
    });

    expect(symbols[0]).toBe('QQQ');
    expect(symbols).toContain('VIX');
    expect(symbols).toContain('AVGO');
    expect(symbols.length).toBeLessThanOrEqual(24);
    expect(new Set(symbols).size).toBe(symbols.length);
  });
});

describe('数据源中断提醒', () => {
  const lastOkAt = Date.parse('2026-10-16T18:00:00.000Z');

  it('断超过 10 分钟报一条 ❗，并说明实时提醒暂停', () => {
    const reading = feedStateReading({ lastOkAt, now: new Date('2026-10-16T18:12:00.000Z') });

    expect(reading).toMatchObject({ key: 'realtime-feed', state: 'triggered', category: 'system', icon: '❗' });
    expect(reading!.text).toContain('12 分钟');
    expect(reading!.text).toContain('实时提醒暂停');
  });

  it('没断或刚断几分钟都算正常', () => {
    expect(feedStateReading({ lastOkAt, now: new Date('2026-10-16T18:05:00.000Z') })!.state).toBe('normal');
    expect(feedStateReading({ lastOkAt, now: new Date('2026-10-16T18:00:30.000Z') })!.state).toBe('normal');
  });

  it('恢复后的那条写清楚断了多久', () => {
    const reading = feedStateReading({ lastOkAt: Date.parse('2026-10-16T18:20:00.000Z'), now: new Date('2026-10-16T18:20:05.000Z'), outageMinutes: 14 });

    expect(reading).toMatchObject({ state: 'normal', icon: '✅' });
    expect(reading!.text).toContain('恢复');
  });

  it('还没成功取过价时不报警', () => {
    expect(feedStateReading({ lastOkAt: null, now: new Date('2026-10-16T18:12:00.000Z') })).toBeNull();
  });
});

describe('实时卖出线必须过合理性校验', () => {
  const sellBase = {
    ...base,
    session: 'regular',
    now: new Date('2026-10-16T17:54:38.479Z'),
    quotes: { TSLA: { price: 353.18, previousClose: 362.44, changePercent: -0.0256 } },
  };

  it('卖出线低于现价一半时一条都不写（TSLA $31.41 回放）', async () => {
    const result = await runRealtimeTick({
      ...sellBase,
      store: emptyAlertLog(),
      sellLines: { TSLA: { trigger: 31.41, reference: 353.18, label: '开始降风险' } },
    });
    expect(result.alerts.filter((alert) => alert.kind === 'sell_line')).toEqual([]);
  });

  it('没有基准价时跳过，不拿来提醒', async () => {
    const result = await runRealtimeTick({
      ...sellBase,
      store: emptyAlertLog(),
      sellLines: { TSLA: { trigger: 31.41, reference: null, label: '开始降风险' } },
    });
    expect(result.alerts.filter((alert) => alert.kind === 'sell_line')).toEqual([]);
  });

  it('合理的卖出线照常提醒', async () => {
    const result = await runRealtimeTick({
      ...sellBase,
      store: emptyAlertLog(),
      sellLines: { TSLA: { trigger: 350, reference: 353.18, label: '开始降风险' } },
    });
    const line = result.alerts.find((alert) => alert.kind === 'sell_line');
    expect(line?.text).toBe('[盘中] TSLA $353.18 ≥ 卖出线 $350.00 · 开始降风险');
  });
});

describe('盘中 Z 用决策页「盘中预览」同一口径', () => {
  const dashboard = (series: unknown[]) => ({ dashboard: { band_sigma: 1.5, series } });

  it('取未收盘那根的 zscore200 当现值，最后一根完整收盘当起点', () => {
    const reading = intradayZPreview(dashboard([
      { date: '2026-10-15', close: 362.44, zscore200: -0.749115, is_partial: false },
      { date: '2026-10-16', close: 353.14, zscore200: -1.0122, is_partial: true },
    ]));
    expect(reading).toEqual({ previousZ: -0.749115, currentZ: -1.0122, price: 353.14, date: '2026-10-16', lowerBand: null });
  });

  it('带上通道下沿：优先用 band200，没有就用 ma200 − 1.5σ', () => {
    expect(intradayZPreview(dashboard([
      { date: '2026-10-15', close: 362.44, zscore200: -0.7, is_partial: false },
      { date: '2026-10-16', close: 353.14, zscore200: -1.0, band200: [320.5, 420.5], is_partial: true },
    ]))?.lowerBand).toBe(320.5);
    expect(intradayZPreview(dashboard([
      { date: '2026-10-15', close: 362.44, zscore200: -0.7, is_partial: false },
      { date: '2026-10-16', close: 353.14, zscore200: -1.0, ma200: 370, std200: 20, is_partial: true },
    ]))?.lowerBand).toBe(340);
  });

  it('没有盘中日线时返回 null，不拿收盘价当盘中价', () => {
    expect(intradayZPreview(dashboard([
      { date: '2026-10-16', close: 354.72, zscore200: -0.963323, is_partial: false },
    ]))).toBeNull();
    expect(intradayZPreview(null)).toBeNull();
  });

  it('TSLA 从 -0.75 跌到 -1.01 时写一行「跌得更深」，再跑一次不重复', async () => {
    const reading = intradayZPreview(dashboard([
      { date: '2026-10-15', close: 362.44, zscore200: -0.749115, is_partial: false },
      { date: '2026-10-16', close: 353.14, zscore200: -1.0122, is_partial: true },
    ]));
    const first = await runRealtimeTick({
      ...base, session: 'regular', now: new Date('2026-10-16T17:54:38.479Z'),
      store: emptyAlertLog(), quotes: {}, intradayZ: { TSLA: reading },
    });
    const crossed = first.alerts.filter((alert) => alert.kind === 'z_cross');
    expect(crossed).toHaveLength(1);
    expect(crossed[0].text).toContain('TSLA');
    expect(crossed[0].text).toContain('Z -0.75 → -1.01');
    expect(crossed[0].text).toContain('跌得更深');

    const second = await runRealtimeTick({
      ...base, session: 'regular', now: new Date('2026-10-16T17:56:38.479Z'),
      store: first.store, quotes: {}, intradayZ: { TSLA: reading },
    });
    expect(second.alerts.filter((alert) => alert.kind === 'z_cross')).toEqual([]);
  });
});

describe('日志记下推送到底有没有发出去', () => {
  const pushBase = { ...base, session: 'regular', now: new Date('2026-10-16T17:54:38.479Z'), store: emptyAlertLog() };

  it('开关没开时写「未推送 · 实时提醒未开」的状态', async () => {
    const result = await runRealtimeTick({ ...pushBase });
    expect(result.entries[0].push_state).toBe('realtime_disabled');
  });

  it('免打扰期间写 quiet_hours', async () => {
    const result = await runRealtimeTick({
      ...pushBase,
      settings: { ...realtimeDefaults(), enabled: true, qqqDrawdown: true, vix: true, cnn: true },
      quiet: true,
    });
    expect(result.entries[0].push_state).toBe('quiet_hours');
  });

  it('真发出去时写 sent 和连发次数', async () => {
    const result = await runRealtimeTick({
      ...pushBase,
      settings: { ...realtimeDefaults(), enabled: true, qqqDrawdown: true, vix: true, cnn: true, importantRepeat: 3 },
      dispatch: async () => ({ status: 'sent' }),
    });
    const important = result.entries.find((entry) => entry.push_state === 'sent');
    expect(important?.push_repeat).toBe(3);
  });
});

describe('「到达开仓线」和「跌破 30」算同一个事件', () => {
  it('开仓线已经记过时，这一轮不再写「跌破 30」', async () => {
    const result = await runRealtimeTick({
      ...base, session: 'regular', now: new Date('2026-10-16T17:54:38.479Z'),
      store: emptyAlertLog(), quotes: {}, cnnScore: 28, previousCnnScore: null,
      cnnFloorReported: true,
    });
    expect(result.alerts.filter((alert) => alert.category === 'sentiment')).toEqual([]);
  });

  it('开仓线没记过时照常写一行', async () => {
    const result = await runRealtimeTick({
      ...base, session: 'regular', now: new Date('2026-10-16T17:54:38.479Z'),
      store: emptyAlertLog(), quotes: {}, cnnScore: 28, previousCnnScore: null,
    });
    expect(result.alerts.some((alert) => alert.text.includes('跌破 30'))).toBe(true);
  });
});

describe('休市日不重复记涨跌类提醒', () => {
  // 周五的行情：VIX 较昨收 +21%、QQQ -2.8%、AVL -7.8%，卖出线也到了
  const friday = {
    ...base,
    session: 'regular',
    now: new Date('2026-10-16T17:54:38Z'),
    cnnScore: 21,
    previousCnnScore: 28,
    quotes: {
      QQQ: { price: 707.87, previousClose: 728, changePercent: -0.028 },
      VIX: { price: 19.98, previousClose: 16.46, changePercent: 0.214 },
      AVL: { price: 31.26, previousClose: 33.9, changePercent: -0.078 },
    },
    heldSymbols: ['AVL'],
    sellLines: { AVL: { trigger: 31, reference: 31.26, label: '开始降风险' } },
  };

  it('周五先记一轮', async () => {
    const result = await runRealtimeTick({ ...friday, store: emptyAlertLog() });
    const kinds = result.alerts.map((alert) => alert.kind);
    expect(kinds).toContain('rise');
    expect(kinds).toContain('big_move');
    expect(kinds).toContain('drawdown');
    expect(kinds).toContain('sell_line');
  });

  it('周六、周日同一份行情一条都不再记', async () => {
    const first = await runRealtimeTick({ ...friday, store: emptyAlertLog() });

    const saturday = await runRealtimeTick({
      ...friday, session: 'closed', now: new Date('2026-10-17T04:10:24Z'), store: first.store,
    });
    const sunday = await runRealtimeTick({
      ...friday, session: 'closed', now: new Date('2026-10-18T16:00:00Z'), store: saturday.store,
    });

    expect(saturday.alerts).toEqual([]);
    expect(sunday.alerts).toEqual([]);
    expect(sunday.store.alerts.length).toBe(first.store.alerts.length);
  });

  it('周一有新的涨跌才重新记', async () => {
    const first = await runRealtimeTick({ ...friday, store: emptyAlertLog() });
    const monday = await runRealtimeTick({
      ...friday,
      session: 'regular',
      now: new Date('2026-10-19T14:00:00Z'),
      store: first.store,
    });

    expect(monday.alerts.map((alert) => alert.kind)).toContain('big_move');
  });

  it('休市日仍然检查 CNN', async () => {
    const result = await runRealtimeTick({
      ...friday,
      session: 'closed',
      now: new Date('2026-10-17T04:10:24Z'),
      store: emptyAlertLog(),
      cnnScore: 18,
      previousCnnScore: 28,
    });

    expect(result.alerts.length).toBeGreaterThan(0);
    expect([...new Set(result.alerts.map((alert) => alert.symbol))]).toEqual(['CNN']);
  });
});

describe('CNN 档位按状态穿越记', () => {
  const at = (overrides: Record<string, unknown> = {}) => ({
    ...base, session: 'regular', now: new Date('2026-10-16T17:54:38Z'), quotes: {}, ...overrides,
  });

  it('跌破一档记一次，继续待在下面不再记', async () => {
    const first = await runRealtimeTick(at({ store: emptyAlertLog(), cnnScore: 18, previousCnnScore: 28 }));
    expect(first.alerts.filter((alert) => alert.kind === 'tier')).toHaveLength(1);

    const second = await runRealtimeTick(at({
      store: first.store, cnnScore: 17, previousCnnScore: 18, now: new Date('2026-10-16T18:30:00Z'),
    }));
    expect(second.alerts.filter((alert) => alert.kind === 'tier')).toEqual([]);

    // 换一天日历日期也不会再记，因为状态没变
    const nextDay = await runRealtimeTick(at({
      store: second.store, cnnScore: 18, previousCnnScore: 17, now: new Date('2026-10-19T14:00:00Z'),
    }));
    expect(nextDay.alerts.filter((alert) => alert.kind === 'tier')).toEqual([]);
  });

  it('回到档位上方再跌回去，才重新记一次', async () => {
    const first = await runRealtimeTick(at({ store: emptyAlertLog(), cnnScore: 18, previousCnnScore: 28 }));
    const recovered = await runRealtimeTick(at({
      store: first.store, cnnScore: 33, previousCnnScore: 18, now: new Date('2026-10-19T14:00:00Z'),
    }));
    const dropped = await runRealtimeTick(at({
      store: recovered.store, cnnScore: 18, previousCnnScore: 33, now: new Date('2026-10-20T14:00:00Z'),
    }));

    expect(dropped.alerts.filter((alert) => alert.kind === 'tier')).toHaveLength(1);
  });
});

describe('同标的同类提醒的冷却时间', () => {
  const quiet = {
    ...base,
    session: 'regular' as const,
    now: new Date('2026-10-20T17:00:00.000Z'),
    quotes: {},
    cnnScore: null,
    previousCnnScore: null,
    qqqPreviousHigh: null,
    qqqPeakDate: null,
  };

  it('Z 穿档每一档都记，不受 60 分钟冷却限制（每档一天最多一次）', async () => {
    const first = await runRealtimeTick({
      ...quiet, store: emptyAlertLog(), dispatch: vi.fn(), cooldownMs: 3_600_000,
      intradayZ: { UDOW: { previousZ: 0.38, currentZ: 0.52, price: 67.41 } },
    });
    expect(first.store.alerts).toHaveLength(1);

    const second = await runRealtimeTick({
      ...quiet, now: new Date('2026-10-20T17:30:00.000Z'), store: first.store, dispatch: vi.fn(),
      cooldownMs: 3_600_000, intradayZ: { UDOW: { previousZ: 0.52, currentZ: 1.25, price: 68.9 } },
    });
    expect(second.store.alerts.map((item) => item.text)).toEqual([
      expect.stringContaining('Z 0.38 → 0.52'),
      expect.stringContaining('Z 0.52 → 1.25'),
      expect.stringContaining('Z 0.52 → 1.25'),
    ]);
  });

  it('60 分钟内同一标的同一类的其他提醒仍只写一条', async () => {
    const first = await runRealtimeTick({
      ...quiet, store: emptyAlertLog(), dispatch: vi.fn(), cooldownMs: 3_600_000,
      intradayZ: { UDOW: { previousZ: 0.38, currentZ: 0.52, price: 67.41 } },
    });
    const near = await runRealtimeTick({
      ...quiet, now: new Date('2026-10-20T17:30:00.000Z'), store: first.store, dispatch: vi.fn(),
      cooldownMs: 3_600_000, nearBreakout: { UDOW: { streak: 20, previousZ: -0.3, currentZ: -0.05, price: 67 } },
    });
    expect(near.alerts.map((item) => item.kind)).toEqual(['near_breakout']);
    expect(near.store.alerts).toHaveLength(1);
  });

  it('+1.2 / +1.3 / -0.5 只进日志：日志默认就显示，开了盘中 Z 推送也不推手机', async () => {
    const dispatch = vi.fn(async () => ({ status: 'sent' }));
    const result = await runRealtimeTick({
      ...quiet, store: emptyAlertLog(), dispatch,
      settings: { ...realtimeDefaults(), enabled: true, intradayZ: true },
      intradayZ: {
        NVDA: { previousZ: 0.95, currentZ: 1.35, price: 220 },
        GDX: { previousZ: -0.45, currentZ: -0.53, price: 85.66 },
      },
    });

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0][0].body).toContain('Z 0.95 → 1.35');
    const rows = result.store.alerts.map((item) => [item.text.slice(0, 30), item.push_state, item.indicators?.level]);
    expect(rows).toEqual([
      [expect.stringContaining('NVDA'), 'sent', 2],
      [expect.stringContaining('NVDA'), 'log_only', 2],
      [expect.stringContaining('NVDA'), 'log_only', 2],
      [expect.stringContaining('GDX'), 'log_only', 2],
    ]);
  });

  it('过了冷却时间照常记', async () => {
    const first = await runRealtimeTick({
      ...quiet, store: emptyAlertLog(), dispatch: vi.fn(), cooldownMs: 3_600_000,
      intradayZ: { UDOW: { previousZ: 0.38, currentZ: 0.52, price: 67.41 } },
    });
    const later = await runRealtimeTick({
      ...quiet, now: new Date('2026-10-20T18:05:00.000Z'), store: first.store, dispatch: vi.fn(),
      cooldownMs: 3_600_000, intradayZ: { UDOW: { previousZ: 0.52, currentZ: 1.04, price: 68.9 } },
    });
    expect(later.store.alerts).toHaveLength(2);
  });

  it('不设冷却时间时行为和以前一样', async () => {
    const first = await runRealtimeTick({
      ...quiet, store: emptyAlertLog(), dispatch: vi.fn(),
      intradayZ: { UDOW: { previousZ: 0.38, currentZ: 0.52, price: 67.41 } },
    });
    const second = await runRealtimeTick({
      ...quiet, now: new Date('2026-10-20T17:30:00.000Z'), store: first.store, dispatch: vi.fn(),
      intradayZ: { UDOW: { previousZ: 0.52, currentZ: 1.04, price: 68.9 } },
    });
    expect(second.store.alerts).toHaveLength(2);
  });
});

describe('盘中 Z 只在常规时段判定', () => {
  // 线上实证：盘中 Z 读的是缓存里的日线仪表盘，缓存只在常规时段刷新。
  // 到了第二天盘前，缓存里「未收盘的那根」还是昨天的，于是把昨天的穿越又报了一遍
  // ——2026-10-20 盘前 AMZN 报「Z 0.35 → 0.94」，其实是 10-16 → 10-19 两根完整收盘。
  const reading = { UDOW: { previousZ: 0.38, currentZ: 1.04, price: 67.41 } };

  it('常规时段照常判定', async () => {
    const result = await runRealtimeTick({
      ...base, session: 'regular', now: new Date('2026-10-20T17:00:00.000Z'),
      store: emptyAlertLog(), dispatch: vi.fn(), quotes: {}, cnnScore: null, previousCnnScore: null,
      qqqPreviousHigh: null, qqqPeakDate: null, intradayZ: reading,
    });

    expect(result.alerts.filter((item) => item.category === 'zscore')).toHaveLength(2);
  });

  it.each([['pre', '[盘前]'], ['post', '[盘后]']] as const)('%s 也判定 Z（读数由网关按现价估算）', async (session, label) => {
    const result = await runRealtimeTick({
      ...base, session, now: new Date('2026-10-20T11:00:00.000Z'),
      store: emptyAlertLog(), dispatch: vi.fn(), quotes: {}, cnnScore: null, previousCnnScore: null,
      qqqPreviousHigh: null, qqqPeakDate: null, intradayZ: reading,
    });

    const zscore = result.alerts.filter((item) => item.category === 'zscore');
    expect(zscore).toHaveLength(2);
    expect(zscore.every((item) => item.text.startsWith(label))).toBe(true);
  });
});

describe('接近露头接进实时监控', () => {
  const dashboard = (zs: Array<number | null>, partial: number | null, price = 335.2) => ({
    dashboard: {
      series: [
        ...zs.map((z, index) => ({ date: `2026-09-${String(index + 1).padStart(2, '0')}`, close: price, zscore200: z, is_partial: false })),
        ...(partial === null ? [] : [{ date: '2026-10-21', close: price, zscore200: partial, is_partial: true }]),
      ],
    },
  });
  const negatives = Array.from({ length: 35 }, () => -0.3);

  it('盘中：从日线仪表盘算出连续天数和现在的 Z', () => {
    const reading = nearBreakoutReading(dashboard(negatives, -0.09));

    expect(reading).toMatchObject({ streak: 35, currentZ: -0.09, previousZ: -0.3, price: 335.2 });
  });

  it('收盘确认：用最后一根完整收盘，连续天数不含它自己', () => {
    const reading = nearBreakoutReading(dashboard([...negatives, -0.09], null), { confirmation: true });

    expect(reading).toMatchObject({ streak: 35, currentZ: -0.09, previousZ: -0.3 });
  });

  it('没有未收盘那根时，盘中读数为空', () => {
    expect(nearBreakoutReading(dashboard(negatives, null))).toBeNull();
  });

  it('常规时段按读数写一条提醒，并记下状态', async () => {
    const quiet = {
      ...base, session: 'regular' as const, now: new Date('2026-10-21T17:00:00.000Z'),
      quotes: {}, cnnScore: null, previousCnnScore: null, qqqPreviousHigh: null, qqqPeakDate: null,
      intradayZ: {},
    };
    const result = await runRealtimeTick({
      ...quiet, store: emptyAlertLog(), dispatch: vi.fn(),
      nearBreakout: { GOOG: { streak: 35, currentZ: -0.09, previousZ: -0.12, price: 335.2 } },
    });

    expect(result.alerts.filter((item) => item.kind === 'near_breakout')).toHaveLength(1);
    expect(result.alerts[0].text).toContain('接近向上露头（之前 35 天在 0 以下）');
    expect(result.store.states['near-breakout:GOOG']).toBe('fired');
  });

  it('同一轮不会再报第二次；Z 跌回 -0.5 以下之后重置', async () => {
    const quiet = {
      ...base, session: 'regular' as const, now: new Date('2026-10-21T17:00:00.000Z'),
      quotes: {}, cnnScore: null, previousCnnScore: null, qqqPreviousHigh: null, qqqPeakDate: null,
      intradayZ: {},
    };
    const first = await runRealtimeTick({
      ...quiet, store: emptyAlertLog(), dispatch: vi.fn(),
      nearBreakout: { WMT: { streak: 20, currentZ: -0.058, previousZ: -0.2, price: 100 } },
    });
    expect(first.alerts).toHaveLength(1);

    const again = await runRealtimeTick({
      ...quiet, now: new Date('2026-10-21T17:05:00.000Z'), store: first.store, dispatch: vi.fn(),
      nearBreakout: { WMT: { streak: 20, currentZ: -0.05, previousZ: -0.058, price: 100 } },
    });
    expect(again.alerts.filter((item) => item.kind === 'near_breakout')).toEqual([]);

    const reset = await runRealtimeTick({
      ...quiet, now: new Date('2026-10-21T18:00:00.000Z'), store: again.store, dispatch: vi.fn(),
      nearBreakout: { WMT: { streak: 20, currentZ: -0.62, previousZ: -0.05, price: 100 } },
    });
    expect(reset.store.states['near-breakout:WMT']).toBeUndefined();
  });
});

describe('各时段的 Z 读数（网关喂给监控）', () => {
  const series = [
    { date: '2026-10-16', close: 253.5, ma200: 250, std200: 10, zscore200: 0.35, is_partial: false },
    // 缓存是 10-19 盘中取的，收盘后没刷新，这根还标着「未收盘」
    { date: '2026-10-19', close: 260.4, ma200: 251, std200: 10, zscore200: 0.94, is_partial: true },
  ];
  const dashboard = { dashboard: { series } };
  const live = { price: 260.4, stale: false };

  it('盘前：基准用上一个交易日那根，缓存里还标着未收盘也不再把昨天的涨跌重放一遍', () => {
    // 2026-10-20 08:00 美东，盘前
    const reading = sessionZReading('pre', dashboard, live, new Date('2026-10-20T12:00:00.000Z'));
    expect(reading).toMatchObject({ previousZ: 0.94, basis_date: '2026-10-19', estimated: true });
    expect(reading!.currentZ).toBeCloseTo(0.94, 2);
  });

  it('盘后：当天 16:00 以后，当天那根就是基准', () => {
    // 2026-10-19 17:00 美东，盘后
    const reading = sessionZReading('post', dashboard, { price: 265.4 }, new Date('2026-10-19T21:00:00.000Z'));
    expect(reading).toMatchObject({ previousZ: 0.94, basis_date: '2026-10-19' });
    expect(reading!.currentZ).toBeCloseTo(1.44, 2);
  });

  it('常规时段用盘中预览那根未收盘日线；报价过期或休市不给读数', () => {
    expect(sessionZReading('regular', dashboard, live, new Date('2026-10-19T17:00:00.000Z')))
      .toMatchObject({ previousZ: 0.35, currentZ: 0.94 });
    expect(sessionZReading('pre', dashboard, { price: 260.4, stale: true }, new Date('2026-10-20T12:00:00.000Z'))).toBeNull();
    expect(sessionZReading('post', dashboard, undefined, new Date('2026-10-19T21:00:00.000Z'))).toBeNull();
    expect(sessionZReading('closed', dashboard, live, new Date('2026-10-18T12:00:00.000Z'))).toBeNull();
  });
});

describe('夜盘的 Z 预估', () => {
  const dashboard = {
    dashboard: {
      series: [
        { date: '2026-10-20', close: 700, ma200: 650, std200: 40, zscore200: 1.25, is_partial: false },
        { date: '2026-10-21', close: 717.63, ma200: 652, std200: 40, zscore200: 1.64, is_partial: false },
      ],
    },
  };

  it('用现价和最后一根完整收盘的均值/标准差估一个 Z', () => {
    const reading = estimatedZFromPrice(dashboard, 725.2);

    // (725.2 - 652) / 40 = 1.83
    expect(reading).toMatchObject({ previousZ: 1.64, price: 725.2, basis_date: '2026-10-21' });
    expect(reading!.currentZ).toBeCloseTo(1.83, 2);
  });

  it('缺均值或标准差就算不出来，不瞎估', () => {
    expect(estimatedZFromPrice({ dashboard: { series: [{ date: 'x', close: 1, is_partial: false }] } }, 10)).toBeNull();
    expect(estimatedZFromPrice(dashboard, null)).toBeNull();
    expect(estimatedZFromPrice(null, 10)).toBeNull();
  });

  it('标准差为 0 时不算，免得除出无穷大', () => {
    const flat = { dashboard: { series: [{ date: 'x', close: 1, ma200: 1, std200: 0, zscore200: 0, is_partial: false }] } };
    expect(estimatedZFromPrice(flat, 10)).toBeNull();
  });

  it('夜盘照常判定盘中 Z（读数由网关按现价估算）', async () => {
    const result = await runRealtimeTick({
      ...base, session: 'overnight', now: new Date('2026-10-22T05:00:00.000Z'),
      store: emptyAlertLog(), dispatch: vi.fn(), quotes: {}, cnnScore: null, previousCnnScore: null,
      qqqPreviousHigh: null, qqqPeakDate: null,
      intradayZ: { TQQQ: { previousZ: 0.95, currentZ: 1.06, price: 72.61 } },
    });

    expect(result.alerts.filter((item) => item.category === 'zscore')).toHaveLength(1);
    expect(result.alerts[0].text).toContain('[夜盘]');
  });
});

