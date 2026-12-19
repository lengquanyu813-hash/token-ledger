import React, { useEffect, useMemo, useState } from 'react';
import type { CurrencyCode, DashboardFilter, ModelSummary } from '../types.ts';
import {
  DEFAULT_CNY_RATE,
  formatCurrency,
  formatExact,
  formatTokens,
  type DerivedDashboardData,
} from '../utils/aggregate.ts';
import { BrandLogo } from './BrandLogo.tsx';

interface Props {
  open: boolean;
  models: ModelSummary[];
  summary: DerivedDashboardData['summary'];
  filter: DashboardFilter;
  selectedAgentName: string | null;
  currency: CurrencyCode;
  pricingUpdatedAt?: string;
  fxCnyPerUsd?: number;
  onToggleCurrency: () => void;
  onSelectModel: (model: string) => void;
  onClose: () => void;
}

const RANGE_LABELS: Record<DashboardFilter['range'], string> = {
  '7d': '近 7 天',
  '30d': '近 30 天',
  '90d': '近 90 天',
  '1y': '近 1 年',
  all: '全部时间',
};

export const CostBreakdownModal: React.FC<Props> = ({
  open,
  models,
  summary,
  filter,
  selectedAgentName,
  currency,
  pricingUpdatedAt,
  fxCnyPerUsd = DEFAULT_CNY_RATE,
  onToggleCurrency,
  onSelectModel,
  onClose,
}) => {
  const [sortBy, setSortBy] = useState<'cost' | 'tokens'>('cost');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const { sortedModels, totalCostUsd, pricedCount, maxCostUsd } = useMemo(() => {
    let costSum = 0;
    let priced = 0;
    let maxCost = 0;
    for (const m of models) {
      if (m.estimatedCostUsd !== null && Number.isFinite(m.estimatedCostUsd)) {
        costSum += m.estimatedCostUsd;
        priced += 1;
        if (m.estimatedCostUsd > maxCost) maxCost = m.estimatedCostUsd;
      }
    }

    const list = [...models].sort((a, b) => {
      if (sortBy === 'tokens') return b.totalTokens - a.totalTokens;
      const ca = a.estimatedCostUsd;
      const cb = b.estimatedCostUsd;
      if (ca === null && cb === null) return b.totalTokens - a.totalTokens;
      if (ca === null) return 1;
      if (cb === null) return -1;
      if (cb !== ca) return cb - ca;
      return b.totalTokens - a.totalTokens;
    });

    return {
      sortedModels: list,
      totalCostUsd: priced > 0 ? costSum : null,
      pricedCount: priced,
      maxCostUsd: maxCost,
    };
  }, [models, sortBy]);

  if (!open) return null;

  const dailyAvgUsd =
    totalCostUsd !== null && summary.activeDays > 0
      ? totalCostUsd / summary.activeDays
      : null;

  const scopeParts = [RANGE_LABELS[filter.range]];
  if (selectedAgentName) scopeParts.push(selectedAgentName);
  if (filter.model !== 'all') scopeParts.push(filter.model);

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cost-drawer-title"
      onClick={onClose}
    >
      <div className="drawer-panel cost-drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <h2 id="cost-drawer-title">各模型花费明细</h2>
            <div className="cost-drawer-sub">
              <span>{scopeParts.join(' · ')}</span>
              <span className="dot-sep" />
              <span>已计价 {pricedCount} / {models.length} 个模型</span>
              {summary.unpricedTokens > 0 && (
                <>
                  <span className="dot-sep" />
                  <span>未计价 {formatTokens(summary.unpricedTokens)}</span>
                </>
              )}
            </div>
          </div>

          <div className="cost-drawer-actions">
            <div className="pill-group pill-group-sm" role="group" aria-label="币种切换">
              <button
                type="button"
                aria-pressed={currency === 'CNY'}
                className={`pill pill-sm ${currency === 'CNY' ? 'active' : ''}`}
                onClick={() => currency !== 'CNY' && onToggleCurrency()}
              >
                ¥ 人民币
              </button>
              <button
                type="button"
                aria-pressed={currency === 'USD'}
                className={`pill pill-sm ${currency === 'USD' ? 'active' : ''}`}
                onClick={() => currency !== 'USD' && onToggleCurrency()}
              >
                $ 美元
              </button>
            </div>
            <button
              type="button"
              className="btn btn-glass btn-sm"
              onClick={onClose}
              aria-label="关闭模型花费明细"
            >
              关闭
            </button>
          </div>
        </div>

        <div className="cost-summary-strip">
          <div className="cost-summary-box cost-summary-primary">
            <span className="cost-summary-label">公开 API 参考总估费</span>
            <strong className="cost-summary-value num-display">
              {formatCurrency(totalCostUsd, currency, fxCnyPerUsd)}
            </strong>
          </div>
          <div className="cost-summary-box">
            <span className="cost-summary-label">活跃日均参考估费</span>
            <strong className="cost-summary-value mono">
              {formatCurrency(dailyAvgUsd, currency, fxCnyPerUsd)}
            </strong>
          </div>
          <div className="cost-summary-box">
            <span className="cost-summary-label">累计消耗 Token</span>
            <strong className="cost-summary-value mono">
              {formatTokens(summary.totalTokens)}
            </strong>
          </div>
        </div>

        <div className="cost-toolbar">
          <span className="cost-toolbar-note">
            按厂商公开 API 价目参考估算（非实际账单，不含订阅/免费额度/区域差价）
            {currency === 'CNY' ? ` · 汇率 1 USD = ¥${fxCnyPerUsd}` : ''}
            {pricingUpdatedAt ? ` · 价表 ${pricingUpdatedAt}` : ''}
          </span>
          <div className="pill-group pill-group-sm" role="group" aria-label="排序方式">
            <button
              type="button"
              aria-pressed={sortBy === 'cost'}
              className={`pill pill-sm ${sortBy === 'cost' ? 'active' : ''}`}
              onClick={() => setSortBy('cost')}
            >
              按花费
            </button>
            <button
              type="button"
              aria-pressed={sortBy === 'tokens'}
              className={`pill pill-sm ${sortBy === 'tokens' ? 'active' : ''}`}
              onClick={() => setSortBy('tokens')}
            >
              按 Token
            </button>
          </div>
        </div>

        <div className="drawer-body">
          {sortedModels.length === 0 ? (
            <div className="empty-state">当前筛选条件下暂无模型花费数据</div>
          ) : (
            <div className="cost-model-list">
              {sortedModels.map((m, idx) => {
                const cost = m.estimatedCostUsd;
                const sharePct =
                  cost !== null && totalCostUsd && totalCostUsd > 0
                    ? (cost / totalCostUsd) * 100
                    : 0;
                const barWidth =
                  cost !== null && maxCostUsd > 0
                    ? Math.max(2, (cost / maxCostUsd) * 100)
                    : 0;
                const isSelected = filter.model === m.model;

                return (
                  <div
                    key={`${m.model}-${m.provider}`}
                    className={`cost-model-row ${isSelected ? 'is-selected' : ''}`}
                  >
                    <div className="cost-model-head">
                      <div className="cost-model-identity">
                        <span className="cost-rank-num mono">{idx + 1}</span>
                        <BrandLogo model={m.model} provider={m.provider} size={28} />
                        <div className="cost-model-name-wrap">
                          <span className="cost-model-name mono" title={m.model}>
                            {m.model}
                          </span>
                          <span className="cost-model-provider">{m.provider}</span>
                        </div>
                      </div>

                      <div className="cost-model-amount">
                        <strong className={`mono ${cost === null ? 'cost-unpriced' : 'cost-money'}`}>
                          {cost === null ? '未定价' : formatCurrency(cost, currency, fxCnyPerUsd)}
                        </strong>
                        <span className="cost-share-pct mono">
                          {cost === null ? '—' : `${sharePct.toFixed(1)}%`}
                        </span>
                      </div>
                    </div>

                    <div className="rank-bar-bg">
                      <div
                        className="rank-bar-fill cost-bar"
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>

                    <div className="cost-model-foot">
                      <div className="cost-token-chips mono">
                        <span>总计 {formatTokens(m.totalTokens)}</span>
                        <span>输入 {formatTokens(m.inputTokens)}</span>
                        <span>缓存读 {formatTokens(m.cacheReadTokens)}</span>
                        {m.cacheWriteTokens > 0 && <span>缓存写 {formatTokens(m.cacheWriteTokens)}</span>}
                        <span>输出 {formatTokens(m.outputTokens)}</span>
                        <span>{formatExact(m.events)} 次</span>
                      </div>
                      <button
                        type="button"
                        className="cost-filter-btn"
                        onClick={() => {
                          onSelectModel(isSelected ? 'all' : m.model);
                          onClose();
                        }}
                      >
                        {isSelected ? '取消筛选' : '仅看此模型'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
