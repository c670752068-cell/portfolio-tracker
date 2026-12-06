// 电脑大屏两侧的「手欠警示栏」（2026-12-05 用户要求，手机不放）：
//   左边：今天系统让不让买 + 现在手里正在亏的（期权、杠杆排前面）+ 回本要涨多少；
//   右边：已经认亏卖掉的（耻辱柱）+ 巴菲特 / 芒格 / 伯克希尔关于出手和亏钱的话。
// 只在两侧真有空白时出现（≥1600px 且不是加宽的研究页），不挡正文。
import { useEffect, useState } from 'react';
import { formatDisplayMoney } from '../displayCurrency';
import type { FedLadderNote } from '../fedWatch';
import { BREAKDOWN_COLORS } from '../positionBreakdown';
import { KIND_TAG, RAIL_QUOTES, TOPIC_COLOR, breakEvenGain, liveLosses, type LiveLoss } from '../shameRails';
import { useShameWall, type ShameEntry } from '../shameWall';
import type { LadderModel } from '../tqqqLadderModel';
import type { DisplayCurrency, ExchangeRates, PortfolioMetrics } from '../types';

const RAIL_QUERY = '(min-width: 1600px)';

function useWideScreen(): boolean {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(RAIL_QUERY).matches === true);
  useEffect(() => {
    const media = window.matchMedia?.(RAIL_QUERY);
    if (!media) return undefined;
    const onChange = () => setWide(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return wide;
}

const railClass = 'shame-rail fixed top-5 bottom-5 z-30 hidden flex-col gap-3 overflow-y-auto overscroll-contain pb-2 [scrollbar-width:thin] min-[1600px]:flex';
const railStyle = { width: 'min(22rem, calc((100vw - 72rem) / 2 - 2.5rem))' };

function LeftRail({ metrics, model, money, fedNote }: { metrics: PortfolioMetrics | null; model: LadderModel; money: (value: number) => string; fedNote: FedLadderNote | null }) {
  const losses = liveLosses(metrics);
  const total = losses.reduce((sum, loss) => sum + loss.pnl, 0);
  const worst = losses.reduce<LiveLoss | null>((max, loss) => (!max || loss.pnlPct < max.pnlPct ? loss : max), null);
  const blocked = model.decisions.filter((decision) => !decision.allowed);
  return (
    <aside className={railClass} style={{ ...railStyle, left: '1.25rem' }} aria-label="手欠警示：正在亏的持仓" data-shame-rail="left">
      <section className="rounded-2xl border-2 border-loss bg-[#1a0606] p-3 text-white shadow-lg">
        <p className="text-[11px] font-semibold tracking-wide text-red-300">出手之前先看这里</p>
        <p className="mt-1 text-lg font-black leading-tight">系统没让买，<br />你就别买。</p>
        {model.ready && model.decisions.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs">
            {model.decisions.map((decision) => (
              <li key={decision.key} className="flex items-baseline gap-1.5">
                <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${decision.allowed ? 'bg-emerald-600' : 'bg-red-600'}`}>{decision.allowed ? '可以' : '不能'}</span>
                <b>{decision.key}</b>
                <span className="truncate text-red-100/80">{decision.detail}{decision.amount != null ? ` ${money(decision.amount)}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
        {fedNote && fedNote.level !== 'panic' && <p className="mt-2 rounded bg-red-600/30 px-1.5 py-1 text-[11px] font-bold text-red-100" data-rail-fed>🏦 {fedNote.level === 'top' ? '见顶风险：高位 + 还在押加息，清杠杆' : fedNote.level === 'strong' ? '利率强逆风：市场突然押更多加息' : '利率逆风：市场在押加息'}</p>}
        {blocked.length > 0 && <p className="mt-2 text-[11px] font-semibold text-red-300">今天 {blocked.map((decision) => decision.key).join('、')} 是「不能」。手痒买了，下面就是结果 ↓</p>}
      </section>

      <section className="rounded-2xl bg-[#0b0b0d] p-3 text-white shadow-lg ring-1 ring-red-900/60">
        <div className="flex items-baseline justify-between">
          <p className="text-sm font-bold">手欠现场</p>
          {losses.length > 0 && <p className="text-sm font-black tabular-nums text-red-500">−{money(Math.abs(total))}</p>}
        </div>
        <p className="text-[11px] text-white/50">现在手里正在亏的，期权和杠杆排最前</p>
        {losses.length === 0 ? (
          <p className="mt-2 text-xs text-emerald-400">现在没有亏损的持仓。保持住：没信号就不动。</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {losses.map((loss) => (
              <li key={loss.label} data-live-loss={loss.kind} className="rounded-lg border-l-4 bg-white/[0.04] px-2 py-1.5" style={{ borderColor: BREAKDOWN_COLORS[loss.kind] }}>
                <div className="flex items-baseline justify-between gap-2">
                  <b className="truncate text-[13px]">{loss.label}</b>
                  <span className={`shrink-0 text-base font-black tabular-nums ${loss.kind === 'option' ? 'alert-pulse rounded px-1' : ''} text-red-500`}>{(loss.pnlPct * 100).toFixed(1)}%</span>
                </div>
                <div className="flex items-baseline justify-between gap-2 text-[11px] tabular-nums">
                  <span className="rounded px-1 font-bold text-white" style={{ background: BREAKDOWN_COLORS[loss.kind] }}>{KIND_TAG[loss.kind]}</span>
                  <span className="text-red-400">亏 {money(Math.abs(loss.pnl))}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-loss/40 bg-surface-raised p-3">
        <p className="text-sm font-bold text-ink-primary">亏掉的，要涨多少才回来</p>
        <ul className="mt-1.5 space-y-0.5 text-xs tabular-nums">
          {[0.2, 0.5, 0.75, 0.9].map((loss) => (
            <li key={loss} className="flex justify-between">
              <span className="text-ink-secondary">亏 {loss * 100}%</span>
              <b className="text-loss">要涨 {Math.round(breakEvenGain(loss) * 100)}%</b>
            </li>
          ))}
        </ul>
        {worst && worst.pnlPct <= -0.1 && (
          <p className="mt-2 text-xs font-semibold text-loss">
            你的 {worst.label} 亏了 {Math.abs(worst.pnlPct * 100).toFixed(0)}%，要涨 {Math.round(breakEvenGain(-worst.pnlPct) * 100)}% 才回本。
          </p>
        )}
      </section>
    </aside>
  );
}

function SoldShame({ entries, money }: { entries: ShameEntry[]; money: (value: number) => string }) {
  if (entries.length === 0) return null;
  return (
    <section className="rounded-2xl bg-[#0b0b0d] p-3 text-white shadow-lg ring-1 ring-red-900/60">
      <p className="text-sm font-bold">已经认亏卖掉的</p>
      <p className="text-[11px] text-white/50">钱已经没了，不会再涨回来</p>
      <ul className="mt-2 space-y-1.5">
        {entries.map((entry) => {
          const buy = entry.buys[0];
          return (
            <li key={entry.key} className="rounded-lg bg-white/[0.04] px-2 py-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <b className="truncate text-[13px]">{entry.label}</b>
                <span className="shrink-0 font-black tabular-nums text-red-500">{entry.pnl != null ? `−${money(Math.abs(entry.pnl))}` : '待补'}</span>
              </div>
              <p className="text-[11px] text-white/60 tabular-nums">
                {buy?.date ? `${buy.date.slice(5)} 买` : ''}{buy?.tier != null ? ` · 当时第 ${buy.tier} 档` : ''}{entry.pnlPct != null ? ` · ${entry.pnlPct.toFixed(1)}%` : ''}
              </p>
              {entry.lesson && <p className="mt-0.5 text-[11px] font-semibold text-red-300">{entry.lesson}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function RightRail({ money }: { money: (value: number) => string }) {
  const { wall } = useShameWall();
  const sold = (wall?.entries ?? []).filter((entry) => entry.status === 'sold').slice(0, 5);
  return (
    <aside className={railClass} style={{ ...railStyle, right: '1.25rem' }} aria-label="出手之前读一遍：巴菲特和芒格" data-shame-rail="right">
      <SoldShame entries={sold} money={money} />
      <section className="rounded-2xl border border-neutral/40 bg-surface-raised p-3">
        <p className="text-sm font-bold text-ink-primary">手痒的时候，先读完再说</p>
        <ul className="mt-2 space-y-2.5">
          {RAIL_QUOTES.map((quote) => (
            <li key={quote.text} data-rail-quote={quote.topic} className="border-l-2 pl-2" style={{ borderColor: TOPIC_COLOR[quote.topic] }}>
              <p className="text-[13px] font-semibold leading-snug text-ink-primary">{quote.text}</p>
              <p className="mt-0.5 text-[11px] text-ink-muted">
                —— {quote.who}{quote.from ? `，${quote.from}` : ''}
                <span className="ml-1.5 rounded px-1 text-[10px] font-bold text-white" style={{ background: TOPIC_COLOR[quote.topic] }}>{quote.topic}</span>
              </p>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}

export function ShameRails({ metrics, model, displayCurrency, rates, fedNote = null }: {
  fedNote?: FedLadderNote | null;
  metrics: PortfolioMetrics | null;
  model: LadderModel;
  displayCurrency: DisplayCurrency;
  rates: ExchangeRates;
}) {
  const wide = useWideScreen();
  if (!wide) return null;
  const money = (value: number) => formatDisplayMoney(value, displayCurrency, rates);
  return (
    <>
      <LeftRail metrics={metrics} model={model} money={money} fedNote={fedNote} />
      <RightRail money={money} />
    </>
  );
}
