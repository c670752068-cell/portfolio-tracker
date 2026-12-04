import { isCashEquivalent } from './assetClass';
import { leverageFactorFor } from './leverageMap';
import type { ExchangeRates, PortfolioMetrics, QuantAnalysisSnapshot } from './types';

/** 等效正股暴露，和总览卡片同一口径：期权 Delta 优先用服务器算的。 */
export function equivalentExposureUsd(metrics: PortfolioMetrics, snapshot?: QuantAnalysisSnapshot | null): number {
  const serverItems = snapshot?.option_exposure?.items ?? [];
  const serverDelta = snapshot?.option_exposure?.delta_exposure_usd;
  const optionDelta = serverItems.length > 0 && Number.isFinite(serverDelta)
    ? Math.abs(serverDelta ?? 0)
    : metrics.optionDeltaExposure;
  return metrics.plainEquityExposure + metrics.leveragedEtfExposure + optionDelta;
}

// ── 资产总值：股票账户（自动同步）+ 用户自己填的现金、黄金、房、车和负债 ──
// 所有金额在这里统一换成 USD 计算，显示时再按页面选的币种换算。

export type NetWorthCurrency = 'USD' | 'CNY' | 'HKD';
export type AssetCategory = 'cash' | 'gold' | 'property' | 'vehicle' | 'investment' | 'other_asset';
export type LiabilityCategory = 'mortgage' | 'car_loan' | 'consumer' | 'other_debt';
export type TargetKey = 'stock' | 'cash' | 'gold' | 'other';

export interface NetWorthItem {
  id: string;
  kind: 'asset' | 'liability';
  category: AssetCategory | LiabilityCategory;
  name: string;
  amount: number;
  currency: NetWorthCurrency;
  rate_pct: number | null;
  monthly_payment: number | null;
  updated_at: string;
}

export interface NetWorthProfile {
  monthly_expense: number | null;
  monthly_income: number | null;
  currency: NetWorthCurrency;
  targets: Record<TargetKey, number>;
}

export interface NetWorthStore {
  version: 1;
  revision: number;
  updated_at: string | null;
  items: NetWorthItem[];
  profile: NetWorthProfile;
}

export const ASSET_LABELS: Record<AssetCategory, string> = {
  cash: '现金 / 存款',
  gold: '黄金',
  property: '房产',
  vehicle: '汽车',
  investment: '其他投资',
  other_asset: '其他资产',
};

export const LIABILITY_LABELS: Record<LiabilityCategory, string> = {
  mortgage: '房贷',
  car_loan: '车贷',
  consumer: '信用卡 / 消费贷',
  other_debt: '其他借款',
};

export const TARGET_LABELS: Record<TargetKey, string> = {
  stock: '股票',
  cash: '现金',
  gold: '黄金',
  other: '其他投资',
};

export const DEFAULT_TARGETS: Record<TargetKey, number> = { stock: 60, cash: 30, gold: 10, other: 0 };

export function emptyNetWorthStore(): NetWorthStore {
  return {
    version: 1,
    revision: 0,
    updated_at: null,
    items: [],
    profile: { monthly_expense: null, monthly_income: null, currency: 'CNY', targets: { ...DEFAULT_TARGETS } },
  };
}

// ── 规则阈值（巴菲特 / 芒格的思路落成数字；改阈值只改这里）──
export const NET_WORTH_RULES = {
  /**
   * 各币种现金能拿到的收益（存款 / 货币基金 / SGOV）。贷款利率比它高，
   * 用这个币种的闲钱提前还贷就是稳赚差价；比它低就不值得提前还。
   */
  cashYieldPct: { USD: 4, CNY: 1.5, HKD: 3.5 } as Record<NetWorthCurrency, number>,
  /** 贷款利率至少比现金收益高这么多，才建议提前还（扣掉手续费和灵活性的代价） */
  prepayMinSpreadPp: 1,
  /** 利率达到这个就算高息债，先还清再谈投资。 */
  highInterestPct: 7,
  /** 负债 ÷ 总资产 */
  debtRatio: { watch: 0.3, danger: 0.5 },
  /** 股票等效暴露 ÷ 可动用净资产：超过 100% 就是在用借来的钱（或杠杆工具）买股票。 */
  exposure: { watch: 1.0, danger: 1.5 },
  /** 生活备用金能撑几个月的支出 + 月供（只算自己填的现金，不算股票账户里的 SGOV） */
  runwayMonths: { danger: 6, good: 12 },
  /** 现金占可投资资产超过「目标 + 这么多」，且股票还没超配，才算现金偏多。 */
  cashExcessPp: 15,
  /** 月供 ÷ 月收入 */
  paymentBurden: { watch: 0.3, danger: 0.45 },
  /** 压力测试净资产回撤 */
  stressLoss: { watch: 0.25, danger: 0.4 },
  /** 配置偏离目标多少个百分点要再平衡 */
  rebalancePp: 5,
  /** 房和车占总资产的比例 */
  illiquidShare: 0.7,
  /** 一行多少天没核对就提醒 */
  staleDays: 90,
} as const;

/** 2008 / 2000 一类大熊市的冲击：普通股票 −50%、3 倍 ETF −90%、期权 −90%、房产 −20%。 */
export const STRESS_SCENARIO = { stock: -0.5, leveraged: -0.9, option: -0.9, gold: 0, property: -0.2, vehicle: 0, investment: -0.3 } as const;

const NATIVE_SYMBOLS: Record<NetWorthCurrency, string> = { USD: '$', CNY: '¥', HKD: 'HK$' };

export function nativeMoney(amount: number, currency: NetWorthCurrency): string {
  return `${NATIVE_SYMBOLS[currency]}${Math.round(Math.abs(amount)).toLocaleString('en-US')}`;
}

export interface BrokerageBreakdown {
  /** 账户总值（含现金、现金类 ETF） */
  totalUsd: number;
  /** 现金 + 现金类 ETF（SGOV 等），现金为负时只算 0。这是「投资弹药」，不是生活备用金 */
  liquidityUsd: number;
  optionUsd: number;
  leveragedEtfUsd: number;
  /** 普通股票 / ETF（不含现金类、杠杆 ETF、期权） */
  plainEquityUsd: number;
  /** 股票部分的市值（普通股票 + 杠杆 ETF + 期权） */
  stockMarketUsd: number;
  /** 等效正股暴露（和总览卡片同一口径） */
  exposureUsd: number;
  leveragedEtfExposureUsd: number;
  optionExposureUsd: number;
  /** 券商现金为负 = 融资借款 */
  marginDebtUsd: number;
}

export function brokerageBreakdown(metrics: PortfolioMetrics, exposureUsd: number): BrokerageBreakdown {
  let optionUsd = 0;
  let leveragedEtfUsd = 0;
  let plainEquityUsd = 0;
  for (const metric of metrics.holdingsMetrics) {
    if (isCashEquivalent(metric.holding)) continue;
    if (metric.holding.assetType === 'option') optionUsd += metric.marketValue;
    else if (leverageFactorFor(metric.holding) > 1) leveragedEtfUsd += metric.marketValue;
    else plainEquityUsd += metric.marketValue;
  }
  const exposure = Math.max(0, exposureUsd);
  const leveragedEtfExposureUsd = Math.max(0, metrics.leveragedEtfExposure ?? leveragedEtfUsd * 3);
  const plainExposure = Math.max(0, metrics.plainEquityExposure ?? plainEquityUsd);
  return {
    totalUsd: metrics.totalValue,
    liquidityUsd: Math.max(0, metrics.cashValue) + metrics.cashEquivalentValue,
    optionUsd,
    leveragedEtfUsd,
    plainEquityUsd,
    stockMarketUsd: optionUsd + leveragedEtfUsd + plainEquityUsd,
    exposureUsd: exposure,
    leveragedEtfExposureUsd,
    optionExposureUsd: Math.max(0, exposure - plainExposure - leveragedEtfExposureUsd),
    marginDebtUsd: Math.max(0, -metrics.cashValue),
  };
}

/** rates[X] = 1 USD 换多少 X */
export function itemUsd(amount: number, currency: NetWorthCurrency, rates: ExchangeRates): number {
  const rate = rates[currency];
  return Number.isFinite(amount) && rate > 0 ? amount / rate : 0;
}

export interface ExposureCut {
  label: string;
  /** 要卖掉的市值 */
  sellUsd: number;
  /** 能降掉的等效暴露 */
  exposureCutUsd: number;
}

/**
 * 要降 excessUsd 的等效暴露，按「最省钱」的顺序卖：先卖 3 倍 ETF（卖 $1 少约 $3 暴露），
 * 再卖期权，最后才动普通股票。
 */
export function exposureCutPlan(brokerage: BrokerageBreakdown, excessUsd: number): ExposureCut[] {
  const plan: ExposureCut[] = [];
  let remaining = excessUsd;
  const sources = [
    { label: '3 倍 ETF', value: brokerage.leveragedEtfUsd, exposure: brokerage.leveragedEtfExposureUsd },
    { label: '期权', value: brokerage.optionUsd, exposure: brokerage.optionExposureUsd },
    { label: '普通股票', value: brokerage.plainEquityUsd, exposure: brokerage.plainEquityUsd },
  ];
  for (const source of sources) {
    if (remaining <= 0.5) break;
    if (source.value <= 0 || source.exposure <= 0) continue;
    const factor = source.exposure / source.value;
    const sellUsd = Math.min(source.value, remaining / factor);
    plan.push({ label: source.label, sellUsd, exposureCutUsd: sellUsd * factor });
    remaining -= sellUsd * factor;
  }
  return plan;
}

export type FindingLevel = 'good' | 'watch' | 'danger' | 'missing';

export interface NetWorthFinding {
  id: string;
  level: FindingLevel;
  title: string;
  /** 指标数值，比如「42%」「8.5 个月」 */
  metric: string;
  /** 一句话结论 */
  verdict: string;
  /** 依据：巴菲特 / 芒格的哪条思路 */
  why: string;
  /** 具体怎么做（带金额）；没事可做时为 null */
  action: string | null;
  /** 动作涉及的金额（USD） */
  actionUsd?: number;
}

export interface AllocationRow {
  key: TargetKey;
  /** 股票按等效暴露算，其余按市值 */
  usd: number;
  pct: number;
  targetPct: number;
  /** 正数 = 超配，负数 = 低配（百分点） */
  driftPp: number;
  /** 回到目标要调整的金额（USD）；正数 = 要减少，负数 = 要增加 */
  moveUsd: number;
}

export interface PrepayLoan {
  id: string;
  name: string;
  amount: number;
  currency: NetWorthCurrency;
  ratePct: number;
  monthlyPayment: number;
  /** 每年少付的利息减去这笔钱本来能拿的现金收益（原币种） */
  netSavingPerYear: number;
}

export interface PrepayPlan {
  loans: PrepayLoan[];
  /** 还完以后生活备用金还能撑几个月 */
  runwayAfter: number | null;
}

export interface StressResult {
  netWorthBefore: number;
  netWorthAfter: number;
  lossUsd: number;
  lossPct: number;
  debtRatioAfter: number;
  lines: { label: string; lossUsd: number }[];
}

export interface Diagnosis {
  /** 一句话总判断 */
  headline: string;
  /** 按先后顺序要做的事（最多 4 条），互相不打架 */
  steps: string[];
}

export interface NetWorthAnalysis {
  brokerage: BrokerageBreakdown;
  totalAssetsUsd: number;
  totalLiabilitiesUsd: number;
  netWorthUsd: number;
  /** 负债 ÷ 总资产 */
  debtRatio: number;
  /** 总资产 ÷ 净资产 */
  assetLeverage: number | null;
  /** 可投资资产（不含自住房和车） */
  investableUsd: number;
  /** 可动用净资产：可投资资产 − 投资类负债 − 房车资不抵债的部分 */
  liquidNetWorthUsd: number;
  /** 股票等效暴露 ÷ 可动用净资产 */
  exposureRatio: number | null;
  /** 自己填的现金（生活备用金） */
  personalCashUsd: number;
  /** 股票账户里的现金和 SGOV（投资弹药，不算备用金） */
  brokerCashUsd: number;
  monthlyOutflowUsd: number | null;
  /** 每月结余 = 收入 − 支出 − 月供 */
  monthlySurplusUsd: number | null;
  /** 生活备用金能撑几个月（不含 SGOV） */
  runwayMonths: number | null;
  allocation: AllocationRow[];
  exposureCuts: ExposureCut[];
  prepay: PrepayPlan;
  /** 有房贷没填房 / 有车贷没填车 */
  missingCollateral: string[];
  stress: StressResult;
  findings: NetWorthFinding[];
  diagnosis: Diagnosis;
  grade: { level: 'good' | 'watch' | 'danger'; label: string; dangers: number; watches: number; missing: number };
  /** 很久没核对的行，附带已经多少天没更新 */
  staleItems: (NetWorthItem & { days: number })[];
}

const LEVEL_ORDER: Record<FindingLevel, number> = { danger: 0, watch: 1, missing: 2, good: 3 };

function pct(value: number, digits = 0): string {
  return `${(value * 100).toFixed(digits)}%`;
}

function defaultMoney(value: number): string {
  return `$${Math.round(Math.abs(value)).toLocaleString('en-US')}`;
}

function sumBy(items: NetWorthItem[], rates: ExchangeRates, predicate: (item: NetWorthItem) => boolean): number {
  return items.filter(predicate).reduce((total, item) => total + itemUsd(item.amount, item.currency, rates), 0);
}

function loanName(item: NetWorthItem): string {
  const label = item.category === 'consumer' ? '消费贷' : LIABILITY_LABELS[item.category as LiabilityCategory];
  return item.name && item.name !== label ? `${label}（${item.name}）` : label;
}

/**
 * 提前还贷方案：利率比同币种现金收益高出足够多的贷款，按利率从高到低，
 * 用同币种的生活现金去还；每还一笔都要保证剩下的备用金仍够 12 个月
 * （还掉以后月供也少了，所以能撑的月数是重新算的）。
 */
function planPrepay({
  items, rates, personalCashUsd, monthlyOutflowUsd,
}: {
  items: NetWorthItem[];
  rates: ExchangeRates;
  personalCashUsd: number;
  monthlyOutflowUsd: number | null;
}): PrepayPlan {
  const rules = NET_WORTH_RULES;
  if (monthlyOutflowUsd == null) return { loans: [], runwayAfter: null };
  const cashByCurrency = new Map<NetWorthCurrency, number>();
  for (const item of items) {
    if (item.kind === 'asset' && item.category === 'cash') {
      cashByCurrency.set(item.currency, (cashByCurrency.get(item.currency) ?? 0) + item.amount);
    }
  }
  const candidates = items
    .filter((item) => item.kind === 'liability' && item.amount > 0 && item.rate_pct != null
      && item.rate_pct - rules.cashYieldPct[item.currency] >= rules.prepayMinSpreadPp)
    .sort((left, right) => (right.rate_pct ?? 0) - (left.rate_pct ?? 0));
  let cashUsd = personalCashUsd;
  let outflowUsd = monthlyOutflowUsd;
  const loans: PrepayLoan[] = [];
  for (const item of candidates) {
    const available = cashByCurrency.get(item.currency) ?? 0;
    if (available < item.amount) continue;
    const amountUsd = itemUsd(item.amount, item.currency, rates);
    const paymentUsd = itemUsd(item.monthly_payment ?? 0, item.currency, rates);
    const nextCash = cashUsd - amountUsd;
    const nextOutflow = Math.max(0, outflowUsd - paymentUsd);
    const nextRunway = nextOutflow > 0 ? nextCash / nextOutflow : Infinity;
    if (nextRunway < rules.runwayMonths.good) continue;
    cashByCurrency.set(item.currency, available - item.amount);
    cashUsd = nextCash;
    outflowUsd = nextOutflow;
    loans.push({
      id: item.id,
      name: loanName(item),
      amount: item.amount,
      currency: item.currency,
      ratePct: item.rate_pct ?? 0,
      monthlyPayment: item.monthly_payment ?? 0,
      netSavingPerYear: item.amount * ((item.rate_pct ?? 0) - rules.cashYieldPct[item.currency]) / 100,
    });
  }
  return { loans, runwayAfter: loans.length > 0 && outflowUsd > 0 ? cashUsd / outflowUsd : null };
}

export function analyzeNetWorth({
  store, metrics, exposureUsd, rates, now = new Date(), money = defaultMoney,
}: {
  store: NetWorthStore;
  metrics: PortfolioMetrics;
  exposureUsd: number;
  rates: ExchangeRates;
  now?: Date;
  /** 把 USD 金额格式化成页面当前币种（取绝对值、取整） */
  money?: (usd: number) => string;
}): NetWorthAnalysis {
  const rules = NET_WORTH_RULES;
  const usd = money;
  const brokerage = brokerageBreakdown(metrics, exposureUsd);
  const items = store.items;
  const assetSum = (category: AssetCategory) => sumBy(items, rates, (item) => item.kind === 'asset' && item.category === category);
  const debtSum = (category: LiabilityCategory) => sumBy(items, rates, (item) => item.kind === 'liability' && item.category === category);

  const personalCashUsd = assetSum('cash');
  const gold = assetSum('gold');
  const property = assetSum('property');
  const vehicle = assetSum('vehicle');
  const investment = assetSum('investment');
  const otherAsset = assetSum('other_asset');
  const mortgage = debtSum('mortgage');
  const carLoan = debtSum('car_loan');
  const consumer = debtSum('consumer');
  const otherDebt = debtSum('other_debt');

  // 有房贷却没填房、有车贷却没填车：负债率和杠杆会被算得过高，先提示补数据
  const missingCollateral = [
    ...(mortgage > 0 && property <= 0 ? ['房产'] : []),
    ...(carLoan > 0 && vehicle <= 0 ? ['汽车'] : []),
  ];

  // 券商现金为负时，账户总值已经扣掉了借款；还原成「资产 + 负债」两边各算一次
  const brokerageGross = brokerage.totalUsd + brokerage.marginDebtUsd;
  const totalAssetsUsd = brokerageGross + personalCashUsd + gold + property + vehicle + investment + otherAsset;
  const totalLiabilitiesUsd = mortgage + carLoan + consumer + otherDebt + brokerage.marginDebtUsd;
  const netWorthUsd = totalAssetsUsd - totalLiabilitiesUsd;
  const debtRatio = totalAssetsUsd > 0 ? totalLiabilitiesUsd / totalAssetsUsd : 0;
  const assetLeverage = netWorthUsd > 0 ? totalAssetsUsd / netWorthUsd : null;

  const brokerCashUsd = brokerage.liquidityUsd;
  const cashUsd = brokerCashUsd + personalCashUsd;
  const otherInvestUsd = investment + otherAsset;
  const investableUsd = brokerage.stockMarketUsd + cashUsd + gold + otherInvestUsd;
  // 房贷 / 车贷由房和车抵着；房车没填时先当作抵得住（另有「缺数据」提示），只扣资不抵债的部分
  const liquidNetWorthUsd = investableUsd
    - consumer - otherDebt - brokerage.marginDebtUsd
    - (property > 0 ? Math.max(0, mortgage - property) : 0)
    - (vehicle > 0 ? Math.max(0, carLoan - vehicle) : 0);
  const exposureRatio = liquidNetWorthUsd > 0 ? brokerage.exposureUsd / liquidNetWorthUsd : null;

  const profileCurrency = store.profile.currency;
  const monthlyPaymentsUsd = items
    .filter((item) => item.kind === 'liability' && item.monthly_payment != null)
    .reduce((total, item) => total + itemUsd(item.monthly_payment ?? 0, item.currency, rates), 0);
  const expenseUsd = store.profile.monthly_expense != null ? itemUsd(store.profile.monthly_expense, profileCurrency, rates) : null;
  const incomeUsd = store.profile.monthly_income != null ? itemUsd(store.profile.monthly_income, profileCurrency, rates) : null;
  const monthlyOutflowUsd = expenseUsd != null ? expenseUsd + monthlyPaymentsUsd : null;
  const monthlySurplusUsd = incomeUsd != null && monthlyOutflowUsd != null ? incomeUsd - monthlyOutflowUsd : null;
  // 备用金只算自己填的现金：股票账户里的 SGOV 随时可能变成股票，大跌时也不该指望它
  const runwayMonths = monthlyOutflowUsd != null && monthlyOutflowUsd > 0 ? personalCashUsd / monthlyOutflowUsd : null;
  const toProfile = (valueUsd: number) => nativeMoney(valueUsd * (rates[profileCurrency] || 1), profileCurrency);

  // ── 配置：股票按等效暴露算（3 倍 ETF、期权按实际风险），其余按市值 ──
  const buckets: Record<TargetKey, number> = { stock: brokerage.exposureUsd, cash: cashUsd, gold, other: otherInvestUsd };
  const allocation: AllocationRow[] = (Object.keys(TARGET_LABELS) as TargetKey[]).map((key) => {
    const value = buckets[key];
    const share = investableUsd > 0 ? value / investableUsd : 0;
    const targetPct = store.profile.targets[key] ?? 0;
    return { key, usd: value, pct: share, targetPct, driftPp: share * 100 - targetPct, moveUsd: value - investableUsd * targetPct / 100 };
  });
  const row = (key: TargetKey) => allocation.find((entry) => entry.key === key) as AllocationRow;
  const stockOver = row('stock').driftPp >= rules.rebalancePp;
  // 一项「其他投资」都没填时，这个目标多半是默认值，不拿它催用户去买东西
  const hasOther = otherInvestUsd > 0;
  const tracked = (entry: AllocationRow) => entry.key !== 'other' || hasOther;

  // ── 压力测试 ──
  const stressLines = [
    { label: '普通股票 / ETF −50%', lossUsd: brokerage.plainEquityUsd * -STRESS_SCENARIO.stock },
    { label: '3 倍 ETF −90%', lossUsd: brokerage.leveragedEtfUsd * -STRESS_SCENARIO.leveraged },
    { label: '期权 −90%', lossUsd: brokerage.optionUsd * -STRESS_SCENARIO.option },
    { label: '房产 −20%', lossUsd: property * -STRESS_SCENARIO.property },
    { label: '其他投资 −30%', lossUsd: otherInvestUsd * -STRESS_SCENARIO.investment },
  ].filter((line) => line.lossUsd > 0.5);
  const stressLoss = stressLines.reduce((total, line) => total + line.lossUsd, 0);
  const stress: StressResult = {
    netWorthBefore: netWorthUsd,
    netWorthAfter: netWorthUsd - stressLoss,
    lossUsd: stressLoss,
    lossPct: netWorthUsd > 0 ? stressLoss / netWorthUsd : 1,
    debtRatioAfter: totalAssetsUsd - stressLoss > 0 ? totalLiabilitiesUsd / (totalAssetsUsd - stressLoss) : 1,
    lines: stressLines,
  };

  const findings: NetWorthFinding[] = [];

  // 0. 缺抵押物
  if (missingCollateral.length > 0) {
    findings.push({
      id: 'collateral', level: 'missing', title: '房产 / 汽车没填', metric: `缺${missingCollateral.join('、')}`,
      verdict: `有${mortgage > 0 && property <= 0 ? '房贷' : ''}${missingCollateral.length === 2 ? '和' : ''}${carLoan > 0 && vehicle <= 0 ? '车贷' : ''}，但没填对应的${missingCollateral.join('和')}市值，负债率会被算得偏高`,
      why: '先把账算对，再做判断：只算负债不算抵押物，会把一个健康的家庭算成负债累累。',
      action: `点「+ ${missingCollateral.join('」「+ ')}」填上现在大概能卖多少钱`,
    });
  }

  // 1. 股票杠杆：暴露 ÷ 可动用净资产
  let exposureCuts: ExposureCut[] = [];
  if (exposureRatio == null) {
    findings.push({
      id: 'exposure', level: 'danger', title: '股票杠杆', metric: '净资产 ≤ 0',
      verdict: '扣掉负债后可动用的钱已经不是正数，任何股票仓位都等于借钱买',
      why: '芒格：让聪明人破产的就三样——酒、女人、杠杆。',
      action: '先停止加仓，用现金还掉投资类负债',
    });
  } else {
    const level: FindingLevel = exposureRatio > rules.exposure.danger ? 'danger' : exposureRatio > rules.exposure.watch ? 'watch' : 'good';
    const excess = brokerage.exposureUsd - liquidNetWorthUsd;
    exposureCuts = level === 'good' ? [] : exposureCutPlan(brokerage, excess);
    const cutText = exposureCuts.map((cut) => `卖约 ${usd(cut.sellUsd)} ${cut.label}（少 ${usd(cut.exposureCutUsd)} 暴露）`).join(' + ');
    const amplified = brokerage.leveragedEtfExposureUsd + brokerage.optionExposureUsd;
    const amplifiedNote = amplified > 0
      ? `；其中 ${usd(amplified)} 是 3 倍 ETF 和期权放大出来的（它们市值只有 ${usd(brokerage.leveragedEtfUsd + brokerage.optionUsd)}）`
      : '';
    findings.push({
      id: 'exposure', level, title: '股票杠杆', metric: pct(exposureRatio),
      verdict: level === 'good'
        ? `股票等效暴露 ${usd(brokerage.exposureUsd)}，没超过你能动用的净资产 ${usd(liquidNetWorthUsd)}，没借钱${amplifiedNote}`
        : `股票市值只有 ${usd(brokerage.stockMarketUsd)}，但 3 倍 ETF 和期权把实际暴露放大到 ${usd(brokerage.exposureUsd)}，比你所有能动用的钱还多 ${usd(excess)}`,
      why: '芒格：让聪明人破产的就三样——酒、女人、杠杆。巴菲特：有能力的人不需要借钱，没能力的人借了钱只会死得更快。',
      action: level === 'good' ? null : `${cutText}，暴露就回到 100% 以内；不动 QQQM 定投`,
      actionUsd: level === 'good' ? undefined : excess,
    });
  }

  // 2. 负债率（没填房车时只提示，不下结论）
  {
    const collateralMissing = missingCollateral.length > 0;
    const raw: FindingLevel = debtRatio >= rules.debtRatio.danger ? 'danger' : debtRatio >= rules.debtRatio.watch ? 'watch' : 'good';
    const level: FindingLevel = collateralMissing && raw !== 'good' ? 'missing' : raw;
    const payDown = Math.max(0, (totalLiabilitiesUsd - rules.debtRatio.watch * totalAssetsUsd) / (1 - rules.debtRatio.watch));
    findings.push({
      id: 'debt_ratio', level, title: '负债率', metric: pct(debtRatio),
      verdict: totalLiabilitiesUsd <= 0
        ? '没有负债，这是最能睡好觉的状态'
        : collateralMissing && raw !== 'good'
          ? `总负债 ${usd(totalLiabilitiesUsd)}，但房 / 车没填，${pct(debtRatio)} 偏高不准；填上以后再看`
          : level === 'good' ? `总负债 ${usd(totalLiabilitiesUsd)}，占总资产 ${pct(debtRatio)}，在安全范围` : `总负债占总资产 ${pct(debtRatio)}，资产一跌，负债不会跟着跌`,
      why: '巴菲特：为了得到你不需要的东西，去冒失去你已经拥有、而且需要的东西的风险，是愚蠢的。',
      action: level === 'watch' || level === 'danger' ? `用现金还掉约 ${usd(payDown)} 负债，负债率回到 30% 以下` : null,
      actionUsd: level === 'watch' || level === 'danger' ? payDown : undefined,
    });
  }

  // 3. 生活备用金（不含 SGOV）
  if (runwayMonths == null) {
    findings.push({
      id: 'runway', level: 'missing', title: '生活备用金能撑几个月', metric: '缺月支出',
      verdict: '填上「每月生活支出」，才能算出备用金能撑多久、会不会被迫卖股票',
      why: '巴菲特：现金就像氧气，99% 的时间感觉不到，缺了才致命。伯克希尔永远留足现金，绝不让自己被迫卖出。',
      action: null,
    });
  } else {
    const level: FindingLevel = runwayMonths < rules.runwayMonths.danger ? 'danger' : runwayMonths < rules.runwayMonths.good ? 'watch' : 'good';
    const shortfall = Math.max(0, (monthlyOutflowUsd ?? 0) * rules.runwayMonths.good - personalCashUsd);
    const brokerNote = brokerCashUsd > 0 ? `；股票账户里的现金和 SGOV ${usd(brokerCashUsd)} 是投资弹药，不算在内` : '';
    findings.push({
      id: 'runway', level, title: '生活备用金能撑几个月', metric: `${runwayMonths.toFixed(1)} 个月`,
      verdict: `自己的现金 ${toProfile(personalCashUsd)} ÷ 每月支出加月供 ${toProfile(monthlyOutflowUsd ?? 0)}${brokerNote}`,
      why: '巴菲特：现金就像氧气，99% 的时间感觉不到，缺了才致命。伯克希尔永远留足现金，绝不让自己被迫卖出。',
      action: level === 'good' ? null : `生活现金再补 ${toProfile(shortfall)}，凑够 12 个月；在这之前不加仓`,
      actionUsd: level === 'good' ? undefined : shortfall,
    });
  }

  // 4. 储蓄率 / 每月结余
  if (monthlySurplusUsd != null && incomeUsd != null && incomeUsd > 0) {
    const rate = monthlySurplusUsd / incomeUsd;
    const level: FindingLevel = monthlySurplusUsd < 0 ? 'danger' : rate < 0.2 ? 'watch' : 'good';
    findings.push({
      id: 'savings', level, title: '每月结余', metric: `${pct(rate)} 储蓄率`,
      verdict: monthlySurplusUsd < 0
        ? `每月入不敷出 ${toProfile(-monthlySurplusUsd)}，在吃老本`
        : `每月收入减支出和月供，结余 ${toProfile(monthlySurplusUsd)}${level === 'good' ? '——这是你最强的武器：补黄金、补备用金都用新钱，不用动股票' : ''}`,
      why: '芒格：花得比赚得少，把差额用来投资，坚持下去，你就会变得富有。',
      action: monthlySurplusUsd < 0 ? '先把支出压到收入以下，再谈投资' : level === 'watch' ? '储蓄率争取到 20% 以上' : null,
    });
  }

  // 5. 现金是否偏多（股票没超配、备用金又够时才提）
  {
    const cashRow = row('cash');
    if (!stockOver && runwayMonths != null && runwayMonths >= rules.runwayMonths.good && cashRow.driftPp > rules.cashExcessPp) {
      const deployable = Math.max(0, Math.min(cashRow.moveUsd, -row('stock').moveUsd));
      findings.push({
        id: 'cash_drag', level: 'watch', title: '现金偏多', metric: pct(cashRow.pct),
        verdict: `现金占可投资资产 ${pct(cashRow.pct)}，比目标 ${cashRow.targetPct}% 高 ${cashRow.driftPp.toFixed(0)} 个百分点；长期放着跑不赢通胀`,
        why: '巴菲特：长期看现金是最差的资产之一，但在恐慌时它是最值钱的期权——所以多出来的现金是「弹药」，不是「手痒的理由」。',
        action: deployable > 0 ? `多出的约 ${usd(deployable)} 按 TQQQ 分档 / QQQM 定投规则分批用，不要一次性买` : null,
        actionUsd: deployable,
      });
    }
  }

  // 6. 贷款利率 + 提前还款
  const prepay = planPrepay({ items, rates, personalCashUsd, monthlyOutflowUsd });
  {
    const debts = items.filter((item) => item.kind === 'liability' && item.amount > 0);
    if (debts.length > 0) {
      const missingRate = debts.filter((item) => item.rate_pct == null);
      const high = debts.filter((item) => (item.rate_pct ?? 0) >= rules.highInterestPct)
        .sort((left, right) => (right.rate_pct ?? 0) - (left.rate_pct ?? 0));
      const spread = debts.filter((item) => item.rate_pct != null
        && item.rate_pct - rules.cashYieldPct[item.currency] >= rules.prepayMinSpreadPp);
      const highUsd = high.reduce((total, item) => total + itemUsd(item.amount, item.currency, rates), 0);
      const loanList = (list: { name: string; amount: number; currency: NetWorthCurrency; ratePct: number }[]) =>
        list.map((loan) => `${loan.name} ${nativeMoney(loan.amount, loan.currency)}（${loan.ratePct}%）`).join('、');
      let finding: NetWorthFinding;
      if (high.length > 0) {
        finding = {
          id: 'interest', level: 'danger', title: '贷款利率', metric: `${high.length} 笔高息`,
          verdict: `${loanList(high.map((item) => ({ name: loanName(item), amount: item.amount, currency: item.currency, ratePct: item.rate_pct ?? 0 })))}：利率 ≥ ${rules.highInterestPct}%，没有哪种投资能长期稳定跑赢它`,
          why: '巴菲特：如果我借钱的利率是 18%，我也没法靠投资赚回来。先还贵的债，就是最确定的投资回报。',
          action: `先还高息债（共 ${usd(highUsd)}），还完之前不买 TQQQ 和期权`,
          actionUsd: highUsd,
        };
      } else if (prepay.loans.length > 0) {
        const byCurrency = new Map<NetWorthCurrency, { amount: number; monthly: number; saving: number }>();
        for (const loan of prepay.loans) {
          const entry = byCurrency.get(loan.currency) ?? { amount: 0, monthly: 0, saving: 0 };
          entry.amount += loan.amount; entry.monthly += loan.monthlyPayment; entry.saving += loan.netSavingPerYear;
          byCurrency.set(loan.currency, entry);
        }
        const totals = [...byCurrency.entries()].map(([currency, entry]) =>
          `共 ${nativeMoney(entry.amount, currency)}，每月少还 ${nativeMoney(entry.monthly, currency)}，每年净省约 ${nativeMoney(entry.saving, currency)} 利息`).join('；');
        const yieldText = [...new Set(prepay.loans.map((loan) => loan.currency))]
          .map((currency) => `${currency === 'CNY' ? '人民币' : currency}现金只能拿约 ${rules.cashYieldPct[currency]}%`).join('，');
        finding = {
          id: 'interest', level: 'watch', title: '可以提前还贷', metric: `${prepay.loans.length} 笔`,
          verdict: `${yieldText}，贷款却付 ${prepay.loans.map((loan) => `${loan.ratePct}%`).join(' / ')}——闲钱放着等于每年白付差价`,
          why: '巴菲特：先还贵的债，就是最确定的投资回报。芒格：能用确定的小收益消灭不确定的风险，就别犹豫。',
          action: `用生活现金提前还 ${loanList(prepay.loans)}，${totals}；还完备用金仍够 ${prepay.runwayAfter?.toFixed(1) ?? '—'} 个月。先问银行有没有违约金`,
        };
      } else if (spread.length > 0) {
        finding = {
          id: 'interest', level: 'good', title: '贷款利率', metric: '暂不提前还',
          verdict: `${spread.map((item) => `${loanName(item)} ${item.rate_pct}%`).join('、')} 比现金收益高，但现金只够做备用金，先不提前还`,
          why: '巴菲特：先还贵的债是最确定的回报——但前提是不动用保命的现金。',
          action: null,
        };
      } else if (missingRate.length > 0) {
        finding = {
          id: 'interest', level: 'missing', title: '贷款利率', metric: '缺利率',
          verdict: `有 ${missingRate.length} 笔负债没填年利率，填上才能判断要不要提前还`,
          why: '巴菲特：先还贵的债，就是最确定的投资回报。',
          action: null,
        };
      } else {
        finding = {
          id: 'interest', level: 'good', title: '贷款利率', metric: '都是低息',
          verdict: '贷款利率都不比现金收益高多少，不急着提前还，留着现金更灵活',
          why: '巴菲特：先还贵的债，就是最确定的投资回报；便宜的长期债不急。',
          action: null,
        };
      }
      findings.push(finding);
    }
  }

  // 7. 月供压力
  if (monthlyPaymentsUsd > 0) {
    if (incomeUsd == null || incomeUsd <= 0) {
      findings.push({
        id: 'payment_burden', level: 'missing', title: '月供压力', metric: '缺月收入',
        verdict: '填上「每月收入」，才能算月供占收入多少',
        why: '芒格：先保证自己不会被逼到墙角，再去谈赚钱。',
        action: null,
      });
    } else {
      const burden = monthlyPaymentsUsd / incomeUsd;
      const level: FindingLevel = burden > rules.paymentBurden.danger ? 'danger' : burden > rules.paymentBurden.watch ? 'watch' : 'good';
      findings.push({
        id: 'payment_burden', level, title: '月供压力', metric: pct(burden),
        verdict: level === 'good' ? `月供 ${toProfile(monthlyPaymentsUsd)} 占收入 ${pct(burden)}，现金流宽松` : `月供占收入 ${pct(burden)}，收入一有波动就会很紧`,
        why: '芒格：先保证自己不会被逼到墙角，再去谈赚钱。',
        action: level === 'good' ? null : '暂停新增负债；有余钱先提前还月供最高、利率最高的那笔',
      });
    }
  }

  // 8. 压力测试
  {
    const level: FindingLevel = stress.netWorthAfter <= 0 || stress.lossPct > rules.stressLoss.danger
      ? 'danger' : stress.lossPct > rules.stressLoss.watch ? 'watch' : 'good';
    const leveragedLoss = brokerage.leveragedEtfUsd * -STRESS_SCENARIO.leveraged + brokerage.optionUsd * -STRESS_SCENARIO.option;
    findings.push({
      id: 'stress', level, title: '大熊市压力测试', metric: `−${pct(stress.lossPct)}`,
      verdict: `再来一次 2008：净资产从 ${usd(stress.netWorthBefore)} 变成 ${usd(stress.netWorthAfter)}，少 ${usd(stress.lossUsd)}${leveragedLoss > 0 ? `，其中 ${usd(leveragedLoss)} 来自只占 ${pct((brokerage.leveragedEtfUsd + brokerage.optionUsd) / Math.max(1, investableUsd))} 的 3 倍 ETF 和期权` : ''}`,
      why: '芒格：一个世纪里股票腰斩会发生两三次，如果你不能心平气和地面对，就只配拿平庸的回报。关键是：跌的时候你不能被迫卖。',
      action: level === 'good' ? null : '3 倍 ETF 和期权用很少的钱带来大部分亏损，减它们最划算',
    });
  }

  // 9. 再平衡（股票按等效暴露；超配时绝不建议用现金补股票）
  let targetCuts: ExposureCut[] = [];
  if (investableUsd > 0) {
    const off = allocation.filter((entry) => tracked(entry) && Math.abs(entry.driftPp) >= rules.rebalancePp);
    const under = off.filter((entry) => entry.moveUsd < 0 && !(entry.key === 'stock'));
    const parts: string[] = [];
    if (stockOver) {
      targetCuts = exposureCutPlan(brokerage, row('stock').moveUsd);
      parts.push(`股票按实际暴露超配 ${usd(row('stock').moveUsd)}：${targetCuts.map((cut) => `卖约 ${usd(cut.sellUsd)} ${cut.label}`).join(' + ')} 就回到目标——先减杠杆，不卖 QQQM`);
    }
    else if (row('stock').driftPp <= -rules.rebalancePp) parts.push(`股票少 ${usd(row('stock').moveUsd)}：按 QQQM 定投和分档规则慢慢补`);
    if (under.length > 0) {
      const fill = under.map((entry) => `${TARGET_LABELS[entry.key]}少 ${usd(entry.moveUsd)}`).join('、');
      const need = under.reduce((total, entry) => total - entry.moveUsd, 0);
      const months = monthlySurplusUsd != null && monthlySurplusUsd > 0 ? need / monthlySurplusUsd : null;
      parts.push(`${fill}：用每月结余补${months != null ? `，大约 ${Math.max(1, Math.ceil(months))} 个月补齐` : ''}`);
    }
    if (stockOver && row('cash').driftPp >= rules.rebalancePp) parts.push('现金看着多，但它在给杠杆兜底，不要拿去买股票');
    findings.push({
      id: 'rebalance', level: off.length > 0 ? 'watch' : 'good', title: '配置是否偏离目标',
      metric: off.length > 0 ? `${off.length} 项偏离` : '在目标附近',
      verdict: off.length > 0
        ? off.map((entry) => `${TARGET_LABELS[entry.key]} ${pct(entry.pct)}（目标 ${entry.targetPct}%）`).join('，') + '——股票按实际暴露算，3 倍 ETF 算 3 倍'
        : `各类资产都在目标 ±${rules.rebalancePp} 个百分点以内`,
      why: '巴菲特给家人的安排是 90% 指数 + 10% 短债：比例事先定好、机械执行，不靠感觉，也不靠预测。',
      action: parts.length > 0 ? parts.join('；') : null,
    });
  }

  // 10. 不能变现的资产占比
  if (totalAssetsUsd > 0 && (property + vehicle) / totalAssetsUsd > rules.illiquidShare) {
    findings.push({
      id: 'illiquid', level: 'watch', title: '资产能不能变现', metric: pct((property + vehicle) / totalAssetsUsd),
      verdict: `房和车占总资产 ${pct((property + vehicle) / totalAssetsUsd)}，账面富有，但急用钱时拿不出来`,
      why: '巴菲特：永远不要让自己处于需要依赖陌生人善意的境地。',
      action: '新增的钱优先放流动资产（现金 / 指数基金），不要再增加房车类资产',
    });
  }

  findings.sort((left, right) => LEVEL_ORDER[left.level] - LEVEL_ORDER[right.level]);
  const dangers = findings.filter((item) => item.level === 'danger').length;
  const watches = findings.filter((item) => item.level === 'watch').length;
  const missing = findings.filter((item) => item.level === 'missing').length;
  const grade = dangers > 0
    ? { level: 'danger' as const, label: '危险' }
    : watches > 0 ? { level: 'watch' as const, label: '需注意' } : { level: 'good' as const, label: '健康' };

  const diagnosis = buildDiagnosis({
    findings, exposureRatio, exposureCuts, targetCuts, runwayMonths, monthlySurplusUsd, prepay, missingCollateral,
    allocation: allocation.filter(tracked), stockOver, stress, brokerage, investableUsd, usd, toProfile,
  });

  const staleCutoff = +now - rules.staleDays * 86_400_000;
  const staleItems = items
    .filter((item) => Date.parse(item.updated_at) < staleCutoff)
    .map((item) => ({ ...item, days: Math.floor((+now - Date.parse(item.updated_at)) / 86_400_000) }));

  return {
    brokerage,
    totalAssetsUsd,
    totalLiabilitiesUsd,
    netWorthUsd,
    debtRatio,
    assetLeverage,
    investableUsd,
    liquidNetWorthUsd,
    exposureRatio,
    personalCashUsd,
    brokerCashUsd,
    monthlyOutflowUsd,
    monthlySurplusUsd,
    runwayMonths,
    allocation,
    exposureCuts,
    prepay,
    missingCollateral,
    stress,
    findings,
    diagnosis,
    grade: { ...grade, dangers, watches, missing },
    staleItems,
  };
}

/**
 * 把逐项体检串成一个判断和先后顺序：先补数据、再降杠杆、再保备用金、再还贷、最后用新钱调配置。
 * 顺序本身就是规则——前面的没做完，后面的不该做（比如股票超配时，就不该用现金加仓）。
 */
function buildDiagnosis({
  findings, exposureRatio, exposureCuts, targetCuts, runwayMonths, monthlySurplusUsd, prepay, missingCollateral,
  allocation, stockOver, stress, brokerage, investableUsd, usd, toProfile,
}: {
  findings: NetWorthFinding[];
  exposureRatio: number | null;
  exposureCuts: ExposureCut[];
  targetCuts: ExposureCut[];
  runwayMonths: number | null;
  monthlySurplusUsd: number | null;
  prepay: PrepayPlan;
  missingCollateral: string[];
  allocation: AllocationRow[];
  stockOver: boolean;
  stress: StressResult;
  brokerage: BrokerageBreakdown;
  investableUsd: number;
  usd: (value: number) => string;
  toProfile: (valueUsd: number) => string;
}): Diagnosis {
  const rules = NET_WORTH_RULES;
  const level = (id: string) => findings.find((finding) => finding.id === id)?.level;
  const leveraged = exposureRatio == null || exposureRatio > rules.exposure.watch;
  const runwayOk = runwayMonths != null && runwayMonths >= rules.runwayMonths.good;
  const surplus = monthlySurplusUsd != null && monthlySurplusUsd > 0 ? monthlySurplusUsd : null;
  const stockRow = allocation.find((entry) => entry.key === 'stock');
  const steps: string[] = [];

  if (missingCollateral.length > 0) steps.push(`补上${missingCollateral.join('和')}的市值，负债率才算得准`);
  if (level('interest') === 'danger') steps.push('先还掉利率 ≥ 7% 的高息债，还完之前不买 TQQQ 和期权');
  if (runwayMonths != null && !runwayOk) steps.push('生活备用金凑够 12 个月，在这之前不加仓');
  const cuts = leveraged ? exposureCuts : stockOver ? targetCuts : [];
  if (cuts.length > 0) {
    steps.push(`${leveraged ? '降杠杆' : `股票降回目标 ${stockRow?.targetPct ?? ''}%`}：${cuts.map((cut) => `卖约 ${usd(cut.sellUsd)} ${cut.label}`).join(' + ')}，不卖 QQQM`);
  }
  if (prepay.loans.length > 0) {
    steps.push(`用生活现金提前还 ${prepay.loans.map((loan) => `${loan.name} ${nativeMoney(loan.amount, loan.currency)}`).join('、')}，每月少还 ${prepay.loans.map((loan) => nativeMoney(loan.monthlyPayment, loan.currency)).join(' + ')}（先问银行有没有违约金）`);
  }
  const under = allocation.filter((entry) => entry.key !== 'stock' && entry.driftPp <= -rules.rebalancePp);
  if (surplus != null) {
    if (under.length > 0) steps.push(`每月结余 ${toProfile(surplus)} 先补${under.map((entry) => TARGET_LABELS[entry.key]).join('、')}${stockOver ? '，不加股票' : ''}`);
    else if (stockOver || leveraged) steps.push(`每月结余 ${toProfile(surplus)} 先存着，股票回到目标以内再按定投规则投`);
  } else if (stockOver || leveraged) {
    steps.push('现金看着多，但它在给杠杆兜底，不要拿去买股票');
  }

  const leveragedLoss = brokerage.leveragedEtfUsd * -STRESS_SCENARIO.leveraged + brokerage.optionUsd * -STRESS_SCENARIO.option;
  const leveragedShare = investableUsd > 0 ? (brokerage.leveragedEtfUsd + brokerage.optionUsd) / investableUsd : 0;
  const base = runwayOk
    ? `家底稳：生活备用金够 ${runwayMonths?.toFixed(0)} 个月${surplus != null ? `，每月还结余 ${toProfile(surplus)}` : ''}。`
    : '';
  let headline: string;
  if (runwayMonths != null && !runwayOk) {
    headline = `最要紧的是生活备用金：只够 ${runwayMonths.toFixed(1)} 个月，万一收入断了又碰上大跌，就得在最低点卖股票。`;
  } else if (leveraged) {
    headline = `${base}真正的风险是杠杆：股票实际暴露是你能动用的钱的 ${exposureRatio == null ? '—' : pct(exposureRatio)}，等于在借钱炒股。`;
  } else if (stockOver && stockRow) {
    headline = `${base}风险集中在股票账户：按实际暴露，股票占可投资资产 ${pct(stockRow.pct)}（目标 ${stockRow.targetPct}%）`
      + (leveragedLoss > 0 ? `。再来一次 2008，净资产少 ${pct(stress.lossPct)}，其中 ${usd(leveragedLoss)} 来自只占 ${pct(leveragedShare)} 的 3 倍 ETF 和期权。` : '。');
  } else if (findings.some((finding) => finding.level === 'danger')) {
    headline = `${base}有一处危险，按下面的顺序处理。`;
  } else if (findings.every((finding) => finding.level === 'good')) {
    headline = '整体健康：没有杠杆、备用金充足、负债便宜。接下来按目标配置用新钱慢慢调就行。';
  } else if (findings.every((finding) => finding.level === 'good' || finding.level === 'missing')) {
    headline = `${base}看起来不错，但还缺几项数据，补齐后判断更准。`;
  } else {
    headline = `${base}整体还行，有几处可以做得更好，按下面的顺序来。`;
  }
  return { headline, steps: steps.slice(0, 5) };
}

// ── 读写接口 ──
const WRITE_HEADERS = { 'Content-Type': 'application/json', 'X-Decision-Log': '1' } as const;

async function unwrap(response: Response): Promise<NetWorthStore> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body?.error?.message || `保存失败（${response.status}）`) as Error & { latest?: NetWorthStore };
    if (body?.netWorth) error.latest = body.netWorth as NetWorthStore;
    throw error;
  }
  return body.netWorth as NetWorthStore;
}

export async function fetchNetWorth(endpoint: string, signal?: AbortSignal): Promise<NetWorthStore> {
  return unwrap(await fetch(endpoint, { cache: 'no-store', signal }));
}

export async function saveNetWorth(endpoint: string, store: NetWorthStore): Promise<NetWorthStore> {
  return unwrap(await fetch(endpoint, {
    method: 'PUT',
    headers: WRITE_HEADERS,
    body: JSON.stringify({ revision: store.revision, items: store.items, profile: store.profile }),
  }));
}
