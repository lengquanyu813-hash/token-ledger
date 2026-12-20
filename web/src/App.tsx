import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CurrencyCode, DashboardFilter } from './types.ts';
import { filterAndAggregate, formatTokens } from './utils/aggregate.ts';
import { loadDashboardData, type LoadedDashboard } from './utils/dataSource.ts';
import { HeaderBar } from './components/HeaderBar.tsx';
import { PublicInsights } from './components/PublicInsights.tsx';
import { PrivateInsights } from './components/PrivateInsights.tsx';
import { KpiCards } from './components/KpiCards.tsx';
import { TrendChart } from './components/TrendChart.tsx';
import { BreakdownPanels } from './components/BreakdownPanels.tsx';
import { ActivityHeatmap } from './components/ActivityHeatmap.tsx';
import { AgentTable } from './components/AgentTable.tsx';
import { ManageDrawer } from './components/ManageDrawer.tsx';
import { CostBreakdownModal } from './components/CostBreakdownModal.tsx';

export const App: React.FC = () => {
  const [loaded, setLoaded] = useState<LoadedDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [costDetailOpen, setCostDetailOpen] = useState(false);
  const [showCost, setShowCost] = useState(false);
  const [currency, setCurrency] = useState<CurrencyCode>('CNY');
  const [toast, setToast] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const autoSyncTriggeredRef = useRef(false);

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

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  const fetchAll = useCallback(async () => {
    try {
      const data = await loadDashboardData();
      setLoaded(data);
      setError(null);
      return data;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    }
  }, []);

  const triggerSync = useCallback(
    async (silent = false) => {
      setSyncing(true);
      try {
        const res = await fetch('/api/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        await fetchAll();
        if (data.status && data.status !== 'ok') {
          setToast({ type: 'error', text: data.status === 'busy' ? '已有同步任务运行中' : '采集未全部成功，已保留上次快照。请查看管理面板。' });
        } else if (data.totalTokensAdded > 0) {
          setToast({
            type: 'ok',
            text: `同步完成：新增 +${formatTokens(data.totalTokensAdded)} Token`,
          });
        } else if (!silent) {
          setToast({ type: 'ok', text: '已是最新数据，无新增 Token' });
        }
      } catch (err) {
        if (!silent) {
          setToast({
            type: 'error',
            text: `同步失败：${err instanceof Error ? err.message : String(err)}`,
          });
        }
      } finally {
        setSyncing(false);
      }
    },
    [fetchAll]
  );

  useEffect(() => {
    fetchAll().then((data) => {
      if (
        data?.mode === 'live' &&
        !autoSyncTriggeredRef.current &&
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('autosync') === '1'
      ) {
        autoSyncTriggeredRef.current = true;
        triggerSync(true);
      }
    });
  }, [fetchAll, triggerSync]);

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
          <button className="btn btn-primary" onClick={() => fetchAll()}>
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
      {toast && (
        <div className={`toast-bar toast-${toast.type}`} role="status">
          <span>{toast.text}</span>
          <button className="toast-close" onClick={() => setToast(null)} aria-label="关闭提示">
            ×
          </button>
        </div>
      )}

      <HeaderBar
        mode={loaded.mode}
        filter={filter}
        onFilterChange={(patch) => setFilter((prev) => ({ ...prev, ...patch }))}
        agentOptions={derived.allAgentOptions}
        modelOptions={derived.allModelOptions}
        showCost={showCost}
        onToggleCost={() => setShowCost((v) => !v)}
        onOpenCostDetail={() => setCostDetailOpen(true)}
        currency={currency}
        onToggleCurrency={() => setCurrency((c) => (c === 'CNY' ? 'USD' : 'CNY'))}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        generatedAt={loaded.stats.generatedAt}
        syncing={syncing}
        onSyncNow={() => triggerSync(false)}
        onOpenManage={() => setManageOpen(true)}
      />

      <main className="main-stack">
        <KpiCards
          summary={derived.summary}
          agents={derived.agents}
          showCost={showCost}
          currency={currency}
          onOpenCostDetail={() => setCostDetailOpen(true)}
          onSelectAgent={(id) =>
            setFilter((prev) => ({ ...prev, agent: prev.agent === id ? 'all' : id }))
          }
        />

        <PublicInsights snapshot={loaded.stats} />
        {loaded.mode === 'live' && <PrivateInsights generation={loaded.stats.generatedAt} />}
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
          currency={currency}
          onOpenCostDetail={() => setCostDetailOpen(true)}
          onSelectAgent={(id) => setFilter((prev) => ({ ...prev, agent: id }))}
          onSelectModel={(model) => setFilter((prev) => ({ ...prev, model }))}
        />

        <ActivityHeatmap cells={derived.heatmap} />

        <AgentTable agents={derived.agents} showCost={showCost} currency={currency} />
      </main>

      <footer className="footer-note">
        <span>Token Ledger</span>
      </footer>

      <CostBreakdownModal
        open={costDetailOpen}
        models={derived.models}
        summary={derived.summary}
        filter={filter}
        selectedAgentName={
          filter.agent === 'all'
            ? null
            : derived.allAgentOptions.find((a) => a.id === filter.agent)?.name || filter.agent
        }
        currency={currency}
        pricingUpdatedAt={loaded.live?.pricing?.updatedAt}
        fxCnyPerUsd={loaded.live?.pricing?.fxCnyPerUsd}
        onToggleCurrency={() => setCurrency((c) => (c === 'CNY' ? 'USD' : 'CNY'))}
        onSelectModel={(model) => setFilter((prev) => ({ ...prev, model }))}
        onClose={() => setCostDetailOpen(false)}
      />

      {loaded.mode === 'live' && loaded.live && (
        <ManageDrawer
          open={manageOpen}
          live={loaded.live}
          onClose={() => setManageOpen(false)}
          onRefresh={async () => {
            await fetchAll();
          }}
        />
      )}
    </div>
  );
};
