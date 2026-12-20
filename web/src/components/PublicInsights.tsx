import React, { useMemo, useState } from 'react';
import type { DailyPoint, StatsSnapshot } from '../types.ts';
import { formatExact, formatTokens, getLocalToday } from '../utils/aggregate.ts';
import './PublicInsights.css';

const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
const dayMs = 86400000;
const offset = (day: string, n: number) => new Date(Date.parse(day) + n * dayMs).toISOString().slice(0, 10);
const total = (days: DailyPoint[]) => days.reduce((sum, day) => sum + day.totalTokens, 0);
const percent = (a: number, b: number) => b ? (100 * a / b).toFixed(1) + '%' : '—';

export function comparePeriods(days: DailyPoint[], today: string) {
  const month = today.slice(0, 7);
  const lastEnd = offset(month + '-01', -1);
  const lastMonth = lastEnd.slice(0, 7);
  const through = Math.min(+lastEnd.slice(-2), +today.slice(-2));
  const weekStart = offset(today, -((new Date(today).getUTCDay() + 6) % 7));
  const sum = (start: string, end: string) => total(days.filter(d => d.date >= start && d.date <= end));
  const monthSum = (m: string) => total(days.filter(d => d.date.startsWith(m) && +d.date.slice(-2) <= through));
  return [
    { label: '今日', count: sum(today, today), baseline: '昨日', previous: sum(offset(today, -1), offset(today, -1)) },
    { label: '本周', count: sum(weekStart, today), baseline: '上周同期', previous: sum(offset(weekStart, -7), offset(today, -7)) },
    { label: '本月', count: sum(month + '-01', today), baseline: '上月同期', previous: monthSum(lastMonth),
      comparable: monthSum(month), note: through < +today.slice(-2) ? '前' + through + '天' : '' },
  ];
}

export function summarizeYear(days: DailyPoint[], year: string) {
  const annual = days.filter(d => d.date.startsWith(year + '-') && d.totalTokens > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const weekday = Array<number>(7).fill(0);
  const agents = new Map<string, number>();
  const cache = new Map<string, { reads: number; input: number }>();
  const milestones: { date: string; amount: number }[] = [];
  let running = 0, longest = 0, streak = 0, input = 0, reads = 0, output = 0;
  let peak: DailyPoint | undefined;
  let next = 10000;
  for (const [idx, day] of annual.entries()) {
    running += day.totalTokens;
    input += day.inputTokens + day.cacheWriteTokens + day.cacheReadTokens;
    reads += day.cacheReadTokens;
    output += day.outputTokens;
    weekday[(new Date(day.date).getUTCDay() + 6) % 7] += day.totalTokens;
    for (const [agent, row] of Object.entries(day.byAgent ?? {})) {
      agents.set(agent, (agents.get(agent) || 0) + row.total);
      const usage = cache.get(agent) || { reads: 0, input: 0 };
      usage.reads += row.cacheRead || 0;
      usage.input += (row.cacheRead || 0) + (row.cacheWrite || 0) + (row.input || 0);
      cache.set(agent, usage);
    }
    if (!peak || day.totalTokens > peak.totalTokens) peak = day;
    streak = idx && annual[idx - 1].date === offset(day.date, -1) ? streak + 1 : 1;
    longest = Math.max(longest, streak);
    while (running >= next && Number.isFinite(next)) {
      milestones.push({ date: day.date, amount: next });
      next = [1e5, 1e6, 1e7, 1e8, 5e8, 1e9, 3e9, 5e9, 1e10].find(n => n > next) ?? next * 10;
    }
  }
  const top = [...agents].sort((a,b) => b[1] - a[1])[0];
  return { running, longest, peak, weekday, cache, active: annual.length, top, milestones, next, input, reads, output };
}

export function PublicInsights({ snapshot }: { snapshot: StatsSnapshot }) {
  const today = getLocalToday(snapshot.timezone);
  const years = [...new Set(snapshot.daily.map(d => d.date.slice(0, 4)))].sort().reverse();
  const [selected, select] = useState('');
  const year = years.includes(selected) ? selected : years[0] || today.slice(0, 4);
  const report = useMemo(() => summarizeYear(snapshot.daily, year), [year, snapshot]);
  const max = Math.max(1, ...report.weekday);
  const generated = new Date(snapshot.generatedAt);
  const stale = Number.isFinite(+generated) && getLocalToday(snapshot.timezone, generated) < today;
  const leader = report.top && (snapshot.agents.find(a => a.id === report.top[0])?.name || report.top[0]);
  return (
    <section className="glass-card insights">
      <div className="insights-strip">
        <div><b>全账本概览</b><small>{today} · {stale ? '今日尚未更新' : '截至最近同步'}</small></div>
        {comparePeriods(snapshot.daily, today).map(({ label, count, previous, baseline, comparable, note }) => {
          const change = (comparable ?? count) - previous;
          return <div key={label}>
            <span>{label} <strong className="num-display" title={formatExact(count)}>{formatTokens(count)}</strong></span>
            <small title="按日汇总，周期从周一或每月 1 日开始">
              {baseline}{note && '（' + note + '）'} {formatTokens(previous)}
              {!!previous && !stale && <em>{change > 0 ? '+' : ''}{percent(change, previous)}</em>}
            </small>
          </div>;
        })}
      </div>
      <details>
        <summary>年度报告 · 活跃习惯与里程碑</summary>
        <div className="insights-heading">
          <select aria-label="报告年份" value={year} onChange={e => select(e.target.value)}>
            {(years.length ? years : [year]).map(y => <option key={y} value={y}>{y} 年</option>)}
          </select>
          <b>{formatTokens(report.running)} Token</b>
          <span>活跃 {report.active} 天 · 最长连续 {report.longest} 天</span>
        </div>
        {!report.active ? <p>暂无活跃记录</p> : <div className="insights-report">
          <div>
            <b>每周用量分布</b>
            {report.weekday.map((n, i) => <div className="insights-line" key={i} title={formatExact(n)}>
              周{weekdays[i]} <span><i style={{ width: percent(n, max) }} /></span> {percent(n, report.running)}
            </div>)}
          </div>
          <div>
            <b>使用习惯</b>
            {leader && <p>用量最高的工具<br/><strong>{leader} · {percent(report.top[1], report.running)}</strong></p>}
            {report.peak && <p>单日峰值 · {report.peak.date}<br/><strong>{formatTokens(report.peak.totalTokens)} Token</strong></p>}
            <p>输入缓存命中率 <strong>{percent(report.reads, report.input)}</strong><br/>
              每输出 1 Token 消耗输入（含缓存） <strong>{report.output ? (report.input / report.output).toFixed(1) : '—'}</strong>
            </p>
          </div>
          <div>
            <b>年度里程碑 · 最近四项</b>
            {report.milestones.slice(-4).reverse().map(m => <p key={m.amount}>
              {m.date}　<strong>{formatTokens(m.amount)}</strong>
            </p>)}
            <p>下一站 · {formatTokens(report.next)} Token</p>
          </div>
          <div className="insights-cache">
            <b>各工具输入缓存命中率</b>
            {[...report.cache].map(([agent, usage]) => <span key={agent}>
              {snapshot.agents.find(a => a.id === agent)?.name || agent} <strong>{percent(usage.reads, usage.input)}</strong>
            </span>)}
          </div>
        </div>}
      </details>
    </section>
  );
}
