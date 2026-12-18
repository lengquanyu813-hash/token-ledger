import React, { useState } from 'react';
import type { CurrencyCode } from '../types.ts';
import { formatCurrency, formatExact, formatTokens, type AgentWithModels } from '../utils/aggregate.ts';

interface Props {
  agents: AgentWithModels[];
  showCost: boolean;
  currency: CurrencyCode;
}

const SOURCE_LABELS: Record<string, string> = {
  'local-log': '本机日志',
  'api-proxy': 'API 代理',
  'api-ingest': 'API 上报',
  import: '批量导入',
  manual: '手动录入',
};

export const AgentTable: React.FC<Props> = ({ agents, showCost, currency }) => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [sortBy, setSortBy] = useState<'totalTokens' | 'inputTokens' | 'cacheReadTokens' | 'outputTokens' | 'events'>('totalTokens');

  const sorted = [...agents].sort((a, b) => b[sortBy] - a[sortBy]);

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2>各 Agent 详细账单</h2>
          <span className="card-sub">点击行展开查看该 Agent 下各模型的精确 Token 拆分</span>
        </div>
      </div>

      {sorted.length === 0 ? (
        <div className="empty-state">暂无记录</div>
      ) : (
        <div className="table-wrap">
          <table className="ledger-table">
            <thead>
              <tr>
                <th>Agent</th>
                <th>数据来源</th>
                <th className="num clickable" onClick={() => setSortBy('totalTokens')}>
                  总 Token {sortBy === 'totalTokens' ? '↓' : ''}
                </th>
                <th className="num clickable" onClick={() => setSortBy('inputTokens')}>
                  新增输入 {sortBy === 'inputTokens' ? '↓' : ''}
                </th>
                <th className="num clickable" onClick={() => setSortBy('cacheReadTokens')}>
                  缓存读取 {sortBy === 'cacheReadTokens' ? '↓' : ''}
                </th>
                <th className="num clickable" onClick={() => setSortBy('outputTokens')}>
                  输出 {sortBy === 'outputTokens' ? '↓' : ''}
                </th>
                <th className="num clickable" onClick={() => setSortBy('events')}>
                  记录数 {sortBy === 'events' ? '↓' : ''}
                </th>
                {showCost && <th className="num">估算费用</th>}
              </tr>
            </thead>
            <tbody>
              {sorted.map((a) => {
                const isOpen = Boolean(expanded[a.id]);
                return (
                  <React.Fragment key={a.id}>
                    <tr
                      className="agent-row clickable"
                      onClick={() => setExpanded((prev) => ({ ...prev, [a.id]: !prev[a.id] }))}
                    >
                      <td>
                        <div className="agent-cell">
                          <span className="chevron">{isOpen ? '▾' : '▸'}</span>
                          <i className="dot" style={{ background: a.color || '#3B82F6' }} />
                          <div>
                            <strong>{a.name}</strong>
                            <div className="cell-sub">{a.firstDate} ~ {a.lastDate}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="tag-list">
                          {a.sources.map((s) => (
                            <span key={s} className={`source-tag src-${s}`}>
                              {SOURCE_LABELS[s] || s}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="num mono strong" title={formatExact(a.totalTokens)}>
                        {formatTokens(a.totalTokens)}
                        <div className="cell-sub">{a.sharePct.toFixed(1)}%</div>
                      </td>
                      <td className="num mono">{formatTokens(a.inputTokens)}</td>
                      <td className="num mono accent-cache">{formatTokens(a.cacheReadTokens)}</td>
                      <td className="num mono">{formatTokens(a.outputTokens)}</td>
                      <td className="num mono">{formatExact(a.events)}</td>
                      {showCost && <td className="num mono">{formatCurrency(a.estimatedCostUsd, currency)}</td>}
                    </tr>

                    {isOpen &&
                      a.models.map((m) => (
                        <tr key={`${a.id}-${m.model}`} className="model-subrow">
                          <td colSpan={2} className="subrow-indent">
                            <span className="provider-pill">{m.provider}</span>
                            <span className="mono">{m.model}</span>
                          </td>
                          <td className="num mono" title={formatExact(m.totalTokens)}>
                            {formatTokens(m.totalTokens)}
                          </td>
                          <td className="num mono">{formatTokens(m.inputTokens)}</td>
                          <td className="num mono">{formatTokens(m.cacheReadTokens)}</td>
                          <td className="num mono">{formatTokens(m.outputTokens)}</td>
                          <td className="num mono">{formatExact(m.events)}</td>
                          {showCost && <td className="num mono">{formatCurrency(m.estimatedCostUsd, currency)}</td>}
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
