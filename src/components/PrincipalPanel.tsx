// 本金面板（用户 2026-12-17）：放在未来预期最上面。本金 = 日志里出入金登记的合计（服务器同步）；
// 没登记时显示参考估算（现金 + 持仓买入成本），并给一个就地登记的小表单（港币 / 人民币自动换成美元记账）。
import { useEffect, useRef, useState } from 'react';
import { addCashFlow, fetchDecisionLog, type DecisionLog } from '../decisionLog';
import { estimatePrincipal, principalFromFlows, toUsd, vsPrincipal } from '../principal';
import { getServerDecisionLogUrl } from '../runtimeConfig';
import type { DisplayCurrency, ExchangeRates, PortfolioMetrics } from '../types';

const CURRENCIES: DisplayCurrency[] = ['USD', 'HKD', 'CNY'];
const todayNy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

export interface PrincipalScenario { label: string; total: number }

export function PrincipalPanel({ metrics, scenarios, rates, money }: {
  metrics: PortfolioMetrics;
  /** 现在 / 涨回某线 / 跌回下沿 时的总资产（美元） */
  scenarios: PrincipalScenario[];
  rates: ExchangeRates;
  money: (usd: number) => string;
}) {
  const endpoint = getServerDecisionLogUrl() || '/api/portfolio/decision-log';
  const [log, setLog] = useState<DecisionLog | null>(null);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<DisplayCurrency>('HKD');
  const [date, setDate] = useState(todayNy);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const revision = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchDecisionLog(endpoint, controller.signal)
      .then((next) => { revision.current = next.revision; setLog(next); })
      .catch(() => { /* 读不到就只显示估算 */ });
    return () => controller.abort();
  }, [endpoint]);

  const principal = principalFromFlows(log?.cash_flows);
  const estimate = estimatePrincipal(metrics);
  // 没登记时先用估算当本金（用户 2026-12-17：先用估算），标明是估算
  const base = principal?.total ?? estimate;
  const raw = Number(amount.replace(/,/g, ''));
  const usd = amount.trim() ? toUsd(raw, currency, rates) : null;

  const submit = () => {
    if (usd === null || usd === 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { setError('金额或日期不对'); return; }
    const label = ['本金', currency === 'USD' ? '' : `${raw.toLocaleString('en-US')} ${currency}`, note.trim()].filter(Boolean).join(' · ');
    setSaving(true);
    addCashFlow(endpoint, { date, amount: Math.round(usd * 100) / 100, note: label.slice(0, 200) }, revision.current)
      .then((next) => { revision.current = next.revision; setLog(next); setError(''); setAmount(''); setNote(''); setOpen(false); })
      .catch((reason: unknown) => {
        const conflict = reason as { log?: DecisionLog; message?: string };
        if (conflict?.log) { revision.current = conflict.log.revision; setLog(conflict.log); }
        setError(conflict?.message || '保存失败，请重试');
      })
      .finally(() => setSaving(false));
  };

  return (
    <div className="mt-2 rounded-xl border border-neutral/40 p-3" data-principal>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-sm text-ink-primary">
          {principal ? (
            <>本金 <b className="text-lg tabular-nums" data-principal-total>{money(principal.total)}</b>
              <span className="ml-1 text-[11px] text-ink-muted">（登记了 {principal.count} 笔出入金，「日志」页能改）</span></>
          ) : (
            <>本金（估算） <b className="text-lg tabular-nums" data-principal-estimate>{estimate !== null ? money(estimate) : '—'}</b>
              <span className="ml-1 text-[11px] text-ink-muted">= 现金 + 现在持仓的买入成本，没算已经卖掉的赚亏；登记了真实入金就换成登记的数</span></>
          )}
        </div>
        <button type="button" onClick={() => setOpen((v) => !v)} className="rounded-lg border border-neutral/50 px-2.5 py-1 text-xs font-semibold text-ink-secondary" data-principal-toggle>
          {open ? '收起' : principal ? '再记一笔入金 / 出金' : '登记本金'}
        </button>
      </div>

      {base !== null && (
        <div className="mt-2 grid gap-1.5 sm:grid-cols-3" data-principal-compare>
          {scenarios.map((item) => {
            const diff = vsPrincipal(item.total, base);
            if (!diff) return null;
            return (
              <div key={item.label} className="rounded-lg bg-neutral/10 px-2 py-1.5 text-xs tabular-nums">
                <div className="text-ink-secondary">{item.label} · 比本金{principal ? '' : '（估算）'}</div>
                <div className={`font-bold ${diff.pnl >= 0 ? 'text-gain' : 'text-loss'}`}>{diff.pnl >= 0 ? '赚 +' : '亏 '}{money(Math.abs(diff.pnl))}（{diff.pct >= 0 ? '+' : '−'}{Math.abs(diff.pct).toFixed(1)}%）</div>
              </div>
            );
          })}
        </div>
      )}

      {open && (
        <form className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5" onSubmit={(event) => { event.preventDefault(); submit(); }} data-principal-form>
          <input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="金额，出金填负数" inputMode="decimal"
            className="min-h-9 rounded-lg border border-neutral/45 bg-surface-overlay px-2 text-sm tabular-nums" data-principal-amount />
          <select value={currency} onChange={(event) => setCurrency(event.target.value as DisplayCurrency)} className="min-h-9 rounded-lg border border-neutral/45 bg-surface-overlay px-2 text-sm" aria-label="币种">
            {CURRENCIES.map((c) => <option key={c} value={c}>{c === 'HKD' ? '港币 HKD' : c === 'CNY' ? '人民币 CNY' : '美元 USD'}</option>)}
          </select>
          <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="min-h-9 rounded-lg border border-neutral/45 bg-surface-overlay px-2 text-sm" aria-label="入金日期" />
          <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="备注（哪家券商）" className="min-h-9 rounded-lg border border-neutral/45 bg-surface-overlay px-2 text-sm" />
          <button type="submit" disabled={saving} className="min-h-9 rounded-lg bg-ink-primary text-sm font-bold text-surface-raised disabled:opacity-50">{saving ? '保存中…' : '记下来'}</button>
          {usd !== null && currency !== 'USD' && <p className="col-span-full text-[11px] text-ink-muted">按现在汇率约 {money(usd)}，以美元记账</p>}
          <p className="col-span-full text-[11px] text-ink-muted">每一笔入金都记一条（三家券商都算），合计就是本金。出金填负数。日期早于 2026-10-15 的不影响「日志」页的收益率计算。</p>
        </form>
      )}
      {error && <p className="mt-1 text-xs font-semibold text-loss">{error}</p>}
    </div>
  );
}
