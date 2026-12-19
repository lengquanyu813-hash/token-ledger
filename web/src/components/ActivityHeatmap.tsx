import React, { useState } from 'react';
import { formatExact, formatTokens, type HeatmapCell } from '../utils/aggregate.ts';

interface Props {
  cells: HeatmapCell[];
}

export const ActivityHeatmap: React.FC<Props> = ({ cells }) => {
  const [hovered, setHovered] = useState<HeatmapCell | null>(null);
  const [pinned, setPinned] = useState<HeatmapCell | null>(null);

  const nonZero = cells.map((c) => c.total).filter((v) => v > 0).sort((a, b) => a - b);
  const yearTotal = cells.reduce((s, c) => s + c.total, 0);
  const q1 = nonZero[Math.floor(nonZero.length * 0.25)] || 1;
  const q2 = nonZero[Math.floor(nonZero.length * 0.5)] || 2;
  const q3 = nonZero[Math.floor(nonZero.length * 0.8)] || 3;

  function levelFor(total: number): number {
    if (total <= 0) return 0;
    if (total <= q1) return 1;
    if (total <= q2) return 2;
    if (total <= q3) return 3;
    return 4;
  }

  const firstDate = cells[0]?.date;
  const padDays = firstDate ? new Date(`${firstDate}T00:00:00Z`).getUTCDay() : 0;
  const padded: Array<HeatmapCell | null> = [
    ...Array.from({ length: padDays }, () => null),
    ...cells,
  ];
  const weeks: Array<Array<HeatmapCell | null>> = [];
  for (let i = 0; i < padded.length; i += 7) {
    weeks.push(padded.slice(i, i + 7));
  }

  const monthLabels: Array<{ colIdx: number; label: string }> = [];
  let lastMonth = '';
  weeks.forEach((week, wi) => {
    const firstValid = week.find((c) => c !== null);
    if (!firstValid) return;
    const ym = firstValid.date.slice(0, 7);
    if (ym !== lastMonth) {
      lastMonth = ym;
      const monthNum = Number(firstValid.date.slice(5, 7));
      if (monthLabels.length === 0 || wi - monthLabels[monthLabels.length - 1].colIdx >= 3) {
        monthLabels.push({ colIdx: wi, label: `${monthNum}月` });
      }
    }
  });

  const colPitch = 16; // 13px cell + 3px gap
  const activeCell = hovered || pinned;

  return (
    <section className="glass-card">
      <div className="card-header">
        <div className="card-title-group">
          <h2>活跃日历</h2>
          <span className="quiet-stat mono">
            {nonZero.length} 天 · {formatTokens(yearTotal)}
          </span>
        </div>
        <div className="hm-legend" aria-hidden="true">
          <span>少</span>
          {[0, 1, 2, 3, 4].map((lv) => (
            <span key={lv} className={`hm-cell lv-${lv}`} />
          ))}
          <span>多</span>
        </div>
      </div>

      <div className="heatmap-scroll">
        <div className="gh-calendar">
          <div className="gh-months" style={{ width: `${weeks.length * colPitch}px` }}>
            {monthLabels.map((m) => (
              <span
                key={`${m.colIdx}-${m.label}`}
                className="gh-month-label"
                style={{ left: `${m.colIdx * colPitch}px` }}
              >
                {m.label}
              </span>
            ))}
          </div>

          <div className="gh-body">
            <div className="gh-weekdays" aria-hidden="true">
              <span />
              <span>一</span>
              <span />
              <span>三</span>
              <span />
              <span>五</span>
              <span />
            </div>

            <div className="heatmap-grid" onMouseLeave={() => setHovered(null)}>
              {weeks.map((week, wi) => (
                <div key={wi} className="hm-col">
                  {week.map((cell, di) =>
                    cell ? (
                      <button
                        key={cell.date}
                        type="button"
                        className={`hm-cell lv-${levelFor(cell.total)} ${
                          activeCell?.date === cell.date ? 'active' : ''
                        }`}
                        aria-pressed={pinned?.date === cell.date}
                        aria-label={`${cell.date}：${formatTokens(cell.total)} Token`}
                        title={`${cell.date}：${formatTokens(cell.total)}（${formatExact(cell.total)}）`}
                        onMouseEnter={() => setHovered(cell)}
                        onFocus={() => setHovered(cell)}
                        onBlur={() => setHovered((cur) => (cur?.date === cell.date ? null : cur))}
                        onClick={() => setPinned((prev) => (prev?.date === cell.date ? null : cell))}
                      />
                    ) : (
                      <span key={`pad-${wi}-${di}`} className="hm-cell empty" aria-hidden="true" />
                    )
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {activeCell && (
        <div className="hm-inspector" role="status" aria-live="polite">
          <div className="hm-inspector-main">
            <strong className="mono">{activeCell.date}</strong>
            <span className="mono strong">{formatTokens(activeCell.total)}</span>
            <span className="tt-exact mono">精确 {formatExact(activeCell.total)}</span>
            {activeCell.topAgents.length > 0 && (
              <span className="hm-inspector-agents">
                {activeCell.topAgents.map((a) => `${a.name} ${formatTokens(a.total)}`).join(' · ')}
              </span>
            )}
          </div>
          {pinned && (
            <button
              type="button"
              className="btn-link-clear"
              onClick={() => {
                setPinned(null);
                setHovered(null);
              }}
            >
              取消固定
            </button>
          )}
        </div>
      )}
    </section>
  );
};
