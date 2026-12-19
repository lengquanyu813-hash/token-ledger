import React, { useState } from 'react';
import type { CurrencyCode } from '../types.ts';
import { formatCurrency, formatExact, formatTokens, type AgentWithModels } from '../utils/aggregate.ts';
import { BrandLogo } from './BrandLogo.tsx';

interface Props {
  agents: AgentWithModels[];
  showCost: boolean;
  currency: CurrencyCode;
}

const SOURCE_LABELS: Record<string, string> = {
  'local-log': '本地日志',
  'api-proxy': 'API 代理',
  'api-ingest': 'API 上报',
  import: '批量导入',
  manual: '手动录入',
};

type SortKey = 'totalTokens' | 'inputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'outputTokens' | 'events';

const SORT_COLS: Array<{ key: SortKey; label: string }> = [
  { key: 'totalTokens', label: '总量' },
  { key: 'inputTokens', label: '输入' },
  { key: 'cacheReadTokens', label: '缓存读' },
  { key: 'cacheWriteTokens', label: '缓存写' },
  { key: 'outputTokens', label: '输出' },
  { key: 'events', label: '次数' },
];

export const AgentTable: React.FC<Props> = ({ agents, showCost, currency }) => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [sortBy, setSortBy] = useState<SortKey>('totalTokens');

  const sorted = [...agents].sort((a, b) => b[sortBy] - a[sortBy]);

  function toggleAgent(id: string) {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <section className="glass-card">
      <div className="card-header">
        <h2>明细账单</h2>
      </div>

      {sorted.length === 0 ? (
        <div className="empty-state">暂无记录</div>
      ) : (
        <div className="table-wrap">
          <table className="ledger-table">
            <thead>
              <tr>
                <th>Agent</th>
                <th>来源</th>
                {SORT_COLS.map((col) => (
                  <th key={col.key} className="num">
                    <button
                      type="button"
                      className={`th-sort-btn ${sortBy === col.key ? 'is-sorted' : ''}`}
                      onClick={() => setSortBy(col.key)}
                    >
                      {col.label}
                      {sortBy === col.key && <span aria-hidden="true">↓</span>}
                    </button>
                  </th>
                ))}
                {showCost && <th className="num">参考费</th>}
              </tr>
            </thead>
            <tbody>
              {sorted.map((a) => {
                const isOpen = Boolean(expanded[a.id]);
                return (
                  <React.Fragment key={a.id}>
                    <tr
                      className={`agent-row clickable ${isOpen ? 'is-expanded' : ''}`}
                      onClick={() => toggleAgent(a.id)}
                    >
                      <td>
                        <button
                          type="button"
                          className="agent-expand-btn"
                          aria-expanded={isOpen}
                          aria-label={`${isOpen ? '收起' : '展开'} ${a.name} 的 ${a.models.length} 个模型明细`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleAgent(a.id);
                          }}
                        >
                          <span className={`expand-chevron-box ${isOpen ? 'open' : ''}`} aria-hidden="true">
                            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M6 3.5L10.5 8L6 12.5" />
                            </svg>
                          </span>
                          <BrandLogo agentId={a.id} size={26} />
                          <span className="agent-expand-meta">
                            <strong>{a.name}</strong>
                            <span className="expand-state-tag">
                              {isOpen ? `已展开 · ${a.models.length} 个模型` : `${a.models.length} 个模型`}
                            </span>
                          </span>
                        </button>
                      </td>
                      <td>
                        <div className="tag-list">
                          {a.sources.map((s) => (
                            <span key={s} className="source-tag">
                              {SOURCE_LABELS[s] || s}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="num mono strong" title={formatExact(a.totalTokens)}>
                        {formatTokens(a.totalTokens)}
                      </td>
                      <td className="num mono">{formatTokens(a.inputTokens)}</td>
                      <td className="num mono accent-cache">{formatTokens(a.cacheReadTokens)}</td>
                      <td className="num mono">{formatTokens(a.cacheWriteTokens)}</td>
                      <td className="num mono">{formatTokens(a.outputTokens)}</td>
                      <td className="num mono">{formatExact(a.events)}</td>
                      {showCost && (
                        <td
                          className="num mono"
                          title={
                            a.unpricedTokens > 0 && a.estimatedCostUsd !== null
                              ? `部分未计价：${formatExact(a.unpricedTokens)} Token 未匹配公开参考价`
                              : undefined
                          }
                        >
                          {formatCurrency(a.estimatedCostUsd, currency)}
                          {a.unpricedTokens > 0 && a.estimatedCostUsd !== null ? '*' : ''}
                        </td>
                      )}
                    </tr>

                    {isOpen &&
                      a.models.map((m) => (
                        <tr key={`${a.id}-${m.model}-${m.provider}`} className="model-subrow">
                          <td colSpan={2} className="subrow-indent">
                            <div className="agent-cell">
                              <BrandLogo model={m.model} provider={m.provider} size={22} />
                              <span className="mono">{m.model}</span>
                            </div>
                          </td>
                          <td className="num mono" title={formatExact(m.totalTokens)}>
                            {formatTokens(m.totalTokens)}
                          </td>
                          <td className="num mono">{formatTokens(m.inputTokens)}</td>
                          <td className="num mono">{formatTokens(m.cacheReadTokens)}</td>
                          <td className="num mono">{formatTokens(m.cacheWriteTokens)}</td>
                          <td className="num mono">{formatTokens(m.outputTokens)}</td>
                          <td className="num mono">{formatExact(m.events)}</td>
                          {showCost && (
                            <td className="num mono">
                              {formatCurrency(m.estimatedCostUsd, currency)}
                              {m.unpricedTokens > 0 && m.estimatedCostUsd !== null ? '*' : ''}
                            </td>
                          )}
                        </tr>
                      ))}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
