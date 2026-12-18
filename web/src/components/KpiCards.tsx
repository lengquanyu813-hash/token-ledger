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
  onSelectAgent: (id: string) => void;
}

export const KpiCards: React.FC<Props> = ({ summary, agents, showCost, currency, onSelectAgent }) => {
  return (
    <section className="kpi-section">
      <div className="kpi-grid">
        <div className="card kpi-card kpi-hero">
          <div className="kpi-label">累计消耗总 Token</div>
          <div className="kpi-value num-display">{formatTokens(summary.totalTokens)}</div>
          <div className="kpi-meta">
            精确 <span className="mono">{formatExact(summary.totalTokens)}</span>
            {showCost && (
              <span className="kpi-cost"> · 参考 {formatCurrency(summary.estimatedCostUsd, currency)}</span>
            )}
          </div>
          <div className="kpi-sub-row">
            <span>最近一日 <strong className="mono">{formatTokens(summary.latestDayTokens)}</strong></span>
            <span>日均 <strong className="mono">{formatTokens(summary.dailyAvgTokens)}</strong></span>
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-label">新增输入 / 缓存命中</div>
          <div className="kpi-value num-display">
            <span>{formatTokens(summary.inputTokens)}</span>
            <span className="kpi-slash">/</span>
            <span className="accent-cache">{formatTokens(summary.cacheReadTokens)}</span>
          </div>
          <div className="kpi-meta">
            缓存命中率 <strong className="mono">{summary.cacheHitRate.toFixed(1)}%</strong>
            {summary.cacheWriteTokens > 0 && (
              <span> · 缓存写入 {formatTokens(summary.cacheWriteTokens)}</span>
            )}
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-label">总输出 Token</div>
          <div className="kpi-value num-display">{formatTokens(summary.outputTokens)}</div>
          <div className="kpi-meta">
            {summary.reasoningTokens > 0
              ? `含推理思考 ${formatTokens(summary.reasoningTokens)} · 共 ${formatExact(summary.totalEvents)} 次调用`
              : `累计记录 ${formatExact(summary.totalEvents)} 次调用`}
          </div>
        </div>

        <div className="card kpi-card">
          <div className="kpi-label">活跃 Agent 与周期</div>
          <div className="kpi-value num-display">
            {summary.activeAgents}
            <span className="kpi-unit"> 个</span>
            <span className="kpi-slash">·</span>
            {summary.activeDays}
            <span className="kpi-unit"> 天</span>
          </div>
          <div className="kpi-meta mono">
            {summary.firstDate && summary.lastDate
              ? `${summary.firstDate} 至 ${summary.lastDate}`
              : '暂无记录'}
          </div>
        </div>
      </div>

      {/* GitHub-style segmented share bar across all agents */}
      {agents.length > 0 && summary.totalTokens > 0 && (
        <div className="card share-strip-card">
          <div className="share-strip-bar" role="img" aria-label="各 Agent Token 消耗占比条">
            {agents.map((a) => (
              <button
                key={a.id}
                className="share-segment"
                style={{
                  width: `${Math.max(0.8, a.sharePct)}%`,
                  background: a.color || '#58a6ff',
                }}
                title={`${a.name}：${formatTokens(a.totalTokens)}（${a.sharePct.toFixed(1)}%）`}
                onClick={() => onSelectAgent(a.id)}
              />
            ))}
          </div>
          <div className="share-strip-legend">
            {agents.map((a) => (
              <button
                key={a.id}
                className="share-legend-btn"
                onClick={() => onSelectAgent(a.id)}
              >
                <i style={{ background: a.color || '#58a6ff' }} />
                <span className="share-legend-name">{a.name}</span>
                <span className="share-legend-val mono">{formatTokens(a.totalTokens)}</span>
                <span className="share-legend-pct mono">{a.sharePct.toFixed(1)}%</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
