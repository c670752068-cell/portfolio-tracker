import { formatDisplayMoney } from '../displayCurrency';
import { ITCH_WORST_CASES, gateIsOpen, tqqqRoom, type TqqqGate } from '../tqqqGate';
import type { DisplayCurrency, ExchangeRates, PortfolioMetrics } from '../types';

/**
 * 总览最上面：TQQQ 能不能开仓。关着是红的，写清楚差哪个条件、手痒买满会亏多少；
 * 开着是绿的，写清楚这一批最多买到多少、还能买多少。只提醒，不下单。
 */
export function TqqqGateBanner({ gate, metrics, displayCurrency, rates }: {
  gate: TqqqGate | null;
  metrics: PortfolioMetrics | null;
  displayCurrency: DisplayCurrency;
  rates: ExchangeRates;
}) {
  const money = (value: number) => formatDisplayMoney(value, displayCurrency, rates);
  const room = tqqqRoom(gate, metrics);
  const open = gateIsOpen(gate);
  const conditions = gate?.conditions ?? [];
  const batches = gate?.config?.batches ?? 3;

  return (
    <section
      data-tqqq-gate={gate?.state ?? 'loading'}
      className={`rounded-2xl border border-l-4 p-3 text-sm leading-relaxed sm:p-4 ${open
        ? 'border-gain/40 border-l-gain bg-gain/10'
        : 'border-loss/40 border-l-loss bg-loss/10'}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className={`text-base font-bold sm:text-lg ${open ? 'text-gain' : 'text-loss'}`}>
          {open
            ? `🟢 TQQQ 允许开仓 · 第 ${gate!.batchesUnlocked}/${batches} 批`
            : gate === null ? '⏳ TQQQ 开仓闸门读取中…（读到之前按关闭处理）' : '🔒 TQQQ 禁止开仓'}
        </h2>
        {gate?.asOf && <span className="text-xs text-ink-muted tabular-nums">按 {gate.asOf} 收盘判定</span>}
      </div>

      {conditions.length > 0 && (
        <ul className="mt-2 grid gap-1 sm:grid-cols-3">
          {conditions.map((item) => (
            <li
              key={item.id}
              data-gate-condition={item.id}
              data-met={item.met}
              className="rounded-lg bg-surface-base/50 px-2 py-1.5 text-xs tabular-nums"
            >
              <span className={item.met ? 'text-gain' : 'text-loss'}>{item.met ? '✓' : '✗'}</span> {item.text}
            </li>
          ))}
        </ul>
      )}
      {gate?.state === 'unknown' && (
        <p className="mt-2 text-xs text-ink-secondary">{gate.reason || '闸门数据暂时取不到'}，按关闭处理。</p>
      )}

      {!open && gate?.preview?.wouldOpen && (
        <p className="mt-2 font-semibold text-trim">
          ⏳ 盘中已经满足（VIX {gate.preview.vix.toFixed(2)} · SPY {gate.preview.drawdownPct.toFixed(1)}%），但要等今天收盘确认——现在不要买。
        </p>
      )}

      {open && room && (
        <div className="mt-2 space-y-0.5 text-xs tabular-nums sm:text-sm">
          <p>
            这一批 TQQQ 正股最多到总资产 <strong>{room.allowedPct.toFixed(1)}%</strong>（{money(room.allowedValue)}）·
            现在 {room.heldPct.toFixed(1)}%（{money(room.heldValue)}）·{' '}
            {room.overValue > 0
              ? <strong className="text-loss">已超出 {money(room.overValue)}，不要再买</strong>
              : <strong>还能买 {money(room.roomValue)}</strong>}
          </p>
          <p className="text-ink-secondary">
            {gate!.nextBatchInSessions != null
              ? `下一批：闸门仍开着、再过 ${gate!.nextBatchInSessions} 个交易日才放开。`
              : '三批都已放开，这是上限。'}
            每天收盘后重新判定；闸门一关就停止买入。
          </p>
        </div>
      )}

      {!open && room && (
        <div className="mt-2 space-y-0.5 text-xs tabular-nums sm:text-sm">
          <p className="font-semibold text-loss">
            价格看起来再便宜也不买。只看 QQQ 跌了就抄 TQQQ，历史上之后又跌了{' '}
            {ITCH_WORST_CASES.map((item) => `${Math.round(item.drawdown * 100)}%（${item.when}）`).join('、')}。
          </p>
          <p className="text-ink-secondary">
            如果现在手痒买满上限 {money(room.itchBuyValue)}，按这两次的情况会亏 {money(room.itchLossRange[0])}～{money(room.itchLossRange[1])}。
            {room.heldValue > 0 && ` 现有 TQQQ 正股 ${money(room.heldValue)}（${room.heldPct.toFixed(1)}%）可以拿着，但闸门关闭期间不能再加。`}
          </p>
        </div>
      )}
    </section>
  );
}
