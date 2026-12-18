import React from 'react';
import type { CurrencyCode, DashboardFilter, TimeRange } from '../types.ts';

interface Props {
  mode: 'live' | 'static';
  filter: DashboardFilter;
  onFilterChange: (patch: Partial<DashboardFilter>) => void;
  agentOptions: Array<{ id: string; name: string }>;
  modelOptions: string[];
  showCost: boolean;
  onToggleCost: () => void;
  currency: CurrencyCode;
  onToggleCurrency: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  generatedAt: string;
  syncing: boolean;
  onSyncNow: () => void;
  onOpenManage: () => void;
}

const RANGES: Array<{ key: TimeRange; label: string }> = [
  { key: '7d', label: '近 7 天' },
  { key: '30d', label: '近 30 天' },
  { key: '90d', label: '近 90 天' },
  { key: '1y', label: '近 1 年' },
  { key: 'all', label: '全部历史' },
];

export const HeaderBar: React.FC<Props> = ({
  mode,
  filter,
  onFilterChange,
  agentOptions,
  modelOptions,
  showCost,
  onToggleCost,
  currency,
  onToggleCurrency,
  theme,
  onToggleTheme,
  generatedAt,
  syncing,
  onSyncNow,
  onOpenManage,
}) => {
  const formattedTime = generatedAt
    ? new Date(generatedAt).toLocaleString('zh-CN', { hour12: false })
    : '—';

  return (
    <header className="header-bar">
      <div className="header-top">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <rect x="3" y="13" width="4" height="8" rx="1.2" fill="#39d353" />
              <rect x="10" y="8" width="4" height="13" rx="1.2" fill="#58a6ff" />
              <rect x="17" y="3" width="4" height="18" rx="1.2" fill="#d29922" />
            </svg>
          </div>
          <div>
            <div className="brand-title-row">
              <h1>Token Ledger</h1>
              <span className={`badge-mode ${mode === 'live' ? 'is-live' : 'is-static'}`}>
                <i className="status-dot" />
                {mode === 'live' ? '本机实时账本' : '静态展示看板'}
              </span>
            </div>
            <p className="subtitle">
              <span>AI Agent 长期消耗统计</span>
              <span className="sep">·</span>
              <span className="sync-time">最近更新 {formattedTime}</span>
            </p>
          </div>
        </div>

        <div className="header-actions">
          {mode === 'live' && (
            <>
              <button className="btn btn-primary" onClick={onSyncNow} disabled={syncing}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" className={syncing ? 'spin' : ''}>
                  <path d="M1.705 8.005a.75.75 0 0 1 .834.656 5.5 5.5 0 0 0 9.592 2.97l-1.204-1.204a.25.25 0 0 1 .177-.427h3.646a.25.25 0 0 1 .25.25v3.646a.25.25 0 0 1-.427.177l-1.38-1.38A7.002 7.002 0 0 1 1.05 8.84a.75.75 0 0 1 .656-.834ZM8 2.5a5.487 5.487 0 0 0-4.131 1.869l1.204 1.204A.25.25 0 0 1 4.896 6H1.25A.25.25 0 0 1 1 5.75V2.104a.25.25 0 0 1 .427-.177l1.38 1.38A7.002 7.002 0 0 1 14.95 7.16a.75.75 0 0 1-1.49.178A5.5 5.5 0 0 0 8 2.5Z" />
                </svg>
                {syncing ? '同步中...' : '立即同步'}
              </button>
              <button className="btn btn-secondary" onClick={onOpenManage}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M1 3.5c0-.626.292-1.165.7-1.59.406-.422.956-.767 1.579-1.041C4.525.32 6.195 0 8 0c1.805 0 3.475.32 4.722.869.622.274 1.172.62 1.578 1.04.408.426.7.965.7 1.591v9c0 .626-.292 1.165-.7 1.59-.406.422-.956.767-1.579 1.041C11.476 15.68 9.806 16 8 16c-1.805 0-3.475-.32-4.721-.869-.623-.274-1.173-.62-1.579-1.04-.408-.426-.7-.965-.7-1.591Zm1.5 0c0 .133.058.318.282.551.227.237.591.483 1.101.707C4.898 5.205 6.353 5.5 8 5.5c1.646 0 3.101-.295 4.118-.742.508-.224.873-.471 1.1-.708.224-.232.282-.417.282-.55 0-.133-.058-.318-.282-.551-.227-.237-.591-.483-1.101-.707C11.102 1.795 9.647 1.5 8 1.5c-1.646 0-3.101.295-4.118.742-.508.224-.873.471-1.1.708-.224.232-.282.417-.282.55Zm0 4.5c0 .133.058.318.282.551.227.237.591.483 1.101.707C4.898 9.705 6.353 10 8 10c1.646 0 3.101-.295 4.118-.742.508-.224.873-.471 1.1-.708.224-.232.282-.417.282-.55V5.724c-.241.15-.503.286-.778.407C11.475 6.68 9.805 7 8 7c-1.805 0-3.475-.32-4.721-.869a6.15 6.15 0 0 1-.779-.407Zm0 2.225V12.5c0 .133.058.318.282.55.227.237.592.484 1.1.708 1.016.447 2.471.742 4.118.742 1.647 0 3.102-.295 4.117-.742.51-.224.874-.47 1.101-.707.224-.233.282-.418.282-.551v-2.275c-.241.15-.503.285-.778.406-1.247.549-2.917.869-4.722.869-1.805 0-3.475-.32-4.721-.869a6.327 6.327 0 0 1-.779-.406Z" />
                </svg>
                数据管理
              </button>
            </>
          )}
          <button
            className={`btn btn-ghost ${showCost ? 'active' : ''}`}
            onClick={onToggleCost}
            title="切换是否显示参考费用估算"
          >
            {showCost ? '费用参考：开' : '费用参考：关'}
          </button>
          {showCost && (
            <button
              className="btn btn-ghost"
              onClick={onToggleCurrency}
              title="切换参考费用币种（按 1 USD ≈ 7.2 CNY 换算）"
            >
              {currency === 'CNY' ? '¥ 人民币' : '$ 美元'}
            </button>
          )}
          <button className="btn btn-ghost" onClick={onToggleTheme} title="切换深浅色主题">
            {theme === 'dark' ? '浅色外观' : '深色外观'}
          </button>
        </div>
      </div>

      <div className="filter-bar">
        <div className="pill-group" role="group" aria-label="时间范围">
          {RANGES.map((r) => (
            <button
              key={r.key}
              className={`pill ${filter.range === r.key ? 'active' : ''}`}
              onClick={() => onFilterChange({ range: r.key })}
            >
              {r.label}
            </button>
          ))}
        </div>

        <div className="select-group">
          <label className="select-wrap">
            <span>Agent</span>
            <select
              value={filter.agent}
              onChange={(e) => onFilterChange({ agent: e.target.value })}
            >
              <option value="all">全部 Agent（{agentOptions.length}）</option>
              {agentOptions.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>

          <label className="select-wrap">
            <span>模型</span>
            <select
              value={filter.model}
              onChange={(e) => onFilterChange({ model: e.target.value })}
            >
              <option value="all">全部模型（{modelOptions.length}）</option>
              {modelOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>

          {(filter.agent !== 'all' || filter.model !== 'all') && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => onFilterChange({ agent: 'all', model: 'all' })}
            >
              清除筛选
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
