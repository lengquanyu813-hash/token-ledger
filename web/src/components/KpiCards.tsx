import React from 'react';
import type { CurrencyCode } from '../types.ts';
import {
  formatCurrency,
  formatExact,
  formatTokens,
  type AgentWithModels,
  type DerivedDashboardData,
} from '../utils/aggregate.ts';

interface Props {
  summary: DerivedDashboardData['summary'];
  agents: AgentWithModels[];
  showCost: boolean;
  currency: CurrencyCode;
  onOpenCostDetail: () => void;
  onSelectAgent: (id: string) => void;
}

export const KpiCards: React.FC<Props> = ({ summary, showCost, currency, onOpenCostDetail }) => {
  return (
    <section className="kpi-grid">
      <div className="glass-card kpi-card kpi-hero" title={`精确值：${formatExact(summary.totalTokens)}`}>
        <div className="kpi-label">总消耗</div>
        <div className="kpi-value num-display">{formatTokens(summary.totalTokens)}</div>
        <div className="kpi-meta">
          <span
            title={
              summary.latestDayDate
                ? `${summary.isLatestDayToday ? '今日' : '最近活跃日'} (${summary.latestDayDate})：${formatExact(summary.latestDayTokens)}`
                : '暂无活跃记录'
            }
          >
            {summary.isLatestDayToday
              ? '今日 '
              : summary.latestDayDate
                ? `最近日(${summary.latestDayDate.slice(5)}) `
                : '今日 '}
            <strong className="mono">{formatTokens(summary.latestDayTokens)}</strong>
          </span>
          <span className="dot-sep" />
          <span>活跃日均 <strong className="mono">{formatTokens(summary.dailyAvgTokens)}</strong></span>
        </div>
      </div>

      <div className="glass-card kpi-card">
        <div className="kpi-label">缓存命中率</div>
        <div className="kpi-value num-display accent-cache">{summary.cacheHitRate.toFixed(1)}%</div>
        <div className="kpi-meta">
          <span>非缓存输入 <strong className="mono">{formatTokens(summary.inputTokens)}</strong></span>
          <span className="dot-sep" />
          <span>缓存读 <strong className="mono">{formatTokens(summary.cacheReadTokens)}</strong></span>
          {summary.cacheWriteTokens > 0 && (
            <>
              <span className="dot-sep" />
              <span>缓存写 <strong className="mono">{formatTokens(summary.cacheWriteTokens)}</strong></span>
            </>
          )}
        </div>
      </div>

      <div className="glass-card kpi-card">
        <div className="kpi-label">输出 Token</div>
        <div className="kpi-value num-display">{formatTokens(summary.outputTokens)}</div>
        <div className="kpi-meta">
          {summary.reasoningTokens > 0 ? (
            <>
              <span>思考 <strong className="mono">{formatTokens(summary.reasoningTokens)}</strong></span>
              <span className="dot-sep" />
              <span><strong className="mono">{formatTokens(summary.totalEvents)}</strong> 条记录</span>
            </>
          ) : (
            <span><strong className="mono">{formatExact(summary.totalEvents)}</strong> 条记录</span>
          )}
        </div>
      </div>

      {showCost ? (
        <button
          type="button"
          className="glass-card kpi-card kpi-cost-card kpi-cost-trigger"
          onClick={onOpenCostDetail}
          aria-label="查看各模型的 API 等价估算明细"
        >
          <div className="kpi-cost-top">
            <span className="kpi-label">API 等价估算</span>
            <span className="kpi-cost-cta">各模型明细 ▸</span>
          </div>
          <div className="kpi-value num-display">{formatCurrency(summary.estimatedCostUsd, currency)}</div>
          <div className="kpi-meta">
            <span title="按已匹配参考价的 Token 占比计算，实际账单以服务商为准">计价覆盖 {summary.totalTokens ? ((1 - summary.unpricedTokens / summary.totalTokens) * 100).toFixed(2) + '%' : '—'}</span>
            <span className="dot-sep" />
            {summary.unpricedTokens > 0 ? (
              <span title={`尚有 ${formatExact(summary.unpricedTokens)} Token（${summary.unpricedEvents} 次）未匹配公开价，未计入此参考总额`}>
                含未计价 {formatTokens(summary.unpricedTokens)}
              </span>
            ) : (
              <span>{summary.activeDays} 天</span>
            )}
          </div>
        </button>
      ) : (
        <div className="glass-card kpi-card">
          <div className="kpi-label">活跃周期</div>
          <div className="kpi-value num-display">
            {summary.activeDays}
            <span className="kpi-unit">天</span>
          </div>
          <div className="kpi-meta mono">
            {summary.activeAgents} 个 Agent
            {summary.firstDate && summary.lastDate ? ` · ${summary.firstDate.slice(5)} ~ ${summary.lastDate.slice(5)}` : ''}
          </div>
        </div>
      )}
    </section>
  );
};
