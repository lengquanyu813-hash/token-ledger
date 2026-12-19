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
          <span>今日 <strong className="mono">{formatTokens(summary.latestDayTokens)}</strong></span>
          <span className="dot-sep" />
          <span>日均 <strong className="mono">{formatTokens(summary.dailyAvgTokens)}</strong></span>
        </div>
      </div>

      <div className="glass-card kpi-card">
        <div className="kpi-label">缓存命中率</div>
        <div className="kpi-value num-display accent-cache">{summary.cacheHitRate.toFixed(1)}%</div>
        <div className="kpi-meta">
          <span>输入 <strong className="mono">{formatTokens(summary.inputTokens)}</strong></span>
          <span className="dot-sep" />
          <span>缓存 <strong className="mono">{formatTokens(summary.cacheReadTokens)}</strong></span>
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
              <span><strong className="mono">{formatTokens(summary.totalEvents)}</strong> 次</span>
            </>
          ) : (
            <span><strong className="mono">{formatExact(summary.totalEvents)}</strong> 次调用</span>
          )}
        </div>
      </div>

      {showCost ? (
        <button
          type="button"
          className="glass-card kpi-card kpi-cost-card kpi-cost-trigger"
          onClick={onOpenCostDetail}
          aria-label="查看具体每个模型的花费明细"
        >
          <div className="kpi-cost-top">
            <span className="kpi-label">参考费用</span>
            <span className="kpi-cost-cta">各模型明细 ▸</span>
          </div>
          <div className="kpi-value num-display">{formatCurrency(summary.estimatedCostUsd, currency)}</div>
          <div className="kpi-meta">
            <span>{summary.activeAgents} 个 Agent</span>
            <span className="dot-sep" />
            <span>{summary.activeDays} 天</span>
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
