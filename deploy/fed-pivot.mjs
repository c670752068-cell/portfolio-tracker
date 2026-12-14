// 转鸽进度的服务器版：规则和 src/fedWatch.ts 的 fedPivot 一样（只算阶段 + 衰退红灯），用来推手机。
//   只在美联储最近一次动利率是加息时看；2 年期 < 政策利率上限 + 25bp → 快转鸽；2 年期 < 政策利率上限 → 转鸽确认。
//   衰退红灯（和 recessionCheck 同口径）：萨姆规则 ≥ 0.5，或高收益债利差 ≥ 6%，或失业金申请比一年最低高 ≥ 30% 且萨姆规则 ≥ 0.3。

const lastOf = (rows) => (Array.isArray(rows) && rows.length ? rows[rows.length - 1] : null);

function valueAt(rows, date) {
  let found = null;
  for (const [d, v] of rows || []) {
    if (d <= date) found = v;
    else break;
  }
  return found;
}

function recessionRed(series) {
  const sahm = lastOf(series.SAHMREALTIME)?.[1] ?? null;
  const hy = lastOf(series.BAMLH0A0HYM2)?.[1] ?? null;
  const claims = series.ICSA || [];
  const avg4 = [];
  for (let i = 3; i < claims.length; i += 1) avg4.push((claims[i][1] + claims[i - 1][1] + claims[i - 2][1] + claims[i - 3][1]) / 4);
  const now = lastOf(avg4);
  const low = avg4.length ? Math.min(...avg4.slice(-52)) : null;
  const claimsRise = now !== null && low ? (now / low - 1) * 100 : null;
  return (sahm !== null && sahm >= 0.5) || (hy !== null && hy >= 6) || (claimsRise !== null && claimsRise >= 30 && (sahm ?? 0) >= 0.3);
}

export function fedPivotStage(series, { nearBp = 25 } = {}) {
  const row = lastOf(series?.DGS2);
  if (!row) return null;
  const [asOf, y2] = row;
  const upper = valueAt(series.DFEDTARU, asOf);
  if (upper === null) return null;
  const up = series.DFEDTARU || [];
  let lastMoveBp = null;
  for (let i = up.length - 1; i > 0; i -= 1) {
    if (up[i][1] !== up[i - 1][1]) { lastMoveBp = Math.round((up[i][1] - up[i - 1][1]) * 100); break; }
  }
  const stage = !(lastMoveBp > 0) ? 'off' : y2 < upper ? 'pivot' : y2 < upper + nearBp / 100 ? 'near' : 'hiking';
  return { stage, asOf, y2, upper, recession: recessionRed(series) };
}

/** 和上次比：进入「快转鸽」「转鸽确认」、或从这两步退回「还没转鸽」时各推一条；第一次运行只记状态 */
export function fedPivotEvents(previous, current) {
  if (!current) return { events: [], state: previous ?? null };
  const state = { stage: current.stage, asOf: current.asOf };
  if (!previous?.stage || previous.stage === current.stage) return { events: [], state };
  const p = (v) => `${v.toFixed(2)}%`;
  const make = (title, body, level) => ({ dedupe_key: `fed-pivot:${current.stage}:${current.asOf}`, title, body, level });
  const events = [];
  if (current.stage === 'near') {
    events.push(make('美联储：快转鸽了', `2 年期 ${p(current.y2)}，离政策利率上限 ${p(current.upper)} 不到 25bp。准备好要买的指数和分批计划，等 2 年期跌破 ${p(current.upper)} 确认。`, 'active'));
  } else if (current.stage === 'pivot') {
    events.push(current.recession
      ? make('美联储：转鸽了，但是衰退型', `2 年期 ${p(current.y2)} 跌破政策利率上限 ${p(current.upper)}，但衰退检查亮红灯。别当买点，等衰退检查转好。`, 'timeSensitive')
      : make('美联储：转鸽确认', `2 年期 ${p(current.y2)} 跌破政策利率上限 ${p(current.upper)}，市场开始押降息。历史上 5 次对 4 次：按阶梯分批买指数（QQQM / VOO）。`, 'timeSensitive'));
  } else if (current.stage === 'hiking' && (previous.stage === 'near' || previous.stage === 'pivot')) {
    events.push(make('美联储：转鸽取消', `2 年期回到 ${p(current.y2)}，又押加息了（政策利率上限 ${p(current.upper)}）。按聪明钱卡片的规则做。`, 'active'));
  }
  return { events, state };
}
