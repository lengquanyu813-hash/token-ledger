import React, { useState } from 'react';
import type { Granularity } from '../types.ts';
import {
  formatExact,
  formatTokens,
  getAgentColor,
  type AgentWithModels,
  type SeriesBucket,
} from '../utils/aggregate.ts';

interface Props {
  series: SeriesBucket[];
  agents: AgentWithModels[];
  granularity: Granularity;
  onGranularityChange: (g: Granularity) => void;
}

const GRANULARITIES: Array<{ key: Granularity; label: string }> = [
  { key: 'day', label: '日' },
  { key: 'week', label: '周' },
  { key: 'month', label: '月' },
  { key: 'year', label: '年' },
];

const TOKEN_TYPE_SERIES = [
  { key: 'input', label: '输入', color: '#60a5fa' },
  { key: 'cacheRead', label: '缓存', color: '#34d399' },
  { key: 'cacheWrite', label: '写入', color: '#f59e0b' },
  { key: 'output', label: '输出', color: '#a78bfa' },
] as const;

type ChartView = 'agent' | 'type' | 'cumulative';

export const TrendChart: React.FC<Props> = ({
  series,
  agents,
  granularity,
  onGranularityChange,
}) => {
  const [view, setView] = useState<ChartView>('agent');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState<number | null>(null);

  const width = 980;
  const height = 276;
  const padL = 82;
  const padR = 14;
  const padT = 18;
  const padB = 34;
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;

  const isCum = view === 'cumulative';
  const maxVal = Math.max(1, ...series.map((s) => (isCum ? s.cumulative : s.total)));
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
    val: maxVal * f,
    y: padT + chartH * (1 - f),
  }));

  const agentColorMap = new Map(agents.map((a) => [a.id, getAgentColor(a.id, a.color)]));
  const agentNameMap = new Map(agents.map((a) => [a.id, a.name]));
  const orderedAgentIds = agents.map((a) => a.id);

  const safePinned = pinnedIdx !== null && pinnedIdx < series.length ? pinnedIdx : null;
  const activeIdx = hoveredIdx !== null ? hoveredIdx : safePinned;
  const activeBucket = activeIdx !== null ? series[activeIdx] : null;
  const isPinnedActive = safePinned !== null && hoveredIdx === null;

  const barStep = series.length > 0 ? chartW / series.length : chartW;
  const barW = Math.max(2.5, Math.min(28, barStep * 0.68));

  const cumPoints = series.map((b, idx) => ({
    x: padL + idx * barStep + barStep / 2,
    y: padT + chartH * (1 - b.cumulative / maxVal),
  }));
  const linePath = cumPoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    cumPoints.length > 0
      ? `${linePath} L ${cumPoints[cumPoints.length - 1].x.toFixed(1)} ${(padT + chartH).toFixed(1)} L ${cumPoints[0].x.toFixed(1)} ${(padT + chartH).toFixed(1)} Z`
      : '';

  function handleBucketKeyDown(e: React.KeyboardEvent, idx: number) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setPinnedIdx((prev) => (prev === idx ? null : idx));
    } else if (e.key === 'Escape') {
      setPinnedIdx(null);
      setHoveredIdx(null);
    }
  }

  return (
    <section className="glass-card chart-card">
      <div className="card-header">
        <div className="card-title-group">
          <h2>{isCum ? '累计成长' : '消耗趋势'}</h2>
          {activeBucket && (
            <span className="hover-pill mono">
              {activeBucket.bucket} ·{' '}
              {isCum
                ? `累计 ${formatTokens(activeBucket.cumulative)} (+${formatTokens(activeBucket.total)})`
                : formatTokens(activeBucket.total)}
              {isPinnedActive && (
                <button
                  type="button"
                  className="hover-pill-close"
                  aria-label="取消固定当前周期"
                  onClick={() => setPinnedIdx(null)}
                >
                  ×
                </button>
              )}
            </span>
          )}
        </div>
        <div className="chart-controls">
          <div className="pill-group" role="group" aria-label="图表维度">
            <button
              type="button"
              aria-pressed={view === 'agent'}
              className={`pill pill-sm ${view === 'agent' ? 'active' : ''}`}
              onClick={() => setView('agent')}
            >
              Agent
            </button>
            <button
              type="button"
              aria-pressed={view === 'type'}
              className={`pill pill-sm ${view === 'type' ? 'active' : ''}`}
              onClick={() => setView('type')}
            >
              类型
            </button>
            <button
              type="button"
              aria-pressed={view === 'cumulative'}
              className={`pill pill-sm ${view === 'cumulative' ? 'active' : ''}`}
              onClick={() => setView('cumulative')}
            >
              累计
            </button>
          </div>
          <div className="pill-group" role="group" aria-label="时间粒度">
            {GRANULARITIES.map((g) => (
              <button
                key={g.key}
                type="button"
                aria-pressed={granularity === g.key}
                className={`pill pill-sm ${granularity === g.key ? 'active' : ''}`}
                onClick={() => {
                  setPinnedIdx(null);
                  setHoveredIdx(null);
                  onGranularityChange(g.key);
                }}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {series.length === 0 ? (
        <div className="empty-state">暂无数据</div>
      ) : (
        <div className="trend-wrap">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="trend-svg"
            onMouseLeave={() => setHoveredIdx(null)}
          >
            <defs>
              <linearGradient id="cumAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.38" />
                <stop offset="100%" stopColor="#60a5fa" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {yTicks.map((t, i) => (
              <g key={i}>
                <line x1={padL} x2={width - padR} y1={t.y} y2={t.y} className="grid-line" />
                <text x={padL - 10} y={t.y + 4} textAnchor="end" className="axis-label">
                  {formatTokens(t.val)}
                </text>
              </g>
            ))}

            {isCum && areaPath && (
              <>
                <path d={areaPath} fill="url(#cumAreaGrad)" />
                <path d={linePath} fill="none" stroke="#60a5fa" strokeWidth="2.6" strokeLinejoin="round" />
              </>
            )}

            {series.map((b, idx) => {
              const cx = padL + idx * barStep + barStep / 2;
              const x = cx - barW / 2;
              const isSelected = activeIdx === idx;
              const showLabel =
                series.length <= 10 ||
                idx === 0 ||
                idx === series.length - 1 ||
                idx % Math.ceil(series.length / 7) === 0;

              const labelText = `${b.bucket}：${
                isCum
                  ? `累计 ${formatTokens(b.cumulative)}，本期新增 ${formatTokens(b.total)}`
                  : `消耗 ${formatTokens(b.total)}`
              }`;

              if (isCum) {
                const pt = cumPoints[idx];
                return (
                  <g
                    key={b.bucket}
                    tabIndex={0}
                    role="button"
                    aria-label={labelText}
                    aria-pressed={safePinned === idx}
                    className="bar-group"
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onFocus={() => setHoveredIdx(idx)}
                    onBlur={() => setHoveredIdx((cur) => (cur === idx ? null : cur))}
                    onClick={() => setPinnedIdx((prev) => (prev === idx ? null : idx))}
                    onKeyDown={(e) => handleBucketKeyDown(e, idx)}
                  >
                    <rect
                      className="bar-hit-rect"
                      x={padL + idx * barStep}
                      y={padT}
                      width={barStep}
                      height={chartH}
                      fill={isSelected ? 'var(--hover-col)' : 'transparent'}
                    />
                    {isSelected && (
                      <>
                        <line x1={pt.x} x2={pt.x} y1={padT} y2={padT + chartH} stroke="#60a5fa" strokeDasharray="3 3" opacity="0.75" />
                        <circle cx={pt.x} cy={pt.y} r="5.5" fill="#2563eb" stroke="var(--surface-solid)" strokeWidth="2" />
                      </>
                    )}
                    {showLabel && (
                      <text x={cx} y={height - 9} textAnchor="middle" className="axis-label">
                        {b.bucket.length === 10 ? b.bucket.slice(5) : b.bucket}
                      </text>
                    )}
                  </g>
                );
              }

              const segments =
                view === 'agent'
                  ? orderedAgentIds
                      .filter((aid) => (b.byAgent[aid] || 0) > 0)
                      .map((aid) => ({
                        key: aid,
                        val: b.byAgent[aid] || 0,
                        color: agentColorMap.get(aid) || '#60a5fa',
                      }))
                  : TOKEN_TYPE_SERIES.filter((t) => b[t.key] > 0).map((t) => ({
                      key: t.key,
                      val: b[t.key],
                      color: t.color,
                    }));

              let yCursor = padT + chartH;

              return (
                <g
                  key={b.bucket}
                  tabIndex={0}
                  role="button"
                  aria-label={labelText}
                  aria-pressed={safePinned === idx}
                  className="bar-group"
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onFocus={() => setHoveredIdx(idx)}
                  onBlur={() => setHoveredIdx((cur) => (cur === idx ? null : cur))}
                  onClick={() => setPinnedIdx((prev) => (prev === idx ? null : idx))}
                  onKeyDown={(e) => handleBucketKeyDown(e, idx)}
                >
                  <rect
                    className="bar-hit-rect"
                    x={padL + idx * barStep}
                    y={padT}
                    width={barStep}
                    height={chartH}
                    fill={isSelected ? 'var(--hover-col)' : 'transparent'}
                  />
                  {segments.map((seg) => {
                    const rawH = (seg.val / maxVal) * chartH;
                    const segH = Math.min(yCursor - padT, Math.max(0.8, rawH));
                    yCursor -= segH;
                    return (
                      <rect
                        key={seg.key}
                        x={x}
                        y={yCursor}
                        width={barW}
                        height={segH}
                        rx={barW > 4 ? 2.5 : 1}
                        fill={seg.color}
                        opacity={activeIdx === null || isSelected ? 0.96 : 0.34}
                      />
                    );
                  })}
                  {showLabel && (
                    <text x={cx} y={height - 9} textAnchor="middle" className="axis-label">
                      {b.bucket.length === 10 ? b.bucket.slice(5) : b.bucket}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {!isCum && (
            <div className="legend-row">
              {view === 'agent'
                ? agents.slice(0, 8).map((a) => (
                    <span key={a.id} className="legend-item">
                      <i style={{ background: a.color || '#60a5fa' }} />
                      {a.name}
                    </span>
                  ))
                : TOKEN_TYPE_SERIES.map((t) => (
                    <span key={t.key} className="legend-item">
                      <i style={{ background: t.color }} />
                      {t.label}
                    </span>
                  ))}
            </div>
          )}

          {/* Readable, touch & keyboard friendly inspector panel (never overlaps bars) */}
          {activeBucket && (
            <div className="chart-inspector" role="status" aria-live="polite">
              <div className="tt-head">
                <span className="mono strong">{activeBucket.bucket}</span>
                <span className="tt-head-meta">
                  {isCum ? (
                    <strong className="mono">
                      累计 {formatTokens(activeBucket.cumulative)}（本期 +{formatTokens(activeBucket.total)}）
                    </strong>
                  ) : (
                    <>
                      <strong className="mono">{formatTokens(activeBucket.total)}</strong>
                      <span className="tt-exact mono">精确 {formatExact(activeBucket.total)}</span>
                    </>
                  )}
                  {safePinned !== null && (
                    <button
                      type="button"
                      className="btn-link-clear"
                      onClick={() => {
                        setPinnedIdx(null);
                        setHoveredIdx(null);
                      }}
                    >
                      取消固定
                    </button>
                  )}
                </span>
              </div>
              {!isCum && (
                <div className="tt-list">
                  {view === 'agent'
                    ? Object.entries(activeBucket.byAgent)
                        .sort((a, b) => b[1] - a[1])
                        .slice(0, 6)
                        .map(([aid, val]) => (
                          <div key={aid} className="tt-item">
                            <span>
                              <i style={{ background: agentColorMap.get(aid) || '#60a5fa' }} />
                              {agentNameMap.get(aid) || aid}
                            </span>
                            <span className="mono strong">{formatTokens(val)}</span>
                          </div>
                        ))
                    : TOKEN_TYPE_SERIES.map((t) => (
                        <div key={t.key} className="tt-item">
                          <span>
                            <i style={{ background: t.color }} />
                            {t.label}
                          </span>
                          <span className="mono strong">{formatTokens(activeBucket[t.key])}</span>
                        </div>
                      ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
