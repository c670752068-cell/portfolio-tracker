import type { DecisionAction } from '../decisionAction';
import { OBSERVATION_LABELS, OBSERVATION_RANGES, zObservationSignal, type ExtendedSession } from '../decisionSignals';

export interface DecisionQuote {
  date: string | null;
  close: number | null;
  z: number | null;
  annualSlope: number | null;
  slopeDate: string | null;
  /** 夜盘、盘前、盘后按现价估算的预览，标明时段。 */
  session?: ExtendedSession;
}

const SESSION_NAMES: Record<ExtendedSession, string> = { pre: '盘前', post: '盘后', overnight: '夜盘' };

interface Props {
  symbol: string;
  name: string;
  held: boolean;
  action: DecisionAction;
  mode: 'closed' | 'preview';
  onModeChange: (mode: 'closed' | 'preview') => void;
  onReturnToList: () => void;
  closed: DecisionQuote;
  /** 收盘审查还在读：没数据时显示「读取中」，不显示「数据不足」 */
  loading?: boolean;
  preview: DecisionQuote | null;
}

/** Presentation only: preview quotes never replace the existing formal verdict. */
export function DecisionAnswerPanel({ symbol, name, held, action, mode, onModeChange, onReturnToList, closed, preview, loading = false }: Props) {
  const quote = mode === 'preview' ? preview : closed;
  const state = zObservationSignal(quote?.z);
  const sessionName = mode === 'preview' && quote?.session ? SESSION_NAMES[quote.session] : null;
  return <aside className="decision-detail decision-answer-panel" aria-label="当前股票判断详情">
    <div className="decision-detail-identity">
      <button className="decision-return-list" onClick={onReturnToList}>← 返回列表</button>
      <div className="decision-detail-heading"><h3>{symbol} <span>{name}</span></h3>{held && <span className="held-tag">已持仓</span>}</div>
    </div>
    <section className={`decision-action-summary action-${action.kind}`} aria-label={`${symbol} 当前行动`}>
      <h4>当前结论</h4>
      <strong className={`decision-action-label action-${action.kind}`}>{action.label}</strong>
    </section>
    <div className="decision-mode" role="group" aria-label="行情显示">
      <button type="button" aria-pressed={mode === 'closed'} onClick={() => onModeChange('closed')}>完整收盘</button>
      <button type="button" aria-pressed={mode === 'preview'} onClick={() => onModeChange('preview')}>盘中预览</button>
    </div>
    <section className="decision-quote" aria-label={mode === 'preview' ? '盘中行情' : '收盘行情'}>
      {quote ? <>
        <div className="decision-quote-stamp"><time>{quote.date ?? '日期待更新'}</time><span className={mode === 'preview' ? 'is-preview' : ''}>{sessionName ? `${sessionName}估算` : mode === 'preview' ? '未收盘确认' : '完整收盘'}</span></div>
        <div className="decision-quote-price"><span>{sessionName ? `${sessionName}价` : mode === 'preview' ? '盘中价' : '收盘价'}</span><strong>{number(quote.close, '$')}</strong></div>
        <dl className="decision-quote-metrics">
          <div><dt>Z-Score</dt><dd className={`quote-z signal-${state}`}>{number(quote.z, '', true)}</dd><span className={`signal-badge signal-${state}`} title={OBSERVATION_RANGES[state]}>{state === 'insufficient' && loading ? '读取中' : OBSERVATION_LABELS[state]}</span></div>
          <div><dt>200DMA 年化斜率</dt><dd className={quote.annualSlope != null && quote.annualSlope < 0 ? 'is-negative' : ''}>{number(quote.annualSlope, '', true, '%')}</dd><small>{quote.slopeDate && quote.slopeDate !== quote.date ? quote.slopeDate : '20日回看'}</small></div>
        </dl>
      </> : <p className="decision-quote-empty" role="status">暂无盘中数据</p>}
    </section>
  </aside>;
}

function number(value: number | null | undefined, prefix = '', signed = false, suffix = '') {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${prefix}${signed && value > 0 ? '+' : ''}${value.toFixed(2)}${suffix}`;
}
