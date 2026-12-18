import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { DashboardFilter } from './types.ts';
import { filterAndAggregate } from './utils/aggregate.ts';
import { loadDashboardData, type LoadedDashboard } from './utils/dataSource.ts';
import { HeaderBar } from './components/HeaderBar.tsx';
import { KpiCards } from './components/KpiCards.tsx';
import { TrendChart } from './components/TrendChart.tsx';
import { BreakdownPanels } from './components/BreakdownPanels.tsx';
import { ActivityHeatmap } from './components/ActivityHeatmap.tsx';
import { AgentTable } from './components/AgentTable.tsx';
import { ManageDrawer } from './components/ManageDrawer.tsx';

export const App: React.FC = () => {
  const [loaded, setLoaded] = useState<LoadedDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [showCost, setShowCost] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('token-ledger-theme');
      if (saved === 'dark' || saved === 'light') return saved;
      if (window.matchMedia?.('(prefers-color-scheme: light)').matches) return 'light';
    }
    return 'dark';
  });

  const [filter, setFilter] = useState<DashboardFilter>({
    range: 'all',
    agent: 'all',
    model: 'all',
    granularity: 'day',
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem('token-ledger-theme', theme);
    } catch {}
  }, [theme]);

  const fetchAll = useCallback(async () => {
    try {
      const data = await loadDashboardData();
      setLoaded(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const handleSyncNow = async () => {
    if (!loaded || loaded.mode !== 'live') return;
    setSyncing(true);
    try {
      await fetch('/api/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      await fetchAll();
    } finally {
      setSyncing(false);
    }
  };

  const derived = useMemo(() => {
    if (!loaded) return null;
    return filterAndAggregate(loaded.stats, filter);
  }, [loaded, filter]);

  if (error) {
    return (
      <div className="app-shell">
        <div className="card error-box">
          <h2>无法加载 Token 账本数据</h2>
          <p>{error}</p>
          <button className="btn btn-primary" onClick={fetchAll}>
            重试加载
          </button>
        </div>
      </div>
    );
  }

  if (!loaded || !derived) {
    return (
      <div className="app-shell">
        <div className="card empty-state">正在加载 Token 长期账本...</div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <HeaderBar
        mode={loaded.mode}
        filter={filter}
        onFilterChange={(patch) => setFilter((prev) => ({ ...prev, ...patch }))}
        agentOptions={derived.allAgentOptions}
        modelOptions={derived.allModelOptions}
        showCost={showCost}
        onToggleCost={() => setShowCost((v) => !v)}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        generatedAt={loaded.stats.generatedAt}
        syncing={syncing}
        onSyncNow={handleSyncNow}
        onOpenManage={() => setManageOpen(true)}
      />

      <main className="main-stack">
        <KpiCards
          summary={derived.summary}
          agents={derived.agents}
          showCost={showCost}
          onSelectAgent={(id) =>
            setFilter((prev) => ({ ...prev, agent: prev.agent === id ? 'all' : id }))
          }
        />

        <TrendChart
          series={derived.series}
          agents={derived.agents}
          granularity={filter.granularity}
          onGranularityChange={(g) => setFilter((prev) => ({ ...prev, granularity: g }))}
        />

        <BreakdownPanels
          agents={derived.agents}
          models={derived.models}
          totalTokens={derived.summary.totalTokens}
          selectedAgent={filter.agent}
          selectedModel={filter.model}
          showCost={showCost}
          onSelectAgent={(id) => setFilter((prev) => ({ ...prev, agent: id }))}
          onSelectModel={(model) => setFilter((prev) => ({ ...prev, model }))}
        />

        <ActivityHeatmap cells={derived.heatmap} />

        <AgentTable agents={derived.agents} showCost={showCost} />
      </main>

      <footer className="footer-note">
        <span>Token Ledger · 隐私优先的 AI Agent 长期消耗统计（不含任何 Prompt 或代码）</span>
      </footer>

      {loaded.mode === 'live' && loaded.live && (
        <ManageDrawer
          open={manageOpen}
          live={loaded.live}
          onClose={() => setManageOpen(false)}
          onRefresh={fetchAll}
        />
      )}
    </div>
  );
};
