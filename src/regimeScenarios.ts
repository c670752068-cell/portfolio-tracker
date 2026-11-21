// 牛市回调 vs 熊市：历史上「第一次进第 2 档（SPY 跌 ≥10% 且 VIX ≥ 30）」之后，又跌了多少。
// 数据由 scripts/tqqq-ladder-backtest.mjs 用 2000–2026 年 SPY / VIX / QQQ 日线算出（2026-11-21），
// TQQQ 用 QQQ 日收益 ×3 模拟。熊市 = 之后一年内 SPY 收盘离 52 周高点跌到 ≤ -20%。
// 样本各只有 6 次，只用来说明「如果是熊市会怎样」，不是预测。

export type Regime = 'bull' | 'bear';

export interface RegimeStat {
  count: number;
  episodes: string[];
  spyDdWorst: { median: number; worst: number };
  spyFurther: { median: number; worst: number };
  qqqFurther: { median: number; worst: number };
  tqqqFurther: { median: number; worst: number };
  sessionsToLowMedian: number;
  sessionsBackToEntryMedian: number | null;
}

export const REGIME_SCENARIOS: Record<Regime, RegimeStat> = {
  bull: {
    count: 6,
    episodes: ['2010-05-20', '2011-08-04', '2015-08-24', '2018-02-08', '2018-12-21', '2025-04-03'],
    spyDdWorst: { median: -18.7, worst: -19.3 },
    spyFurther: { median: -5.9, worst: -8.1 },
    qqqFurther: { median: -4.8, worst: -7.7 },
    tqqqFurther: { median: -17.9, worst: -26.9 },
    sessionsToLowMedian: 35.5,
    sessionsBackToEntryMedian: 40,
  },
  bear: {
    count: 6,
    episodes: ['2001-09-17', '2002-07-16', '2008-01-22', '2008-09-17', '2020-02-27', '2022-02-23'],
    spyDdWorst: { median: -33.9, worst: -51.5 },
    spyFurther: { median: -23.5, worst: -41.4 },
    qqqFurther: { median: -25.9, worst: -42.0 },
    tqqqFurther: { median: -71.2, worst: -87.0 },
    sessionsToLowMedian: 139,
    sessionsBackToEntryMedian: 279,
  },
};

/** 1990 年以来熊市（收盘跌 ≥20%）的下跌段合计约 1,761 天：2000–02 929 天、2007–09 517 天、2020 33 天、2022 282 天，约占 36 年的 13%。 */
export const BEAR_SHARE_NOTE = '1990 年以来，熊市的下跌段加起来不到 5 年，约占 13% 的时间——牛长熊短。';

export interface ScenarioLine {
  label: string;
  /** 现价 */
  now: number | null;
  /** 中位情况的价格 / 最坏情况的价格 */
  median: number | null;
  worst: number | null;
  medianPct: number;
  worstPct: number;
}

export interface ScenarioResult {
  regime: Regime;
  stat: RegimeStat;
  lines: ScenarioLine[];
  /** 现有 TQQQ 正股会再亏多少（正数 = 亏损额）：中位 / 最坏 */
  tqqqLoss: [number, number];
  /** 现有 QQQM 会再亏多少 */
  qqqmLoss: [number, number];
  /** 如果把这一档剩下的额度买成 TQQQ，会再亏多少 */
  roomLoss: [number, number];
  /** 同样的钱买 QQQM 会亏多少 */
  roomAsQqqmLoss: [number, number];
}

export function regimeScenario(regime: Regime, input: {
  spy: number | null; qqqm: number | null; tqqq: number | null;
  tqqqHeld: number; qqqmHeld: number; roomValue: number;
}): ScenarioResult {
  const stat = REGIME_SCENARIOS[regime];
  const line = (label: string, now: number | null, change: { median: number; worst: number }): ScenarioLine => ({
    label, now,
    median: now === null ? null : now * (1 + change.median / 100),
    worst: now === null ? null : now * (1 + change.worst / 100),
    medianPct: change.median, worstPct: change.worst,
  });
  const loss = (value: number, change: { median: number; worst: number }): [number, number] =>
    [Math.max(0, -value * change.median / 100), Math.max(0, -value * change.worst / 100)];
  return {
    regime,
    stat,
    lines: [
      line('SPY', input.spy, stat.spyFurther),
      line('QQQM', input.qqqm, stat.qqqFurther),
      line('TQQQ', input.tqqq, stat.tqqqFurther),
    ],
    tqqqLoss: loss(input.tqqqHeld, stat.tqqqFurther),
    qqqmLoss: loss(input.qqqmHeld, stat.qqqFurther),
    roomLoss: loss(input.roomValue, stat.tqqqFurther),
    roomAsQqqmLoss: loss(input.roomValue, stat.qqqFurther),
  };
}

const REGIME_KEY = 'portfolio-tracker:regime-view';

/** 用户上次选的牛/熊视角（每台设备各自记），读不到返回 null。 */
export function loadRegimeChoice(): Regime | null {
  try {
    const value = window.localStorage.getItem(REGIME_KEY);
    return value === 'bull' || value === 'bear' ? value : null;
  } catch {
    return null;
  }
}

export function saveRegimeChoice(regime: Regime | null): void {
  try {
    if (regime === null) window.localStorage.removeItem(REGIME_KEY);
    else window.localStorage.setItem(REGIME_KEY, regime);
  } catch {
    // 隐私模式等存不了就算了，只是记不住选择
  }
}
