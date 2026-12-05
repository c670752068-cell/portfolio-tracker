import { useEffect, useMemo, useRef, useState } from 'react';
import type { DisplayCurrency, ExchangeRates, PortfolioMetrics, QuantAnalysisSnapshot } from '../types';
import { convertFromUsd, DISPLAY_CURRENCY_SYMBOLS } from '../displayCurrency';
import { getServerNetWorthUrl } from '../runtimeConfig';
import {
  analyzeNetWorth,
  ASSET_LABELS,
  emptyNetWorthStore,
  equivalentExposureUsd,
  fetchNetWorth,
  LIABILITY_LABELS,
  NET_WORTH_RULES,
  saveNetWorth,
  TARGET_LABELS,
  type AssetCategory,
  type FindingLevel,
  type LiabilityCategory,
  type NetWorthAnalysis,
  type NetWorthCurrency,
  type NetWorthItem,
  type NetWorthStore,
  type TargetKey,
} from '../netWorth';

// 资产总值页：股票账户跟着同步自动变，其余由用户自己填；填的时候实时重算，
// 点「保存」才写到服务器（换手机也能看到）。

const LOCAL_KEY = 'portfolio-net-worth';
const CURRENCIES: NetWorthCurrency[] = ['CNY', 'USD', 'HKD'];

/** 输入框里的值保持字符串，避免「1.」这种半截数字被吞掉 */
interface DraftItem extends Omit<NetWorthItem, 'amount' | 'rate_pct' | 'monthly_payment'> {
  amount: string;
  rate_pct: string;
  monthly_payment: string;
}

interface Draft {
  revision: number;
  updated_at: string | null;
  items: DraftItem[];
  monthly_expense: string;
  monthly_income: string;
  currency: NetWorthCurrency;
  targets: Record<TargetKey, string>;
}

function numberOrNull(value: string): number | null {
  if (value.trim() === '') return null;
  const parsed = Number(value.replace(/,/g, ''));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function toDraft(store: NetWorthStore): Draft {
  return {
    revision: store.revision,
    updated_at: store.updated_at,
    items: store.items.map((item) => ({
      ...item,
      amount: String(item.amount),
      rate_pct: item.rate_pct == null ? '' : String(item.rate_pct),
      monthly_payment: item.monthly_payment == null ? '' : String(item.monthly_payment),
    })),
    monthly_expense: store.profile.monthly_expense == null ? '' : String(store.profile.monthly_expense),
    monthly_income: store.profile.monthly_income == null ? '' : String(store.profile.monthly_income),
    currency: store.profile.currency,
    targets: Object.fromEntries(Object.entries(store.profile.targets).map(([key, value]) => [key, String(value)])) as Record<TargetKey, string>,
  };
}

function fromDraft(draft: Draft): NetWorthStore {
  return {
    version: 1,
    revision: draft.revision,
    updated_at: draft.updated_at,
    items: draft.items.map((item) => ({
      ...item,
      amount: numberOrNull(item.amount) ?? 0,
      rate_pct: item.kind === 'liability' ? numberOrNull(item.rate_pct) : null,
      monthly_payment: item.kind === 'liability' ? numberOrNull(item.monthly_payment) : null,
    })),
    profile: {
      monthly_expense: numberOrNull(draft.monthly_expense),
      monthly_income: numberOrNull(draft.monthly_income),
      currency: draft.currency,
      targets: Object.fromEntries(
        Object.entries(draft.targets).map(([key, value]) => [key, numberOrNull(value) ?? 0]),
      ) as Record<TargetKey, number>,
    },
  };
}

function newId(): string {
  return `nw_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

const LEVEL_STYLE: Record<FindingLevel, { badge: string; border: string; label: string }> = {
  danger: { badge: 'bg-loss text-white', border: 'border-l-loss', label: '危险' },
  watch: { badge: 'bg-trim text-white', border: 'border-l-trim', label: '注意' },
  missing: { badge: 'bg-neutral text-ink-primary', border: 'border-l-neutral', label: '缺数据' },
  good: { badge: 'bg-gain text-white', border: 'border-l-gain', label: '健康' },
};

const GRADE_STYLE = {
  danger: 'bg-loss text-white',
  watch: 'bg-trim text-white',
  good: 'bg-gain text-white',
} as const;

export function NetWorthPage({ metrics, rates, displayCurrency, snapshot }: {
  metrics: PortfolioMetrics;
  rates: ExchangeRates;
  displayCurrency: DisplayCurrency;
  snapshot: QuantAnalysisSnapshot | null;
}) {
  const endpoint = getServerNetWorthUrl();
  const [draft, setDraft] = useState<Draft>(() => toDraft(emptyNetWorthStore()));
  const [saved, setSaved] = useState<Draft | null>(null);
  const [status, setStatus] = useState<{ phase: 'loading' | 'ready' | 'saving' | 'error'; message: string }>({ phase: 'loading', message: '' });
  const loaded = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        let store: NetWorthStore;
        if (endpoint) store = await fetchNetWorth(endpoint, controller.signal);
        else store = JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null') ?? emptyNetWorthStore();
        const next = toDraft(store);
        loaded.current = true;
        setDraft(next);
        setSaved(next);
        setStatus({ phase: 'ready', message: '' });
      } catch (error) {
        if (controller.signal.aborted) return;
        setStatus({ phase: 'error', message: `读取失败：${error instanceof Error ? error.message : String(error)}` });
      }
    })();
    return () => controller.abort();
  }, [endpoint]);

  const money = (usd: number) => {
    const converted = Math.round(Math.abs(convertFromUsd(usd, displayCurrency, rates)));
    return `${DISPLAY_CURRENCY_SYMBOLS[displayCurrency]}${converted.toLocaleString('en-US')}`;
  };
  const signedMoney = (usd: number) => `${usd < 0 ? '-' : ''}${money(usd)}`;

  const store = useMemo(() => fromDraft(draft), [draft]);
  const exposureUsd = equivalentExposureUsd(metrics, snapshot);
  const analysis = useMemo(
    () => analyzeNetWorth({ store, metrics, exposureUsd, rates, money }),
    // money 只依赖显示币种和汇率
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, metrics, exposureUsd, rates, displayCurrency],
  );
  const dirty = saved !== null && JSON.stringify(fromDraft(saved)) !== JSON.stringify(store);
  const targetSum = (Object.keys(TARGET_LABELS) as TargetKey[]).reduce((total, key) => total + (numberOrNull(draft.targets[key]) ?? 0), 0);

  async function save() {
    if (Math.abs(targetSum - 100) > 0.5) {
      setStatus({ phase: 'error', message: `目标配置加起来要等于 100%（现在 ${targetSum}%）` });
      return;
    }
    setStatus({ phase: 'saving', message: '' });
    try {
      let next: NetWorthStore;
      if (endpoint) next = await saveNetWorth(endpoint, store);
      else {
        next = { ...store, revision: store.revision + 1, updated_at: new Date().toISOString() };
        localStorage.setItem(LOCAL_KEY, JSON.stringify(next));
      }
      const nextDraft = toDraft(next);
      setDraft(nextDraft);
      setSaved(nextDraft);
      setStatus({ phase: 'ready', message: '已保存' });
    } catch (error) {
      const latest = (error as { latest?: NetWorthStore }).latest;
      if (latest) {
        const nextDraft = toDraft(latest);
        setDraft(nextDraft);
        setSaved(nextDraft);
      }
      setStatus({ phase: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }

  function updateItem(id: string, patch: Partial<DraftItem>) {
    setDraft((current) => ({ ...current, items: current.items.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
  }

  function addItem(kind: 'asset' | 'liability', category: AssetCategory | LiabilityCategory) {
    setDraft((current) => ({
      ...current,
      items: [...current.items, {
        id: newId(), kind, category, name: '', amount: '', currency: current.currency,
        rate_pct: '', monthly_payment: '', updated_at: new Date().toISOString(),
      }],
    }));
  }

  function removeItem(id: string) {
    setDraft((current) => ({ ...current, items: current.items.filter((item) => item.id !== id) }));
  }

  if (status.phase === 'loading') {
    return <section className="elev-2 rounded-2xl border border-neutral/40 bg-surface-raised p-6 text-sm text-ink-secondary">正在读取资产表…</section>;
  }

  return (
    <section className="space-y-3 md:space-y-5">
      <HealthHero analysis={analysis} money={money} signedMoney={signedMoney} />
      <DiagnosisCard analysis={analysis} />
      <Findings analysis={analysis} />
      <div className="grid gap-3 md:grid-cols-2 md:gap-5">
        <AllocationCard analysis={analysis} money={money} />
        <StressCard analysis={analysis} money={money} signedMoney={signedMoney} />
      </div>
      <Editor
        draft={draft}
        setDraft={setDraft}
        analysis={analysis}
        money={money}
        targetSum={targetSum}
        dirty={dirty}
        status={status}
        onSave={() => void save()}
        onAdd={addItem}
        onUpdate={updateItem}
        onRemove={removeItem}
      />
    </section>
  );
}

function HealthHero({ analysis, money, signedMoney }: { analysis: NetWorthAnalysis; money: (usd: number) => string; signedMoney: (usd: number) => string }) {
  const { grade } = analysis;
  return (
    <div className="elev-2 rounded-2xl border border-neutral/50 bg-surface-raised p-3 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs font-medium text-ink-secondary md:text-sm">净资产（总资产 − 总负债）</div>
          <div className="text-display mt-1 text-2xl font-semibold tabular-nums md:text-4xl">{signedMoney(analysis.netWorthUsd)}</div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-ink-secondary md:text-sm">
            <span>总资产 <b className="text-ink-primary">{money(analysis.totalAssetsUsd)}</b></span>
            <span>总负债 <b className="text-ink-primary">{money(analysis.totalLiabilitiesUsd)}</b></span>
            <span>负债率 <b className="text-ink-primary">{(analysis.debtRatio * 100).toFixed(0)}%</b></span>
            <span>资产杠杆 <b className="text-ink-primary">{analysis.assetLeverage == null ? '—' : `${analysis.assetLeverage.toFixed(2)} 倍`}</b></span>
            <span>生活备用金 <b className="text-ink-primary">{analysis.runwayMonths == null ? '—' : `${analysis.runwayMonths.toFixed(1)} 个月`}</b></span>
          </div>
        </div>
        <div className="text-right">
          <div className="text-[11px] text-ink-secondary md:text-xs">财富健康状态</div>
          <div className={`mt-1 inline-block rounded-xl px-4 py-2 text-lg font-bold md:text-2xl ${GRADE_STYLE[grade.level]}`}>{grade.label}</div>
          <div className="mt-1 text-[11px] text-ink-secondary">
            {grade.dangers > 0 && `${grade.dangers} 项危险 · `}{grade.watches > 0 && `${grade.watches} 项注意 · `}{grade.missing > 0 ? `${grade.missing} 项缺数据` : '按巴菲特 / 芒格规则体检'}
          </div>
        </div>
      </div>
      <div className="mt-3 text-[11px] text-ink-muted md:text-xs">
        股票账户 {money(analysis.brokerage.totalUsd)} 跟着 IBKR 同步自动更新；其余资产负债在下面自己填，填完马上重算。
      </div>
    </div>
  );
}

function DiagnosisCard({ analysis }: { analysis: NetWorthAnalysis }) {
  const { diagnosis } = analysis;
  return (
    <div className="elev-2 rounded-2xl border-2 border-buy/40 bg-surface-raised p-3 md:p-5">
      <h2 className="text-sm font-semibold text-buy md:text-base">综合判断</h2>
      <p className="mt-1.5 text-[14px] font-medium leading-relaxed text-ink-primary md:text-[15px]">{diagnosis.headline}</p>
      {diagnosis.steps.length > 0 && (
        <ol className="mt-3 space-y-1.5">
          {diagnosis.steps.map((step, index) => (
            <li key={step} className="flex gap-2 text-[13px] leading-relaxed">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-buy text-[11px] font-bold text-white">{index + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-2 text-[11px] text-ink-muted">按顺序做：前面的没做完，后面的先不做。</p>
    </div>
  );
}

function Findings({ analysis }: { analysis: NetWorthAnalysis }) {
  return (
    <div className="elev-2 rounded-2xl border border-neutral/40 bg-surface-raised p-3 md:p-5">
      <h2 className="text-sm font-semibold md:text-base">逐项体检（先看红色和橙色）</h2>
      <div className="mt-3 space-y-2">
        {analysis.findings.map((finding) => {
          const style = LEVEL_STYLE[finding.level];
          return (
            <div key={finding.id} className={`rounded-xl border border-neutral/30 border-l-4 bg-surface-base/60 p-3 ${style.border}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${style.badge}`}>{style.label}</span>
                <span className="text-sm font-semibold">{finding.title}</span>
                <span className="ml-auto text-sm font-bold tabular-nums">{finding.metric}</span>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-ink-primary">{finding.verdict}</p>
              {finding.action && <p className="mt-1 text-[13px] font-medium leading-relaxed text-buy">→ {finding.action}</p>}
              <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">依据：{finding.why}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AllocationCard({ analysis, money }: { analysis: NetWorthAnalysis; money: (usd: number) => string }) {
  return (
    <div className="elev-2 rounded-2xl border border-neutral/40 bg-surface-raised p-3 md:p-5">
      <h2 className="text-sm font-semibold md:text-base">可投资资产配置 vs 目标</h2>
      <p className="mt-0.5 text-[11px] text-ink-muted">不含自住房和车，共 {money(analysis.investableUsd)}；竖线是目标。股票按实际暴露算（3 倍 ETF 算 3 倍、期权按 Delta），所以加起来会超过 100%——超出的部分就是杠杆。</p>
      <div className="mt-3 space-y-3">
        {analysis.allocation.filter((row) => row.key !== 'other' || row.usd > 0 || row.targetPct > 0).map((row) => {
          // 一项「其他投资」都没有时只是没填，不算偏离，也不催着去买
          const empty = row.key === 'other' && !(row.usd > 0);
          const off = !empty && Math.abs(row.driftPp) >= NET_WORTH_RULES.rebalancePp;
          return (
            <div key={row.key}>
              <div className="flex items-baseline justify-between text-xs tabular-nums">
                <span className="font-medium">{row.key === 'stock' ? '股票（实际暴露）' : TARGET_LABELS[row.key]} <span className="text-ink-secondary">{money(row.usd)}</span></span>
                <span className={off ? 'font-semibold text-trim' : 'text-ink-secondary'}>
                  {(row.pct * 100).toFixed(0)}% / 目标 {row.targetPct}%
                  {off && `（${row.moveUsd > 0 ? '多' : '少'} ${money(row.moveUsd)}）`}
                </span>
              </div>
              <div className="relative mt-1 h-2.5 rounded-full bg-neutral/25">
                <div className={`h-full rounded-full ${off ? 'bg-trim' : 'bg-buy'}`} style={{ width: `${Math.min(100, row.pct * 100)}%` }} />
                <div className="absolute -top-0.5 h-3.5 w-0.5 bg-ink-primary" style={{ left: `${Math.min(100, row.targetPct)}%` }} />
              </div>
              {row.key === 'stock' && (
                <div className="mt-0.5 text-[11px] text-ink-muted">市值 {money(analysis.brokerage.stockMarketUsd)}，其中 3 倍 ETF {money(analysis.brokerage.leveragedEtfUsd)}、期权 {money(analysis.brokerage.optionUsd)}</div>
              )}
              {empty && (
                <div className="mt-0.5 text-[11px] text-ink-muted">还没有其他投资，这一项先不算偏离；不用为了凑目标去买</div>
              )}
              {row.key === 'cash' && (
                <div className="mt-0.5 text-[11px] text-ink-muted">生活备用金 {money(analysis.personalCashUsd)} + 股票账户现金和 SGOV {money(analysis.brokerCashUsd)}</div>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-3 text-[11px] text-ink-muted">
        股票等效暴露 {money(analysis.brokerage.exposureUsd)} ÷ 可动用净资产 {money(analysis.liquidNetWorthUsd)} = {analysis.exposureRatio == null ? '—' : `${(analysis.exposureRatio * 100).toFixed(0)}%`}
      </div>
    </div>
  );
}

function StressCard({ analysis, money, signedMoney }: { analysis: NetWorthAnalysis; money: (usd: number) => string; signedMoney: (usd: number) => string }) {
  const { stress } = analysis;
  return (
    <div className="elev-2 rounded-2xl border border-neutral/40 bg-surface-raised p-3 md:p-5">
      <h2 className="text-sm font-semibold md:text-base">如果再来一次 2008</h2>
      <p className="mt-0.5 text-[11px] text-ink-muted">现金、黄金不变；负债不会跟着跌</p>
      <div className="mt-3 space-y-1.5 text-xs tabular-nums">
        {stress.lines.map((line) => (
          <div key={line.label} className="flex justify-between"><span>{line.label}</span><span className="text-loss">−{money(line.lossUsd)}</span></div>
        ))}
        <div className="flex justify-between border-t border-neutral/30 pt-1.5 font-semibold">
          <span>净资产</span>
          <span>{signedMoney(stress.netWorthBefore)} → <span className="text-loss">{signedMoney(stress.netWorthAfter)}</span></span>
        </div>
        <div className="flex justify-between text-ink-secondary"><span>净资产回撤</span><span>−{(stress.lossPct * 100).toFixed(0)}%</span></div>
        <div className="flex justify-between text-ink-secondary"><span>负债率变成</span><span>{(stress.debtRatioAfter * 100).toFixed(0)}%</span></div>
        {analysis.runwayMonths != null && (
          <div className="flex justify-between text-ink-secondary"><span>生活备用金仍能撑</span><span>{analysis.runwayMonths.toFixed(1)} 个月（不受股市影响）</span></div>
        )}
      </div>
    </div>
  );
}

const inputClass = 'min-h-9 w-full rounded-lg border border-neutral/40 bg-surface-base px-2 text-sm tabular-nums outline-none focus:border-buy';

function Editor({
  draft, setDraft, analysis, money, targetSum, dirty, status, onSave, onAdd, onUpdate, onRemove,
}: {
  draft: Draft;
  setDraft: React.Dispatch<React.SetStateAction<Draft>>;
  analysis: NetWorthAnalysis;
  money: (usd: number) => string;
  targetSum: number;
  dirty: boolean;
  status: { phase: string; message: string };
  onSave: () => void;
  onAdd: (kind: 'asset' | 'liability', category: AssetCategory | LiabilityCategory) => void;
  onUpdate: (id: string, patch: Partial<DraftItem>) => void;
  onRemove: (id: string) => void;
}) {
  const staleDays = new Map(analysis.staleItems.map((item) => [item.id, item.days]));
  const assets = draft.items.filter((item) => item.kind === 'asset');
  const debts = draft.items.filter((item) => item.kind === 'liability');
  return (
    <div className="elev-2 rounded-2xl border border-neutral/40 bg-surface-raised p-3 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold md:text-base">我的资产负债（自己填）</h2>
        <div className="flex items-center gap-2 text-xs">
          {status.message && <span className={status.phase === 'error' ? 'text-loss' : 'text-gain'}>{status.message}</span>}
          {dirty && status.phase !== 'error' && <span className="text-trim">有改动未保存</span>}
          <button
            type="button"
            onClick={onSave}
            disabled={!dirty || status.phase === 'saving'}
            className="min-h-9 rounded-lg bg-buy px-4 font-semibold text-white disabled:opacity-40"
          >
            {status.phase === 'saving' ? '保存中…' : '保存'}
          </button>
        </div>
      </div>

      <div className="mt-3 rounded-xl bg-surface-base/60 p-2.5 text-xs text-ink-secondary">
        股票账户（自动）：{money(analysis.brokerage.totalUsd)} · 其中现金和 SGOV {money(analysis.brokerage.liquidityUsd)}（投资弹药，不算生活备用金） · 3 倍 ETF {money(analysis.brokerage.leveragedEtfUsd)} · 期权 {money(analysis.brokerage.optionUsd)}
      </div>

      <h3 className="mt-4 text-xs font-semibold text-ink-secondary">资产 <span className="font-normal text-ink-muted">（「现金 / 存款」只填生活用的钱：银行、余额宝等；股票账户里的 SGOV 已自动算，不用填）</span></h3>
      <div className="mt-1.5 space-y-2">
        {assets.map((item) => (
          <ItemRow key={item.id} item={item} staleDays={staleDays.get(item.id) ?? null} onUpdate={onUpdate} onRemove={onRemove} />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {(Object.keys(ASSET_LABELS) as AssetCategory[]).map((category) => (
          <button key={category} type="button" onClick={() => onAdd('asset', category)} className="min-h-8 rounded-lg border border-neutral/40 px-2.5 text-xs hover:bg-surface-overlay">+ {ASSET_LABELS[category]}</button>
        ))}
      </div>

      <h3 className="mt-4 text-xs font-semibold text-ink-secondary">负债</h3>
      <div className="mt-1.5 space-y-2">
        {debts.map((item) => (
          <ItemRow key={item.id} item={item} staleDays={staleDays.get(item.id) ?? null} onUpdate={onUpdate} onRemove={onRemove} />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {(Object.keys(LIABILITY_LABELS) as LiabilityCategory[]).map((category) => (
          <button key={category} type="button" onClick={() => onAdd('liability', category)} className="min-h-8 rounded-lg border border-neutral/40 px-2.5 text-xs hover:bg-surface-overlay">+ {LIABILITY_LABELS[category]}</button>
        ))}
      </div>

      <h3 className="mt-4 text-xs font-semibold text-ink-secondary">每月现金流（算「现金能撑几个月」和「月供压力」用）</h3>
      <div className="mt-1.5 grid grid-cols-2 gap-2 md:grid-cols-3">
        <label className="text-[11px] text-ink-secondary">每月生活支出（不含月供）
          <input inputMode="decimal" className={inputClass} value={draft.monthly_expense} onChange={(event) => setDraft((current) => ({ ...current, monthly_expense: event.target.value }))} />
        </label>
        <label className="text-[11px] text-ink-secondary">每月税后收入
          <input inputMode="decimal" className={inputClass} value={draft.monthly_income} onChange={(event) => setDraft((current) => ({ ...current, monthly_income: event.target.value }))} />
        </label>
        <label className="text-[11px] text-ink-secondary">币种
          <select className={inputClass} value={draft.currency} onChange={(event) => setDraft((current) => ({ ...current, currency: event.target.value as NetWorthCurrency }))}>
            {CURRENCIES.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
          </select>
        </label>
      </div>

      <h3 className="mt-4 text-xs font-semibold text-ink-secondary">
        目标配置（可投资资产，加起来 100%）
        {Math.abs(targetSum - 100) > 0.5 && <span className="ml-2 text-loss">现在是 {targetSum}%</span>}
      </h3>
      <div className="mt-1.5 grid grid-cols-4 gap-2">
        {(Object.keys(TARGET_LABELS) as TargetKey[]).map((key) => (
          <label key={key} className="text-[11px] text-ink-secondary">{TARGET_LABELS[key]} %
            <input inputMode="decimal" className={inputClass} value={draft.targets[key]} onChange={(event) => setDraft((current) => ({ ...current, targets: { ...current.targets, [key]: event.target.value } }))} />
          </label>
        ))}
      </div>
    </div>
  );
}

function ItemRow({ item, staleDays, onUpdate, onRemove }: {
  item: DraftItem;
  staleDays: number | null;
  onUpdate: (id: string, patch: Partial<DraftItem>) => void;
  onRemove: (id: string) => void;
}) {
  const isDebt = item.kind === 'liability';
  const labels = isDebt ? LIABILITY_LABELS : ASSET_LABELS;
  return (
    <div className="rounded-xl border border-neutral/30 bg-surface-base/40 p-2">
      <div className={`grid gap-2 ${isDebt ? 'grid-cols-2 md:grid-cols-[8rem_1fr_9rem_5rem_6rem_8rem_auto]' : 'grid-cols-2 md:grid-cols-[8rem_1fr_9rem_5rem_auto]'}`}>
        <select aria-label="类别" className={inputClass} value={item.category} onChange={(event) => onUpdate(item.id, { category: event.target.value as DraftItem['category'] })}>
          {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <input aria-label="名称" placeholder={isDebt ? '比如 招行房贷' : '比如 招行活期'} className={inputClass} value={item.name} onChange={(event) => onUpdate(item.id, { name: event.target.value })} />
        <input aria-label={isDebt ? '剩余本金' : '金额'} placeholder={isDebt ? '剩余本金' : '金额'} inputMode="decimal" className={inputClass} value={item.amount} onChange={(event) => onUpdate(item.id, { amount: event.target.value })} />
        <select aria-label="币种" className={inputClass} value={item.currency} onChange={(event) => onUpdate(item.id, { currency: event.target.value as NetWorthCurrency })}>
          {CURRENCIES.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
        </select>
        {isDebt && (
          <>
            <input aria-label="年利率" placeholder="年利率 %" inputMode="decimal" className={inputClass} value={item.rate_pct} onChange={(event) => onUpdate(item.id, { rate_pct: event.target.value })} />
            <input aria-label="月供" placeholder="月供" inputMode="decimal" className={inputClass} value={item.monthly_payment} onChange={(event) => onUpdate(item.id, { monthly_payment: event.target.value })} />
          </>
        )}
        <button type="button" aria-label="删除这一行" onClick={() => onRemove(item.id)} className="min-h-9 rounded-lg px-2 text-xs text-loss hover:bg-loss/10">删除</button>
      </div>
      {staleDays != null && <div className="mt-1 text-[11px] text-trim">{staleDays} 天没更新了，金额还对吗？</div>}
    </div>
  );
}
