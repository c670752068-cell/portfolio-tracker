// 电脑两侧「手欠警示栏」用的数据：正在亏的持仓、回本数学、巴菲特 / 芒格语录。
import { breakdownKey, holdingLabel, type BreakdownKey } from './positionBreakdown';
import type { PortfolioMetrics } from './types';

export const KIND_TAG: Record<BreakdownKey, string> = {
  option: '期权 · 会归零',
  lev3: '3 倍杠杆',
  lev2: '2 倍杠杆',
  stock: '正股',
  cash: '现金',
};

export interface RailQuote {
  who: string;
  text: string;
  /** 出处（股东信年份等），可空 */
  from?: string;
  topic: '出手' | '亏钱' | '杠杆' | '期权';
}

// 意译成中文，不是逐字引用
export const RAIL_QUOTES: RailQuote[] = [
  { who: '巴菲特', topic: '亏钱', text: '第一条：永远不要亏钱。第二条：永远不要忘记第一条。' },
  { who: '巴菲特', topic: '出手', text: '投资没有「好球不打就三振」这回事。你可以一直不挥棒，等到最好的那个球。' },
  { who: '芒格', topic: '出手', text: '大钱不在买进卖出里，而在等待里。' },
  { who: '巴菲特', topic: '出手', from: '1996 年股东信', text: '不作为，在我们看来是一种聪明的行为。' },
  { who: '巴菲特', topic: '期权', from: '2002 年股东信', text: '衍生品是金融上的大规模杀伤性武器。' },
  { who: '芒格', topic: '杠杆', text: '聪明人破产，无非三个原因：酒、女人、杠杆。' },
  { who: '伯克希尔股东信', topic: '杠杆', text: '为了赚自己并不需要的钱，拿自己需要的钱去冒险——这是愚蠢的。' },
  { who: '巴菲特', topic: '杠杆', text: '只有潮水退去，才知道谁在裸泳。' },
  { who: '巴菲特', topic: '出手', text: '股市是把钱从没耐心的人手里，转到有耐心的人手里的工具。' },
  { who: '巴菲特', topic: '出手', text: '一辈子只要做对少数几件事就够了，前提是别做太多错事。' },
  { who: '芒格', topic: '亏钱', text: '如果知道我会死在哪里，那我就永远不去那个地方。' },
  { who: '芒格', topic: '亏钱', text: '反过来想：先想清楚怎样会亏光，然后别那么做。' },
  { who: '巴菲特', topic: '亏钱', text: '想要成功，首先得活下来。' },
  { who: '巴菲特', topic: '出手', text: '别人贪婪时恐惧，别人恐惧时贪婪——而不是自己手痒时买。' },
];

export const TOPIC_COLOR: Record<RailQuote['topic'], string> = {
  出手: '#7c3aed',
  亏钱: '#dc2626',
  杠杆: '#ea580c',
  期权: '#7f1d1d',
};

export interface LiveLoss {
  label: string;
  kind: BreakdownKey;
  marketValue: number;
  pnl: number;
  pnlPct: number;
}

const KIND_RANK: Record<BreakdownKey, number> = { option: 0, lev3: 1, lev2: 2, stock: 3, cash: 4 };

/** 正在亏的持仓：期权 → 3 倍 → 2 倍 → 正股，同类按亏的金额从大到小 */
export function liveLosses(metrics: PortfolioMetrics | null): LiveLoss[] {
  if (!metrics) return [];
  const losses: LiveLoss[] = [];
  for (const metric of metrics.holdingsMetrics) {
    const kind = breakdownKey(metric);
    if (kind === 'cash' || metric.costKnown !== true || !(metric.cost > 0)) continue;
    const pnl = metric.marketValue - metric.cost;
    if (pnl >= 0) continue;
    losses.push({ label: holdingLabel(metric), kind, marketValue: metric.marketValue, pnl, pnlPct: pnl / metric.cost });
  }
  return losses.sort((left, right) => KIND_RANK[left.kind] - KIND_RANK[right.kind] || left.pnl - right.pnl);
}

/** 亏了 x（0.5 = 50%）要涨多少才回本 */
export function breakEvenGain(lossPct: number): number {
  return lossPct >= 1 ? Infinity : lossPct / (1 - lossPct);
}
