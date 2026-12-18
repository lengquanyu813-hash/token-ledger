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
  { key: 'day', label: '按日' },
  { key: 'week', label: '按周' },
  { key: 'month', label: '按月' },
  { key: 'year', label: '按年' },
];

const TOKEN_TYPE_SERIES = [
  { key: 'input', label: '新增输入', color: '#58a6ff' },
  { key: 'cacheRead', label: '缓存读取', color: '#39d353' },
  { key: 'cacheWrite', label: '缓存写入', color: '#d29922' },
  { key: 'output', label: '输出', color: '#a371f7' },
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
  const height = 276;
  const padL = 78;
  const padR = 16;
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

  const hovered = hoveredIdx !== null ? series[hoveredIdx] : null;
  const barStep = series.length > 0 ? chartW / series.length : chartW;
  const barW = Math.max(1.5, Math.min(30, barStep * 0.72));

  // Precompute cumulative curve points
  const cumPoints = series.map((b, idx) => {
    const cx = padL + idx * barStep + barStep / 2;
    const cy = padT + chartH * (1 - b.cumulative / maxVal);
    return { x: cx, y: cy, b };
  });
  const linePath = cumPoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    cumPoints.length > 0
      ? `${linePath} L ${cumPoints[cumPoints.length - 1].x.toFixed(1)} ${(padT + chartH).toFixed(1)} L ${cumPoints[0].x.toFixed(1)} ${(padT + chartH).toFixed(1)} Z`
      : '';

  return (
    <section className="card chart-card">
      <div className="card-header">
        <div>
          <h2>{isCum ? '累计 Token 成长曲线' : '长期消耗趋势'}</h2>
          <span className="card-sub">
            共 {series.length} 个周期 · 鼠标移至图表上方查看精确明细
            {granularity === 'day' && series.length > 120 && (
              <>
                {' · '}
                <button
                  type="button"
                  className="inline-link-btn"
                  onClick={() => onGranularityChange('week')}
                >
                  周期较长，切到「按周」更清晰
                </button>
              </>
            )}
          </span>
        </div>
        <div className="chart-controls">
          <div className="pill-group">
            <button
              className={`pill pill-sm ${view === 'agent' ? 'active' : ''}`}
              onClick={() => setView('agent')}
            >
              按 Agent 堆叠
            </button>
            <button
              className={`pill pill-sm ${view === 'type' ? 'active' : ''}`}
              onClick={() => setView('type')}
            >
              按 Token 类型
            </button>
            <button
              className={`pill pill-sm ${view === 'cumulative' ? 'active' : ''}`}
              onClick={() => setView('cumulative')}
            >
              累计成长曲线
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
        <div className="empty-state">当前筛选条件下暂无趋势数据</div>
      ) : (
        <div className="trend-wrap">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="trend-svg"
            onMouseLeave={() => setHoveredIdx(null)}
          >
            <defs>
              <linearGradient id="cumAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2f81f7" stopOpacity="0.34" />
                <stop offset="100%" stopColor="#2f81f7" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {yTicks.map((t, i) => (
              <g key={i}>
                <line
                  x1={padL}
                  x2={width - padR}
                  y1={t.y}
                  y2={t.y}
                  className="grid-line"
                />
                <text x={padL - 10} y={t.y + 4} textAnchor="end" className="axis-label">
                  {formatTokens(t.val)}
                </text>
              </g>
            ))}

            {isCum && areaPath && (
              <>
                <path d={areaPath} fill="url(#cumAreaGrad)" />
                <path d={linePath} fill="none" stroke="#2f81f7" strokeWidth="2.4" strokeLinejoin="round" />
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
                        <line
                          x1={pt.x}
                          x2={pt.x}
                          y1={padT}
                          y2={padT + chartH}
                          stroke="#2f81f7"
                          strokeDasharray="3 3"
                          opacity="0.7"
                        />
                        <circle cx={pt.x} cy={pt.y} r="4.5" fill="#2f81f7" stroke="var(--surface)" strokeWidth="2" />
                      </>
                    )}
                    {showLabel && (
                      <text x={cx} y={height - 10} textAnchor="middle" className="axis-label">
                        {b.bucket.length === 10 ? b.bucket.slice(5) : b.bucket}
                      </text>
                    )}
                  </g>
                );
              }

              const segments: Array<{ key: string; val: number; color: string }> =
                view === 'agent'
                  ? orderedAgentIds
                      .filter((aid) => (b.byAgent[aid] || 0) > 0)
                      .map((aid) => ({
                        key: aid,
                        val: b.byAgent[aid] || 0,
                        color: agentColorMap.get(aid) || '#58a6ff',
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
                        rx={barW > 4 ? 2 : 0.5}
                        fill={seg.color}
                        opacity={hoveredIdx === null || hoveredIdx === idx ? 0.94 : 0.4}
                      />
                    );
                  })}
                  {showLabel && (
                    <text x={cx} y={height - 10} textAnchor="middle" className="axis-label">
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
                      <i style={{ background: a.color || '#58a6ff' }} />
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

          {hovered && (
            <div className="trend-tooltip">
              <div className="tt-title">
                <span className="mono">{hovered.bucket}</span>
                {isCum ? (
                  <strong className="mono">
                    累计 {formatTokens(hovered.cumulative)}（本期新增 +{formatTokens(hovered.total)}）
                  </strong>
                ) : (
                  <strong className="mono">
                    {formatTokens(hovered.total)}（精确 {formatExact(hovered.total)}）
                  </strong>
                )}
              </div>
              {!isCum && (
                <div className="tt-grid">
                  {view === 'agent'
                    ? Object.entries(hovered.byAgent)
                        .sort((a, b) => b[1] - a[1])
                        .slice(0, 6)
                        .map(([aid, val]) => (
                          <div key={aid} className="tt-row">
                            <span>
                              <i style={{ background: agentColorMap.get(aid) || '#58a6ff' }} />
                              {agentNameMap.get(aid) || aid}
                            </span>
                            <span className="mono">{formatTokens(val)}</span>
                          </div>
                        ))
                    : TOKEN_TYPE_SERIES.map((t) => (
                        <div key={t.key} className="tt-row">
                          <span>
                            <i style={{ background: t.color }} />
                            {t.label}
                          </span>
                          <span className="mono">{formatTokens(hovered[t.key])}</span>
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
