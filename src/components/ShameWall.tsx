// 耻辱柱：亏损 ≥10% 的买入挂在这里，时不时回来看一眼。数据由服务器算（deploy/shame-wall.mjs）。
import { formatDisplayMoney } from '../displayCurrency';
import { SEVERITY_STYLE, type Severity } from '../marketSeverity';
import { useShameWall, type ShameEntry, type ShameWallData } from '../shameWall';
import type { DisplayCurrency, ExchangeRates } from '../types';

const TIER_NAMES = ['卖出档', '回调', '恐慌', '深度', '极端'];

function ShameEntryCard({ entry, money }: { entry: ShameEntry; money: (value: number) => string }) {
  const sold = entry.status === 'sold';
  return (
    <li data-shame-entry={entry.label} data-shame-status={entry.status} className={`rounded-2xl border bg-surface-raised p-3 ${sold ? 'border-loss/50' : 'border-neutral/50'}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-semibold text-ink-primary">{entry.label}</p>
          <span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${sold ? 'bg-loss text-white' : 'bg-trim/15 text-trim'}`}>
            {sold ? `已卖出${entry.soldAt ? ` ${entry.soldAt.slice(5)}` : ''} · 确认亏损` : '还拿着'}
          </span>
        </div>
        <div className="shrink-0 text-right tabular-nums">
          {entry.pnl === null || entry.pnlPct === null ? (
            <>
              <p className="text-base font-bold text-loss" data-shame-pending>卖价待补</p>
              <p className="text-xs text-ink-muted">成本 {money(entry.cost)}</p>
            </>
          ) : (
            <>
              <p className="text-xl font-bold text-loss">{entry.pnlPct.toFixed(1)}%</p>
              <p className="text-sm font-semibold text-loss">{money(entry.pnl)}</p>
            </>
          )}
        </div>
      </div>
      {entry.pricePending && <p className="mt-1.5 text-xs font-semibold text-trim">去「决策日志」补上卖出价，就能算出亏多少</p>}
      {entry.lesson && <p className="mt-1.5 text-xs font-semibold text-loss" data-shame-lesson>{entry.lesson}</p>}
      {entry.buys.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-1 text-[10px] tabular-nums">
          {entry.buys.slice(0, 6).map((buy, index) => {
            const level = (buy.tier === null ? 0 : Math.min(4, Math.max(0, buy.tier))) as Severity;
            return (
              <li key={`${buy.date}-${index}`} className={`rounded-md px-1.5 py-0.5 ${SEVERITY_STYLE[level].chip} ${SEVERITY_STYLE[level].text}`}>
                {buy.date?.slice(5) ?? '—'} 买 · {buy.tier === null ? '档位未知' : `第${buy.tier}档${TIER_NAMES[buy.tier] ?? ''}`}{buy.vix !== null ? ` · VIX ${buy.vix.toFixed(0)}` : ''}
              </li>
            );
          })}
          {entry.buys.length > 6 && <li className="px-1 py-0.5 text-ink-muted">另 {entry.buys.length - 6} 笔</li>}
        </ul>
      )}
    </li>
  );
}

/**
 * 确认卖出 = 确认亏损（2026-11-24 用户要求）：已卖的置顶、按亏损金额从大到小（服务器排好）；
 * 还拿着的在下面。
 */
export function ShameWallView({ wall, loading = false, error = '', displayCurrency, rates }: {
  wall: ShameWallData | null;
  loading?: boolean;
  error?: string;
  displayCurrency: DisplayCurrency;
  rates: ExchangeRates;
}) {
  const money = (value: number) => formatDisplayMoney(value, displayCurrency, rates);
  if (loading) return <p className="rounded-2xl bg-surface-raised p-4 text-center text-sm text-ink-muted">耻辱柱加载中…</p>;
  if (!wall) return <p className="rounded-2xl bg-surface-raised p-4 text-center text-sm text-ink-muted">耻辱柱{error || '暂时取不到'}</p>;
  const sold = wall.entries.filter((entry) => entry.status === 'sold');
  const held = wall.entries.filter((entry) => entry.status === 'held');
  const pending = sold.filter((entry) => entry.pnl === null).length;
  const soldText = pending === sold.length && pending > 0
    ? '卖价待补'
    : `${money(wall.soldLoss ?? 0)}${pending > 0 ? ` + ${pending} 笔待补` : ''}`;
  return (
    <section data-shame-wall className="space-y-2">
      <div className="rounded-2xl border border-loss/30 bg-loss/10 p-3 md:p-4">
        <p className="text-xs text-ink-secondary">耻辱柱 · 亏损 ≥ {wall.minLossPct}% 的买入</p>
        <p className="mt-0.5 text-2xl font-bold text-loss tabular-nums" data-shame-total>{money(wall.totalLoss)}</p>
        <p className="text-xs text-ink-secondary tabular-nums">
          已卖确认亏 <b className="text-loss" data-shame-sold-total>{soldText}</b>（{sold.length} 笔）
          · 还拿着浮亏 <b className="text-loss">{money(wall.heldLoss ?? 0)}</b>（{held.length} 笔）
        </p>
      </div>
      {wall.entries.length === 0 && <p className="rounded-2xl bg-surface-raised p-4 text-center text-sm text-ink-muted">现在没有亏损 ≥ {wall.minLossPct}% 的买入。</p>}
      {sold.length > 0 && (
        <>
          <h3 className="px-1 pt-1 text-xs font-bold text-loss" data-shame-group="sold">📌 已卖出 · 确认亏损（按亏损金额）</h3>
          <ol className="space-y-2">{sold.map((entry) => <ShameEntryCard key={entry.key} entry={entry} money={money} />)}</ol>
        </>
      )}
      {held.length > 0 && (
        <>
          <h3 className="px-1 pt-1 text-xs font-bold text-ink-secondary" data-shame-group="held">还拿着（按亏损幅度）</h3>
          <ol className="space-y-2">{held.map((entry) => <ShameEntryCard key={entry.key} entry={entry} money={money} />)}</ol>
        </>
      )}
    </section>
  );
}

/** 日志页里的「耻辱柱」tab：自己取数。 */
export function ShameWallSection({ displayCurrency, rates }: { displayCurrency: DisplayCurrency; rates: ExchangeRates }) {
  const { wall, loading, error } = useShameWall();
  return <ShameWallView wall={wall} loading={loading} error={error} displayCurrency={displayCurrency} rates={rates} />;
}
