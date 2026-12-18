import React from 'react';
import type { CurrencyCode, ModelSummary } from '../types.ts';
import { formatCurrency, formatTokens, type AgentWithModels } from '../utils/aggregate.ts';

interface Props {
  agents: AgentWithModels[];
  models: ModelSummary[];
  totalTokens: number;
  selectedAgent: string;
  selectedModel: string;
  showCost: boolean;
  currency: CurrencyCode;
  onSelectAgent: (id: string) => void;
  onSelectModel: (model: string) => void;
}

export const BreakdownPanels: React.FC<Props> = ({
  agents,
  models,
  totalTokens,
  selectedAgent,
  selectedModel,
  showCost,
  currency,
  onSelectAgent,
  onSelectModel,
}) => {
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  let offsetAcc = 0;

  return (
    <section className="two-col-grid">
      {/* Left: Per-Agent Breakdown with Donut + Ranked Bars */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2>各 Agent 消耗排行</h2>
            <span className="card-sub">点击任意 Agent 联动筛选全局图表</span>
          </div>
        </div>

        {agents.length === 0 ? (
          <div className="empty-state">暂无 Agent 数据</div>
        ) : (
          <div className="agent-panel-body">
            <div className="donut-wrap">
              <svg viewBox="0 0 150 150" className="donut-svg">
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
                      stroke={a.color || '#3B82F6'}
                      strokeWidth="18"
                      strokeDasharray={`${dash} ${circumference}`}
                      strokeDashoffset={dashOffset}
                      transform="rotate(-90 75 75)"
                      opacity={active ? 0.95 : 0.3}
                      className="clickable"
                      onClick={() => onSelectAgent(selectedAgent === a.id ? 'all' : a.id)}
                    />
                  );
                })}
                <text x="75" y="71" textAnchor="middle" className="donut-total mono">
                  {formatTokens(totalTokens)}
                </text>
                <text x="75" y="89" textAnchor="middle" className="donut-sub">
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
                    className={`rank-item ${isSelected ? 'selected' : ''}`}
                    onClick={() => onSelectAgent(isSelected ? 'all' : a.id)}
                  >
                    <div className="rank-top">
                      <span className="rank-name">
                        <i style={{ background: a.color || '#3B82F6' }} />
                        {a.name}
                      </span>
                      <span className="rank-val mono">
                        {formatTokens(a.totalTokens)}
                        <em className="rank-pct">{a.sharePct.toFixed(1)}%</em>
                      </span>
                    </div>
                    <div className="rank-bar-bg">
                      <div
                        className="rank-bar-fill"
                        style={{
                          width: `${Math.max(2, a.sharePct)}%`,
                          background: a.color || '#3B82F6',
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

      {/* Right: Per-Model Breakdown */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2>各模型消耗分布</h2>
            <span className="card-sub">按消耗量排序 · 点击模型联动筛选</span>
          </div>
        </div>

        {models.length === 0 ? (
          <div className="empty-state">暂无模型数据</div>
        ) : (
          <div className="rank-list model-list">
            {models.slice(0, 12).map((m) => {
              const pct = totalTokens > 0 ? (m.totalTokens / totalTokens) * 100 : 0;
              const isSelected = selectedModel === m.model;
              return (
                <button
                  key={`${m.model}-${m.provider}`}
                  className={`rank-item ${isSelected ? 'selected' : ''}`}
                  onClick={() => onSelectModel(isSelected ? 'all' : m.model)}
                >
                  <div className="rank-top">
                    <span className="rank-name model-name" title={m.model}>
                      <span className="provider-pill">{m.provider}</span>
                      {m.model}
                    </span>
                    <span className="rank-val mono">
                      {formatTokens(m.totalTokens)}
                      {showCost ? (
                        <em className="rank-pct">{formatCurrency(m.estimatedCostUsd, currency)}</em>
                      ) : (
                        <em className="rank-pct">{pct.toFixed(1)}%</em>
                      )}
                    </span>
                  </div>
                  <div className="rank-bar-bg">
                    <div
                      className="rank-bar-fill model-bar"
                      style={{ width: `${Math.max(2, pct)}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
