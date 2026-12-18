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

  // Pad front so first column aligns to Sunday=0..Saturday=6 (GitHub contribution grid)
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

  // Compute month header labels at the first week where each month appears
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

  const colPitch = 15; // 12px cell + 3px gap

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2>年度活跃热力图</h2>
          <span className="card-sub">
            近 365 天活跃 <strong className="mono">{nonZero.length}</strong> 天 · 共消耗{' '}
            <strong className="mono">{formatTokens(yearTotal)}</strong> Token
          </span>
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

      <div className="hm-footer">
        {hovered ? (
          <div className="hm-detail">
            <strong className="mono">{hovered.date}</strong>
            <span className="mono">
              {formatTokens(hovered.total)}（精确 {formatExact(hovered.total)}）
            </span>
            {hovered.topAgents.length > 0 && (
              <span className="hm-top-agents">
                {hovered.topAgents.map((a) => `${a.name} ${formatTokens(a.total)}`).join(' · ')}
              </span>
            )}
          </div>
        ) : (
          <span className="card-sub">将鼠标悬停在任意日期方块上查看当天消耗与主要 Agent</span>
        )}
      </div>
    </section>
  );
};
