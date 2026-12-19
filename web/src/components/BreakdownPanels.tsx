import React, { useState } from 'react';
import type { CurrencyCode, ModelSummary } from '../types.ts';
import { formatCurrency, formatTokens, type AgentWithModels } from '../utils/aggregate.ts';
import { BrandLogo } from './BrandLogo.tsx';

interface Props {
  agents: AgentWithModels[];
  models: ModelSummary[];
  totalTokens: number;
  selectedAgent: string;
  selectedModel: string;
  showCost: boolean;
  currency: CurrencyCode;
  onOpenCostDetail: () => void;
  onSelectAgent: (id: string) => void;
  onSelectModel: (model: string) => void;
}

const DEFAULT_MODEL_COUNT = 5;

export const BreakdownPanels: React.FC<Props> = ({
  agents,
  models,
  totalTokens,
  selectedAgent,
  selectedModel,
  showCost,
  currency,
  onOpenCostDetail,
  onSelectAgent,
  onSelectModel,
}) => {
  const [showAllModels, setShowAllModels] = useState(false);

  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  let offsetAcc = 0;

  const hasMoreModels = models.length > DEFAULT_MODEL_COUNT;
  const selectedOutsideTop =
    selectedModel !== 'all' &&
    models.findIndex((m) => m.model === selectedModel) >= DEFAULT_MODEL_COUNT;
  const isModelExpanded = showAllModels || selectedOutsideTop;
  const visibleModels = isModelExpanded ? models : models.slice(0, DEFAULT_MODEL_COUNT);

  return (
    <section className={`two-col-grid ${isModelExpanded ? 'models-expanded' : ''}`}>
      {/* Left: Per-Agent Breakdown */}
      <div className="glass-card breakdown-card agent-breakdown-card">
        <div className="card-header">
          <h2>Agent 消耗</h2>
          {selectedAgent !== 'all' && (
            <button type="button" className="btn-link-clear" onClick={() => onSelectAgent('all')}>
              查看全部
            </button>
          )}
        </div>

        {agents.length === 0 ? (
          <div className="empty-state">暂无数据</div>
        ) : (
          <div className="agent-panel-body">
            <div className="donut-wrap">
              <svg viewBox="0 0 150 150" className="donut-svg" role="img" aria-label={`共 ${agents.length} 个 Agent，总消耗 ${formatTokens(totalTokens)}`}>
                <circle cx="75" cy="75" r={radius} className="donut-track" />
                {agents.map((a) => {
                  const frac = totalTokens > 0 ? a.totalTokens / totalTokens : 0;
                  const dash = frac * circumference;
                  const dashOffset = -offsetAcc;
                  offsetAcc += dash;
                  const active = selectedAgent === 'all' || selectedAgent === a.id;
                  return (
                    <circle
                      key={a.id}
                      cx="75"
                      cy="75"
                      r={radius}
                      fill="none"
                      stroke={a.color || '#60a5fa'}
                      strokeWidth="15"
                      strokeDasharray={`${dash} ${circumference}`}
                      strokeDashoffset={dashOffset}
                      transform="rotate(-90 75 75)"
                      opacity={active ? 0.96 : 0.25}
                      className="clickable donut-seg"
                      onClick={() => onSelectAgent(selectedAgent === a.id ? 'all' : a.id)}
                    />
                  );
                })}
                <text x="75" y="72" textAnchor="middle" className="donut-total num-display">
                  {formatTokens(totalTokens)}
                </text>
                <text x="75" y="90" textAnchor="middle" className="donut-sub">
                  {agents.length} 个 Agent
                </text>
              </svg>
            </div>

            <div className="rank-list">
              {agents.map((a) => {
                const isSelected = selectedAgent === a.id;
                return (
                  <button
                    key={a.id}
                    type="button"
                    aria-pressed={isSelected}
                    className={`rank-item ${isSelected ? 'selected' : ''}`}
                    onClick={() => onSelectAgent(isSelected ? 'all' : a.id)}
                  >
                    <div className="rank-top">
                      <span className="rank-name">
                        <BrandLogo agentId={a.id} size={28} />
                        <span className="rank-title">{a.name}</span>
                      </span>
                      <span className="rank-val mono">
                        {formatTokens(a.totalTokens)}
                        <em className="rank-pct">
                          {showCost ? formatCurrency(a.estimatedCostUsd, currency) : `${a.sharePct.toFixed(1)}%`}
                        </em>
                      </span>
                    </div>
                    <div className="rank-bar-bg">
                      <div
                        className="rank-bar-fill"
                        style={{
                          width: `${Math.max(2, a.sharePct)}%`,
                          background: a.color || '#60a5fa',
                        }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Right: Per-Model Breakdown (expand/collapse in normal page flow — zero scroll trap) */}
      <div className="glass-card breakdown-card model-breakdown-card">
        <div className="card-header">
          <div className="card-title-group">
            <h2>模型消耗</h2>
            <span className="quiet-stat mono">{models.length} 个</span>
          </div>
          <div className="card-header-actions">
            {showCost && models.length > 0 && (
              <button type="button" className="btn-link-clear" onClick={onOpenCostDetail}>
                按花费明细 ▸
              </button>
            )}
            {selectedModel !== 'all' && (
              <button type="button" className="btn-link-clear" onClick={() => onSelectModel('all')}>
                查看全部
              </button>
            )}
          </div>
        </div>

        {models.length === 0 ? (
          <div className="empty-state">暂无数据</div>
        ) : (
          <>
            <div className="rank-list">
              {visibleModels.map((m) => {
                const pct = totalTokens > 0 ? (m.totalTokens / totalTokens) * 100 : 0;
                const isSelected = selectedModel === m.model;
                return (
                  <button
                    key={`${m.model}-${m.provider}`}
                    type="button"
                    aria-pressed={isSelected}
                    className={`rank-item ${isSelected ? 'selected' : ''}`}
                    onClick={() => onSelectModel(isSelected ? 'all' : m.model)}
                  >
                    <div className="rank-top">
                      <span className="rank-name model-name" title={m.model}>
                        <BrandLogo model={m.model} provider={m.provider} size={28} />
                        <span className="rank-title mono">{m.model}</span>
                      </span>
                      <span className="rank-val mono">
                        {formatTokens(m.totalTokens)}
                        <em className="rank-pct">
                          {showCost ? formatCurrency(m.estimatedCostUsd, currency) : `${pct.toFixed(1)}%`}
                        </em>
                      </span>
                    </div>
                    <div className="rank-bar-bg">
                      <div className="rank-bar-fill model-bar" style={{ width: `${Math.max(2, pct)}%` }} />
                    </div>
                  </button>
                );
              })}
            </div>

            {hasMoreModels && (
              <button
                type="button"
                className="model-expand-btn"
                aria-expanded={isModelExpanded}
                onClick={() => setShowAllModels((prev) => !prev)}
              >
                {isModelExpanded
                  ? `收起至前 ${DEFAULT_MODEL_COUNT} 个模型 ▴`
                  : `展开全部 ${models.length} 个模型（还有 ${models.length - DEFAULT_MODEL_COUNT} 个）▾`}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
};
