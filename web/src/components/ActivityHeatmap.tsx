import React, { useState } from 'react';
import { formatExact, formatTokens, type HeatmapCell } from '../utils/aggregate.ts';

interface Props {
  cells: HeatmapCell[];
}

export const ActivityHeatmap: React.FC<Props> = ({ cells }) => {
  const [hovered, setHovered] = useState<HeatmapCell | null>(null);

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

  const colPitch = 15;

  return (
    <section className="glass-card">
      <div className="card-header">
        <div className="card-title-group">
          <h2>活跃日历</h2>
          {hovered ? (
            <span className="hover-pill mono">
              {hovered.date} · {formatTokens(hovered.total)}
              {hovered.topAgents.length > 0 &&
                ` · ${hovered.topAgents.map((a) => `${a.name} ${formatTokens(a.total)}`).join(' / ')}`}
            </span>
          ) : (
            <span className="quiet-stat mono">
              {nonZero.length} 天 · {formatTokens(yearTotal)}
            </span>
          )}
        </div>
        <div className="hm-legend">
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
                      <div
                        key={cell.date}
                        className={`hm-cell lv-${levelFor(cell.total)} ${
                          hovered?.date === cell.date ? 'active' : ''
                        }`}
                        onMouseEnter={() => setHovered(cell)}
                        title={`${cell.date}：${formatTokens(cell.total)}（${formatExact(cell.total)}）`}
                      />
                    ) : (
                      <div key={`pad-${wi}-${di}`} className="hm-cell empty" />
                    )
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
