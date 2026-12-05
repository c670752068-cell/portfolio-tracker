import { BREAKDOWN_COLORS, barSegments, type BreakdownGroup, type PositionBreakdown } from '../positionBreakdown';

// 当前总仓位拆开看：期权最吓人，3 倍、2 倍杠杆其次，正股最后；现金单列。
// 颜色越深越危险（和分档颜色同一套：暗红 → 红 → 橙）。


const ICONS: Record<BreakdownGroup['key'], string> = {
  option: '💀',
  lev3: '☠️',
  lev2: '⚠️',
  stock: '📈',
  cash: '💵',
};

const TAGS: Record<BreakdownGroup['key'], string | null> = {
  option: '会归零',
  lev3: '会归零',
  lev2: '会归零',
  stock: null,
  cash: null,
};

// 字的颜色跟主题走（深色模式下暗红看不见）；暗红只用在边框和色块上
const TEXT_CLASS: Record<BreakdownGroup['key'], string> = {
  option: 'text-loss',
  lev3: 'text-loss',
  lev2: 'text-trim',
  stock: 'text-ink-primary',
  cash: 'text-gain',
};

/** 仓位条：按危险程度从左往右叠起来，竖线是上限 */
export function BreakdownBar({ breakdown, capPct }: { breakdown: PositionBreakdown; capPct: number }) {
  const segments = barSegments(breakdown);
  return (
    <div className="relative mt-3.5 h-4 overflow-visible rounded-full bg-neutral/30" role="img"
      aria-label={segments.map((segment) => `${segment.label} ${segment.pct.toFixed(1)}%`).join('，')}>
      {segments.map((segment, index) => (
        <span
          key={segment.key}
          data-breakdown-segment={segment.key}
          title={`${segment.label} ${segment.pct.toFixed(1)}%`}
          className={`absolute inset-y-0 ${index === 0 ? 'rounded-l-full' : ''} ${index === segments.length - 1 ? 'rounded-r-full' : ''} ${segment.key === 'option' ? 'alert-pulse' : ''}`}
          style={{ left: `${segment.left}%`, width: `${segment.width}%`, background: BREAKDOWN_COLORS[segment.key] }}
        />
      ))}
      <span className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded bg-ink-primary ring-2 ring-surface-raised" style={{ left: `${capPct}%` }} />
    </div>
  );
}

export function BreakdownList({ breakdown, money, limits }: {
  breakdown: PositionBreakdown;
  money: (value: number) => string;
  /** 某一类有自己的上限时（期权预算、本档 TQQQ 上限），写在那一行 */
  limits: Partial<Record<BreakdownGroup['key'], { text: string; over: boolean }>>;
}) {
  const signed = (value: number) => `${value < 0 ? '−' : '+'}${money(Math.abs(value))}`;
  return (
    <div className="mt-3 space-y-2" data-position-breakdown>
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold text-ink-primary">拆开看（越靠上越危险）</span>
        <span className="tabular-nums text-ink-secondary">
          持仓合计 <b className={breakdown.totalPnl < 0 ? 'text-loss' : 'text-gain'}>{signed(breakdown.totalPnl)}</b>
          {breakdown.leveragedPnl < 0 && <>，其中期权和杠杆 <b className="text-loss">{signed(breakdown.leveragedPnl)}</b></>}
        </span>
      </div>
      {breakdown.groups.map((group) => {
        const color = BREAKDOWN_COLORS[group.key];
        const tag = TAGS[group.key];
        const limit = limits[group.key];
        const scary = group.danger >= 2;
        return (
          <article
            key={group.key}
            data-breakdown-group={group.key}
            className={`rounded-xl border-l-4 p-2.5 md:p-3 ${scary ? 'border-2' : 'border'}`}
            style={{ borderColor: color, background: `${color}${group.danger === 3 ? '1f' : group.danger === 2 ? '17' : group.danger === 1 ? '12' : '0a'}` }}
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-lg leading-none" aria-hidden="true">{ICONS[group.key]}</span>
              <strong className={`text-sm font-extrabold md:text-base ${TEXT_CLASS[group.key]}`}>{group.label}</strong>
              {tag && (
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold text-white ${group.danger === 3 ? 'alert-pulse' : ''}`} style={{ background: color }}>{tag}</span>
              )}
              {group.key === 'cash' && <span className="rounded bg-gain/15 px-1.5 py-0.5 text-[10px] font-bold text-gain">不占仓位</span>}
              <span className="ml-auto flex flex-wrap items-baseline gap-x-3 text-xs tabular-nums">
                <span className="text-ink-secondary">{group.key === 'cash' ? '占总资产' : '占本金'} <b className="text-ink-primary">{group.pctOfBase.toFixed(1)}%</b></span>
                <span className="text-ink-secondary">现值 <b className="text-ink-primary">{money(group.marketValue)}</b></span>
                {group.key !== 'cash' && group.cost > 0 && (
                  <span className={`text-sm font-bold ${group.pnl < 0 ? 'text-loss' : 'text-gain'}`}>
                    {group.pnl < 0 ? '已亏' : '赚了'} {money(Math.abs(group.pnl))}
                    {group.pnlPct != null && <span className="ml-0.5 text-xs">（{(group.pnlPct * 100).toFixed(1)}%）</span>}
                  </span>
                )}
              </span>
            </div>
            <p className={`mt-1.5 text-[13px] leading-snug ${scary ? 'font-bold' : 'font-medium'} ${TEXT_CLASS[group.key]}`}>{group.worst}</p>
            <p className="mt-0.5 text-[11px] leading-snug text-ink-secondary">{group.fact}</p>
            {limit && (
              <p className={`mt-1 text-[11px] font-semibold tabular-nums ${limit.over ? 'text-loss' : 'text-ink-secondary'}`}>{limit.over ? '🔒 ' : ''}{limit.text}</p>
            )}
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {group.holdings.map((holding) => (
                <span key={holding.label} className="rounded-md bg-surface-raised/80 px-1.5 py-0.5 text-[11px] tabular-nums ring-1 ring-neutral/30">
                  <b className="text-ink-primary">{holding.label}</b>{' '}
                  <span className="text-ink-secondary">{money(holding.marketValue)}</span>
                  {holding.pnlPct != null && (
                    <span className={`ml-1 font-semibold ${holding.pnlPct < 0 ? 'text-loss' : 'text-gain'}`}>{(holding.pnlPct * 100).toFixed(1)}%</span>
                  )}
                </span>
              ))}
            </div>
          </article>
        );
      })}
    </div>
  );
}
