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

export const DEFAULT_TARGETS: Record<TargetKey, number> = { stock: 60, cash: 25, gold: 10, other: 5 };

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
  /** 无风险收益参考（SGOV 一类短债），贷款利率高于它，提前还款就是稳赚。 */
  riskFreePct: 4,
  /** 利率达到这个就算高息债，先还清再谈投资。 */
  highInterestPct: 7,
  /** 负债 ÷ 总资产 */
  debtRatio: { watch: 0.3, danger: 0.5 },
  /** 股票等效暴露 ÷ 可动用净资产：超过 100% 就是在用借来的钱（或杠杆工具）买股票。 */
  exposure: { watch: 1.0, danger: 1.5 },
  /** 现金能撑几个月的支出 + 月供 */
  runwayMonths: { danger: 6, good: 12 },
  /** 现金占可投资资产超过「目标 + 这么多」且已经够 12 个月，就算现金偏多。 */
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

export interface BrokerageBreakdown {
  /** 账户总值（含现金、现金类 ETF） */
  totalUsd: number;
  /** 现金 + 现金类 ETF（SGOV 等），现金为负时只算 0 */
  liquidityUsd: number;
  optionUsd: number;
  leveragedEtfUsd: number;
  /** 普通股票 / ETF（不含现金类、杠杆 ETF、期权） */
  plainEquityUsd: number;
  /** 等效正股暴露（和总览卡片同一口径） */
  exposureUsd: number;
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
  const marginDebtUsd = Math.max(0, -metrics.cashValue);
  return {
    totalUsd: metrics.totalValue,
    liquidityUsd: Math.max(0, metrics.cashValue) + metrics.cashEquivalentValue,
    optionUsd,
    leveragedEtfUsd,
    plainEquityUsd,
    exposureUsd: Math.max(0, exposureUsd),
    marginDebtUsd,
  };
}

/** rates[X] = 1 USD 换多少 X */
export function itemUsd(amount: number, currency: NetWorthCurrency, rates: ExchangeRates): number {
  const rate = rates[currency];
  return Number.isFinite(amount) && rate > 0 ? amount / rate : 0;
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
  /** 具体怎么做（带金额，USD）；没事可做时为 null */
  action: string | null;
  /** 动作涉及的金额（USD），给页面换算币种用 */
  actionUsd?: number;
}

export interface AllocationRow {
  key: TargetKey;
  usd: number;
  pct: number;
  targetPct: number;
  /** 正数 = 超配，负数 = 低配（百分点） */
  driftPp: number;
  /** 回到目标要调整的金额（USD）；正数 = 要减少，负数 = 要增加 */
  moveUsd: number;
}

export interface StressResult {
  netWorthBefore: number;
  netWorthAfter: number;
  lossUsd: number;
  lossPct: number;
  debtRatioAfter: number;
  lines: { label: string; lossUsd: number }[];
}

export interface NetWorthAnalysis {
  brokerage: BrokerageBreakdown;
  assets: { key: string; label: string; usd: number; auto: boolean }[];
  liabilities: { key: string; label: string; usd: number; ratePct: number | null; monthlyUsd: number | null }[];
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
  cashUsd: number;
  monthlyOutflowUsd: number | null;
  runwayMonths: number | null;
  allocation: AllocationRow[];
  stress: StressResult;
  findings: NetWorthFinding[];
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

  const manualCash = assetSum('cash');
  const gold = assetSum('gold');
  const property = assetSum('property');
  const vehicle = assetSum('vehicle');
  const investment = assetSum('investment');
  const otherAsset = assetSum('other_asset');
  const mortgage = debtSum('mortgage');
  const carLoan = debtSum('car_loan');
  const consumer = debtSum('consumer');
  const otherDebt = debtSum('other_debt');

  // 券商现金为负时，账户总值已经扣掉了借款；还原成「资产 + 负债」两边各算一次
  const brokerageGross = brokerage.totalUsd + brokerage.marginDebtUsd;
  const totalAssetsUsd = brokerageGross + manualCash + gold + property + vehicle + investment + otherAsset;
  const totalLiabilitiesUsd = mortgage + carLoan + consumer + otherDebt + brokerage.marginDebtUsd;
  const netWorthUsd = totalAssetsUsd - totalLiabilitiesUsd;
  const debtRatio = totalAssetsUsd > 0 ? totalLiabilitiesUsd / totalAssetsUsd : 0;
  const assetLeverage = netWorthUsd > 0 ? totalAssetsUsd / netWorthUsd : null;

  const cashUsd = brokerage.liquidityUsd + manualCash;
  const stockUsd = brokerageGross - brokerage.liquidityUsd;
  const otherInvestUsd = investment + otherAsset;
  const investableUsd = stockUsd + cashUsd + gold + otherInvestUsd;
  const liquidNetWorthUsd = investableUsd
    - consumer - otherDebt - brokerage.marginDebtUsd
    - Math.max(0, mortgage - property)
    - Math.max(0, carLoan - vehicle);
  const exposureRatio = liquidNetWorthUsd > 0 ? brokerage.exposureUsd / liquidNetWorthUsd : null;

  const profileRate = store.profile.currency;
  const monthlyPaymentsUsd = items
    .filter((item) => item.kind === 'liability' && item.monthly_payment != null)
    .reduce((total, item) => total + itemUsd(item.monthly_payment ?? 0, item.currency, rates), 0);
  const expenseUsd = store.profile.monthly_expense != null ? itemUsd(store.profile.monthly_expense, profileRate, rates) : null;
  const incomeUsd = store.profile.monthly_income != null ? itemUsd(store.profile.monthly_income, profileRate, rates) : null;
  const monthlyOutflowUsd = expenseUsd != null ? expenseUsd + monthlyPaymentsUsd : null;
  const runwayMonths = monthlyOutflowUsd != null && monthlyOutflowUsd > 0 ? cashUsd / monthlyOutflowUsd : null;

  // ── 配置 ──
  const buckets: Record<TargetKey, number> = { stock: stockUsd, cash: cashUsd, gold, other: otherInvestUsd };
  const allocation: AllocationRow[] = (Object.keys(TARGET_LABELS) as TargetKey[]).map((key) => {
    const value = buckets[key];
    const share = investableUsd > 0 ? value / investableUsd : 0;
    const targetPct = store.profile.targets[key] ?? 0;
    return {
      key,
      usd: value,
      pct: share,
      targetPct,
      driftPp: share * 100 - targetPct,
      moveUsd: value - investableUsd * targetPct / 100,
    };
  });

  // ── 压力测试 ──
  const plainStock = brokerage.plainEquityUsd;
  const stressLines = [
    { label: '普通股票 / ETF −50%', lossUsd: plainStock * -STRESS_SCENARIO.stock },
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

  // 1. 股票杠杆：暴露 ÷ 可动用净资产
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
    findings.push({
      id: 'exposure', level, title: '股票杠杆', metric: pct(exposureRatio),
      verdict: level === 'good'
        ? `股票等效暴露没超过你自己能动用的钱（${usd(liquidNetWorthUsd)}），没有在用别人的钱炒股`
        : `股票等效暴露 ${usd(brokerage.exposureUsd)}，比你能动用的净资产多 ${usd(excess)}——多出来的部分是 3 倍 ETF 和期权借来的`,
      why: '芒格：让聪明人破产的就三样——酒、女人、杠杆。巴菲特：有能力的人不需要借钱，没能力的人借了钱只会死得更快。',
      action: level === 'good' ? null : `把等效暴露压回 100% 以内，需要减少约 ${usd(excess)}：优先减 3 倍 ETF 和远期期权，不动 QQQM 定投`,
      actionUsd: level === 'good' ? undefined : excess,
    });
  }

  // 2. 负债率
  {
    const level: FindingLevel = debtRatio >= rules.debtRatio.danger ? 'danger' : debtRatio >= rules.debtRatio.watch ? 'watch' : 'good';
    const payDown = Math.max(0, (totalLiabilitiesUsd - rules.debtRatio.watch * totalAssetsUsd) / (1 - rules.debtRatio.watch));
    findings.push({
      id: 'debt_ratio', level, title: '负债率', metric: pct(debtRatio),
      verdict: totalLiabilitiesUsd <= 0
        ? '没有负债，这是最能睡好觉的状态'
        : level === 'good' ? `总负债 ${usd(totalLiabilitiesUsd)}，占总资产 ${pct(debtRatio)}，在安全范围` : `总负债占总资产 ${pct(debtRatio)}，资产一跌，负债不会跟着跌`,
      why: '巴菲特：为了得到你不需要的东西，去冒失去你已经拥有、而且需要的东西的风险，是愚蠢的。',
      action: level === 'good' ? null : `用现金还掉约 ${usd(payDown)} 负债，负债率回到 30% 以下`,
      actionUsd: level === 'good' ? undefined : payDown,
    });
  }

  // 3. 现金储备（能撑几个月）
  if (runwayMonths == null) {
    findings.push({
      id: 'runway', level: 'missing', title: '现金能撑几个月', metric: '缺月支出',
      verdict: '填上「每月生活支出」，才能算出现金能撑多久、会不会被迫卖股票',
      why: '巴菲特：现金就像氧气，99% 的时间感觉不到，缺了才致命。伯克希尔永远留足现金，绝不让自己被迫卖出。',
      action: null,
    });
  } else {
    const level: FindingLevel = runwayMonths < rules.runwayMonths.danger ? 'danger' : runwayMonths < rules.runwayMonths.good ? 'watch' : 'good';
    const shortfall = Math.max(0, (monthlyOutflowUsd ?? 0) * rules.runwayMonths.good - cashUsd);
    findings.push({
      id: 'runway', level, title: '现金能撑几个月', metric: `${runwayMonths.toFixed(1)} 个月`,
      verdict: level === 'good'
        ? `现金 ${usd(cashUsd)} 够付 ${runwayMonths.toFixed(0)} 个月的支出和月供，大跌时不用卖股票`
        : `现金只够 ${runwayMonths.toFixed(1)} 个月，万一收入断了又碰上大跌，就得在最低点卖股票`,
      why: '巴菲特：现金就像氧气，99% 的时间感觉不到，缺了才致命。伯克希尔永远留足现金，绝不让自己被迫卖出。',
      action: level === 'good' ? null : `再攒 ${usd(shortfall)} 现金（含 SGOV），凑够 12 个月；在这之前不加仓`,
      actionUsd: level === 'good' ? undefined : shortfall,
    });
  }

  // 4. 现金是否偏多（只在已经够 12 个月时才提）
  {
    const cashRow = allocation.find((row) => row.key === 'cash');
    if (cashRow && runwayMonths != null && runwayMonths >= rules.runwayMonths.good && cashRow.driftPp > rules.cashExcessPp) {
      const reserve = (monthlyOutflowUsd ?? 0) * rules.runwayMonths.good;
      const deployable = Math.max(0, cashUsd - Math.max(reserve, investableUsd * cashRow.targetPct / 100));
      findings.push({
        id: 'cash_drag', level: 'watch', title: '现金偏多', metric: pct(cashRow.pct),
        verdict: `现金占可投资资产 ${pct(cashRow.pct)}，比目标 ${cashRow.targetPct}% 高 ${cashRow.driftPp.toFixed(0)} 个百分点；长期放着跑不赢通胀`,
        why: '巴菲特：长期看现金是最差的资产之一，但在恐慌时它是最值钱的期权——所以多出来的现金是「弹药」，不是「手痒的理由」。',
        action: `多出的约 ${usd(deployable)} 按 TQQQ 分档 / QQQM 定投规则分批用，不要一次性买`,
        actionUsd: deployable,
      });
    }
  }

  // 5. 高息负债
  {
    const debts = items.filter((item) => item.kind === 'liability' && item.amount > 0);
    const missingRate = debts.filter((item) => item.rate_pct == null);
    const high = debts.filter((item) => (item.rate_pct ?? 0) >= rules.highInterestPct);
    const mid = debts.filter((item) => item.rate_pct != null && item.rate_pct > rules.riskFreePct && item.rate_pct < rules.highInterestPct);
    if (debts.length > 0) {
      const describe = (list: NetWorthItem[]) => list
        .sort((left, right) => (right.rate_pct ?? 0) - (left.rate_pct ?? 0))
        .map((item) => `${item.name || LIABILITY_LABELS[item.category as LiabilityCategory]} ${item.rate_pct}%`)
        .join('、');
      const level: FindingLevel = high.length > 0 ? 'danger' : mid.length > 0 ? 'watch' : missingRate.length > 0 ? 'missing' : 'good';
      const highUsd = high.reduce((total, item) => total + itemUsd(item.amount, item.currency, rates), 0);
      findings.push({
        id: 'interest', level, title: '贷款利率', metric: high.length > 0 ? `${high.length} 笔高息` : mid.length > 0 ? `${mid.length} 笔中息` : missingRate.length > 0 ? '缺利率' : '都是低息',
        verdict: high.length > 0
          ? `${describe(high)}：利率 ≥ ${rules.highInterestPct}%，没有哪种投资能长期稳定跑赢它`
          : mid.length > 0
            ? `${describe(mid)}：比 SGOV 约 ${rules.riskFreePct}% 的收益高，提前还等于拿到无风险收益`
            : missingRate.length > 0
              ? `有 ${missingRate.length} 笔负债没填年利率，填上才能判断先还哪笔`
              : `所有贷款利率都不高于 ${rules.riskFreePct}%，不急着提前还，留着现金更灵活`,
        why: '巴菲特：如果我借钱的利率是 18%，我也没法靠投资赚回来。先还贵的债，就是最确定的投资回报。',
        action: high.length > 0
          ? `先还高息债（共 ${usd(highUsd)}），按利率从高到低还；还完之前不买 TQQQ 和期权`
          : mid.length > 0 ? '有闲钱时按利率从高到低提前还；SGOV 收益低于贷款利率的那部分现金，优先拿去还' : null,
        actionUsd: high.length > 0 ? highUsd : undefined,
      });
    }
  }

  // 6. 月供压力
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
        verdict: level === 'good' ? `月供占收入 ${pct(burden)}，现金流宽松` : `月供占收入 ${pct(burden)}，收入一有波动就会很紧`,
        why: '芒格：先保证自己不会被逼到墙角，再去谈赚钱。',
        action: level === 'good' ? null : '暂停新增负债；有余钱先提前还月供最高、利率最高的那笔',
      });
    }
  }

  // 7. 压力测试
  {
    const level: FindingLevel = stress.netWorthAfter <= 0 || stress.lossPct > rules.stressLoss.danger
      ? 'danger' : stress.lossPct > rules.stressLoss.watch ? 'watch' : 'good';
    findings.push({
      id: 'stress', level, title: '大熊市压力测试', metric: `−${pct(stress.lossPct)}`,
      verdict: `再来一次 2008：净资产从 ${usd(stress.netWorthBefore)} 变成 ${usd(stress.netWorthAfter)}，少 ${usd(stress.lossUsd)}`,
      why: '芒格：一个世纪里股票腰斩会发生两三次，如果你不能心平气和地面对，就只配拿平庸的回报。关键是：跌的时候你不能被迫卖。',
      action: level === 'good' ? null : '亏损主要来自 3 倍 ETF 和期权；减少它们比减少普通股票更能降低这个数',
    });
  }

  // 8. 再平衡
  {
    const off = allocation.filter((row) => Math.abs(row.driftPp) >= rules.rebalancePp);
    if (investableUsd > 0) {
      findings.push({
        id: 'rebalance', level: off.length > 0 ? 'watch' : 'good', title: '配置是否偏离目标',
        metric: off.length > 0 ? `${off.length} 项偏离` : '在目标附近',
        verdict: off.length > 0
          ? off.map((row) => `${TARGET_LABELS[row.key]} ${pct(row.pct)}（目标 ${row.targetPct}%）`).join('，')
          : `各类资产都在目标 ±${rules.rebalancePp} 个百分点以内`,
        why: '巴菲特给家人的安排是 90% 指数 + 10% 短债：比例事先定好、机械执行，不靠感觉，也不靠预测。',
        action: off.length > 0
          ? off.map((row) => `${TARGET_LABELS[row.key]}${row.moveUsd > 0 ? `多 ${usd(row.moveUsd)}` : `少 ${usd(row.moveUsd)}`}`).join('，') + '——用新进的钱补低配的那类，比卖出更省税省心'
          : null,
      });
    }
  }

  // 9. 不能变现的资产占比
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

  const staleCutoff = +now - rules.staleDays * 86_400_000;
  const staleItems = items
    .filter((item) => Date.parse(item.updated_at) < staleCutoff)
    .map((item) => ({ ...item, days: Math.floor((+now - Date.parse(item.updated_at)) / 86_400_000) }));

  const assets = [
    { key: 'brokerage', label: '股票账户（IBKR 自动同步）', usd: brokerageGross, auto: true },
    ...(Object.keys(ASSET_LABELS) as AssetCategory[])
      .map((category) => ({ key: category, label: ASSET_LABELS[category], usd: assetSum(category), auto: false }))
      .filter((row) => row.usd > 0),
  ];
  const liabilities = [
    ...(brokerage.marginDebtUsd > 0 ? [{ key: 'margin', label: '券商融资（自动）', usd: brokerage.marginDebtUsd, ratePct: null, monthlyUsd: null }] : []),
    ...items.filter((item) => item.kind === 'liability').map((item) => ({
      key: item.id,
      label: item.name || LIABILITY_LABELS[item.category as LiabilityCategory],
      usd: itemUsd(item.amount, item.currency, rates),
      ratePct: item.rate_pct,
      monthlyUsd: item.monthly_payment != null ? itemUsd(item.monthly_payment, item.currency, rates) : null,
    })),
  ];

  return {
    brokerage,
    assets,
    liabilities,
    totalAssetsUsd,
    totalLiabilitiesUsd,
    netWorthUsd,
    debtRatio,
    assetLeverage,
    investableUsd,
    liquidNetWorthUsd,
    exposureRatio,
    cashUsd,
    monthlyOutflowUsd,
    runwayMonths,
    allocation,
    stress,
    findings,
    grade: { ...grade, dangers, watches, missing },
    staleItems,
  };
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
