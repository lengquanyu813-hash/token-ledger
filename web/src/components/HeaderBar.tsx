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
  onOpenCostDetail: () => void;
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
  { key: '7d', label: '7天' },
  { key: '30d', label: '30天' },
  { key: '90d', label: '90天' },
  { key: '1y', label: '1年' },
  { key: 'all', label: '全部' },
];

export const HeaderBar: React.FC<Props> = ({
  mode,
  filter,
  onFilterChange,
  agentOptions,
  modelOptions,
  showCost,
  onToggleCost,
  onOpenCostDetail,
  currency,
  onToggleCurrency,
  theme,
  onToggleTheme,
  generatedAt,
  syncing,
  onSyncNow,
  onOpenManage,
}) => {
  const hasActiveFilter = filter.agent !== 'all' || filter.model !== 'all';
  const formattedUpdated = generatedAt
    ? (() => {
        const dt = new Date(generatedAt);
        if (Number.isNaN(dt.getTime())) return '';
        return dt.toLocaleString('zh-CN', {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
      })()
    : '';

  return (
    <header className="header-bar">
      <div className="glass-nav">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <rect x="3" y="13" width="4" height="8" rx="1.4" fill="#34d399" />
              <rect x="10" y="8" width="4" height="13" rx="1.4" fill="#60a5fa" />
              <rect x="17" y="3" width="4" height="18" rx="1.4" fill="#f59e0b" />
            </svg>
          </div>
          <h1>Token Ledger</h1>
          <span className={`live-dot ${mode === 'live' ? 'is-live' : 'is-static'}`} title={mode === 'live' ? '本机实时模式' : '静态看板模式'} />
        </div>

        <div className="pill-group nav-ranges" role="group" aria-label="时间范围">
          {RANGES.map((r) => (
            <button
              key={r.key}
              type="button"
              aria-pressed={filter.range === r.key}
              className={`pill ${filter.range === r.key ? 'active' : ''}`}
              onClick={() => onFilterChange({ range: r.key })}
            >
              {r.label}
            </button>
          ))}
        </div>

        <div className="header-actions">
          <button
            type="button"
            aria-pressed={showCost}
            className={`btn btn-glass ${showCost ? 'active' : ''}`}
            onClick={onToggleCost}
            title="显示或隐藏官方参考费用"
          >
            {showCost ? (currency === 'CNY' ? '¥ 费用' : '$ 费用') : '费用'}
          </button>

          {showCost && (
            <>
              <button
                type="button"
                className="btn btn-glass btn-cost-detail"
                onClick={onOpenCostDetail}
                title="查看具体每个模型的官方估算花费"
              >
                模型花费
              </button>
              <button
                type="button"
                className="btn btn-glass btn-icon-text"
                onClick={onToggleCurrency}
                title="切换人民币 / 美元"
              >
                {currency === 'CNY' ? '¥→$' : '$→¥'}
              </button>
            </>
          )}

          {mode === 'live' && (
            <>
              <button className="btn btn-accent" onClick={onSyncNow} disabled={syncing}>
                <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" className={syncing ? 'spin' : ''}>
                  <path d="M1.705 8.005a.75.75 0 0 1 .834.656 5.5 5.5 0 0 0 9.592 2.97l-1.204-1.204a.25.25 0 0 1 .177-.427h3.646a.25.25 0 0 1 .25.25v3.646a.25.25 0 0 1-.427.177l-1.38-1.38A7.002 7.002 0 0 1 1.05 8.84a.75.75 0 0 1 .656-.834ZM8 2.5a5.487 5.487 0 0 0-4.131 1.869l1.204 1.204A.25.25 0 0 1 4.896 6H1.25A.25.25 0 0 1 1 5.75V2.104a.25.25 0 0 1 .427-.177l1.38 1.38A7.002 7.002 0 0 1 14.95 7.16a.75.75 0 0 1-1.49.178A5.5 5.5 0 0 0 8 2.5Z" />
                </svg>
                {syncing ? '同步中' : '同步'}
              </button>
              <button className="btn btn-glass" onClick={onOpenManage}>
                管理
              </button>
            </>
          )}

          <button
            className="btn btn-glass btn-icon"
            onClick={onToggleTheme}
            title={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
            aria-label="切换深浅色主题"
          >
            {theme === 'dark' ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            )}
          </button>
        </div>
      </div>

      <div className="sub-toolbar">
        <div className="select-group">
          <select
            className="glass-select"
            aria-label="筛选 Agent"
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

          <select
            className="glass-select"
            aria-label="筛选模型"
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

          {hasActiveFilter && (
            <button
              className="btn btn-glass btn-sm"
              onClick={() => onFilterChange({ agent: 'all', model: 'all' })}
            >
              重置筛选
            </button>
          )}
        </div>
        {formattedUpdated && (
          <span className="quiet-stat mono" title={`快照生成时间：${generatedAt}`}>
            更新于 {formattedUpdated}
          </span>
        )}
      </div>
    </header>
  );
};
