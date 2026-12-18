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

  const width = 980;
  const height = 264;
  const padL = 74;
  const padR = 14;
  const padT = 18;
  const padB = 30;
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

  const hovered = hoveredIdx !== null ? series[hoveredIdx] : null;
  const barStep = series.length > 0 ? chartW / series.length : chartW;
  const barW = Math.max(2, Math.min(28, barStep * 0.68));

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

  return (
    <section className="glass-card chart-card">
      <div className="card-header">
        <div className="card-title-group">
          <h2>{isCum ? '累计成长' : '消耗趋势'}</h2>
          {hovered && (
            <span className="hover-pill mono">
              {hovered.bucket} · {isCum ? `累计 ${formatTokens(hovered.cumulative)} (+${formatTokens(hovered.total)})` : formatTokens(hovered.total)}
            </span>
          )}
        </div>
        <div className="chart-controls">
          <div className="pill-group">
            <button className={`pill pill-sm ${view === 'agent' ? 'active' : ''}`} onClick={() => setView('agent')}>
              Agent
            </button>
            <button className={`pill pill-sm ${view === 'type' ? 'active' : ''}`} onClick={() => setView('type')}>
              类型
            </button>
            <button className={`pill pill-sm ${view === 'cumulative' ? 'active' : ''}`} onClick={() => setView('cumulative')}>
              累计
            </button>
          </div>
          <div className="pill-group">
            {GRANULARITIES.map((g) => (
              <button
                key={g.key}
                className={`pill pill-sm ${granularity === g.key ? 'active' : ''}`}
                onClick={() => onGranularityChange(g.key)}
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
                <path d={linePath} fill="none" stroke="#60a5fa" strokeWidth="2.5" strokeLinejoin="round" />
              </>
            )}

            {series.map((b, idx) => {
              const cx = padL + idx * barStep + barStep / 2;
              const x = cx - barW / 2;
              const showLabel =
                series.length <= 12 ||
                idx === 0 ||
                idx === series.length - 1 ||
                idx % Math.ceil(series.length / 8) === 0;

              if (isCum) {
                const pt = cumPoints[idx];
                return (
                  <g key={b.bucket} onMouseEnter={() => setHoveredIdx(idx)}>
                    <rect
                      x={padL + idx * barStep}
                      y={padT}
                      width={barStep}
                      height={chartH}
                      fill={hoveredIdx === idx ? 'var(--hover-col)' : 'transparent'}
                    />
                    {hoveredIdx === idx && (
                      <>
                        <line x1={pt.x} x2={pt.x} y1={padT} y2={padT + chartH} stroke="#60a5fa" strokeDasharray="3 3" opacity="0.7" />
                        <circle cx={pt.x} cy={pt.y} r="5" fill="#60a5fa" stroke="var(--surface-solid)" strokeWidth="2" />
                      </>
                    )}
                    {showLabel && (
                      <text x={cx} y={height - 8} textAnchor="middle" className="axis-label">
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
                <g key={b.bucket} onMouseEnter={() => setHoveredIdx(idx)} className="bar-group">
                  <rect
                    x={padL + idx * barStep}
                    y={padT}
                    width={barStep}
                    height={chartH}
                    fill={hoveredIdx === idx ? 'var(--hover-col)' : 'transparent'}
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
                        opacity={hoveredIdx === null || hoveredIdx === idx ? 0.94 : 0.32}
                      />
                    );
                  })}
                  {showLabel && (
                    <text x={cx} y={height - 8} textAnchor="middle" className="axis-label">
                      {b.bucket.length === 10 ? b.bucket.slice(5) : b.bucket}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {hovered && !isCum && (
            <div className="floating-tooltip">
              <div className="tt-head">
                <span className="mono">{hovered.bucket}</span>
                <strong className="mono" title={formatExact(hovered.total)}>{formatTokens(hovered.total)}</strong>
              </div>
              <div className="tt-list">
                {view === 'agent'
                  ? Object.entries(hovered.byAgent)
                      .sort((a, b) => b[1] - a[1])
                      .slice(0, 5)
                      .map(([aid, val]) => (
                        <div key={aid} className="tt-item">
                          <span>
                            <i style={{ background: agentColorMap.get(aid) || '#60a5fa' }} />
                            {agentNameMap.get(aid) || aid}
                          </span>
                          <span className="mono">{formatTokens(val)}</span>
                        </div>
                      ))
                  : TOKEN_TYPE_SERIES.map((t) => (
                      <div key={t.key} className="tt-item">
                        <span>
                          <i style={{ background: t.color }} />
                          {t.label}
                        </span>
                        <span className="mono">{formatTokens(hovered[t.key])}</span>
                      </div>
                    ))}
              </div>
            </div>
          )}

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
        </div>
      )}
    </section>
  );
};
