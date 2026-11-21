// 读数的严重程度（0 平静 → 4 极端），用颜色让人一眼感到「平淡」还是「恐慌」。
// 分界和 TQQQ 分档一致：SPY 回撤 5/10/15/20%，VIX 20/30/36/45。
export type Severity = 0 | 1 | 2 | 3 | 4;

export const SEVERITY_LABEL: Record<Severity, string> = { 0: '平静', 1: '紧张', 2: '恐慌', 3: '深度恐慌', 4: '极端' };

/** 每一级的配色：chip = 读数格子底色，text = 数字颜色，tier = 档位格子（当前档用 solid） */
export const SEVERITY_STYLE: Record<Severity, { chip: string; text: string; tier: string; tierCurrent: string }> = {
  0: {
    chip: 'bg-surface-base/50',
    text: 'text-ink-primary',
    tier: 'bg-surface-base/60 text-ink-muted',
    tierCurrent: 'bg-surface-base text-ink-primary ring-2 ring-ink-muted',
  },
  1: {
    chip: 'bg-amber-400/15',
    text: 'text-amber-700 dark:text-amber-300',
    tier: 'bg-amber-400/15 text-amber-700/80 dark:text-amber-300/80',
    tierCurrent: 'bg-amber-400/40 text-amber-900 ring-2 ring-amber-500 dark:text-amber-100',
  },
  2: {
    chip: 'bg-orange-500/15',
    text: 'text-orange-700 dark:text-orange-300',
    tier: 'bg-orange-500/15 text-orange-700/80 dark:text-orange-300/80',
    tierCurrent: 'bg-orange-500/40 text-orange-950 ring-2 ring-orange-500 dark:text-orange-50',
  },
  3: {
    chip: 'bg-red-500/15',
    text: 'text-red-700 dark:text-red-300',
    tier: 'bg-red-500/15 text-red-700/80 dark:text-red-300/80',
    tierCurrent: 'bg-red-500/45 text-red-950 ring-2 ring-red-600 dark:text-red-50',
  },
  4: {
    chip: 'bg-red-800',
    text: 'text-white',
    tier: 'bg-red-800/25 text-red-900/80 dark:text-red-200/80',
    tierCurrent: 'bg-red-800 text-white ring-2 ring-red-900',
  },
};

export function spySeverity(drawdownPct: number): Severity {
  const depth = -drawdownPct;
  if (depth < 5) return 0;
  if (depth < 10) return 1;
  if (depth < 15) return 2;
  if (depth < 20) return 3;
  return 4;
}

export function vixSeverity(vix: number): Severity {
  if (vix < 20) return 0;
  if (vix < 30) return 1;
  if (vix < 36) return 2;
  if (vix < 45) return 3;
  return 4;
}

/** 200 日线：向上 = 平静；走下坡 = 深度（熊市风险，分档会降一档） */
export function trendSeverity(trendOk: boolean | undefined): { level: Severity; label: string } {
  return trendOk === false ? { level: 3, label: '下坡·熊市风险' } : { level: 0, label: '向上·正常' };
}

/** Beta 离上限多远：余量 > 0.1 宽松；0.1 以内接近；到了；超了 */
export function betaSeverity(beta: number, cap: number | null): { level: Severity; label: string } {
  if (cap === null) return { level: 0, label: '无上限' };
  if (beta >= cap + 0.005) return { level: 4, label: '超了' };
  if (beta >= cap - 0.005) return { level: 3, label: '到上限' };
  if (beta >= cap - 0.1) return { level: 2, label: '接近上限' };
  return { level: 0, label: '有余量' };
}
