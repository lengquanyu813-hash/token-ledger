import type {
  AgentSummary,
  DashboardFilter,
  Granularity,
  ModelSummary,
  StatsSnapshot,
  TimeRange,
} from '../types.ts';

const PALETTE = [
  '#10B981',
  '#3B82F6',
  '#D97706',
  '#8B5CF6',
  '#EC4899',
  '#06B6D4',
  '#F43F5E',
  '#84CC16',
  '#6366F1',
  '#14B8A6',
];

export function getAgentColor(agentId: string, preferred?: string | null): string {
  if (preferred) return preferred;
  let hash = 0;
  for (let i = 0; i < agentId.length; i++) {
    hash = (hash * 31 + agentId.charCodeAt(i)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
}

export function formatTokens(n: number): string {
  const val = Number(n || 0);
  if (!Number.isFinite(val) || val <= 0) return '0';
  if (val >= 1_000_000_000_000) {
    return `${trimZeros((val / 1_000_000_000_000).toFixed(2))} 万亿`;
  }
  if (val >= 100_000_000) {
    return `${trimZeros((val / 100_000_000).toFixed(2))} 亿`;
  }
  if (val >= 10_000) {
    const decimals = val >= 1_000_000 ? 1 : 2;
    return `${trimZeros((val / 10_000).toFixed(decimals))} 万`;
  }
  return Math.round(val).toLocaleString('en-US');
}

function trimZeros(str: string): string {
  return str.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
}

export function formatExact(n: number): string {
  return Math.round(Number(n || 0)).toLocaleString('en-US');
}

export function formatUsd(n: number | null): string {
  return formatCurrency(n, 'USD');
}

export const DEFAULT_CNY_RATE = 7.2;

export function getLocalToday(timezone = 'Asia/Shanghai', now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fall back to UTC date if invalid timezone
  }
  return now.toISOString().slice(0, 10);
}

export function formatCurrency(
  usd: number | null,
  currency: 'CNY' | 'USD' = 'CNY',
  cnyRate = DEFAULT_CNY_RATE
): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return '—';
  const symbol = currency === 'CNY' ? '¥' : '$';
  const val = currency === 'CNY' ? usd * cnyRate : usd;
  if (val === 0) return `${symbol}0.00`;
  if (val < 0.01) return `${symbol}${val.toFixed(4)}`;
  return `${symbol}${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function addDays(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getRangeCutoff(anchorDate: string, range: TimeRange): string | null {
  if (range === 'all') return null;
  const daysMap: Record<Exclude<TimeRange, 'all'>, number> = {
    '7d': 6,
    '30d': 29,
    '90d': 89,
    '1y': 364,
  };
  return addDays(anchorDate, -daysMap[range]);
}

function toBucketKey(dateStr: string, granularity: Granularity): string {
  if (granularity === 'day') return dateStr;
  if (granularity === 'month') return dateStr.slice(0, 7);
  if (granularity === 'year') return dateStr.slice(0, 4);
  // ISO week start (Monday)
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = (dt.getUTCDay() + 6) % 7; // Mon=0..Sun=6
  dt.setUTCDate(dt.getUTCDate() - dow);
  return dt.toISOString().slice(0, 10);
}

export interface SeriesBucket {
  bucket: string;
  total: number;
  cumulative: number;
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  reasoning: number;
  costUsd: number;
  events: number;
  byAgent: Record<string, number>;
}

export interface HeatmapCell {
  date: string;
  total: number;
  topAgents: Array<{ id: string; name: string; total: number }>;
}

export interface AgentWithModels extends AgentSummary {
  sharePct: number;
  models: Array<{
    model: string;
    provider: string;
    totalTokens: number;
    inputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
    events: number;
    estimatedCostUsd: number | null;
    unpricedTokens: number;
    unpricedEvents: number;
  }>;
  unpricedTokens: number;
  unpricedEvents: number;
}

export interface DerivedDashboardData {
  summary: {
    totalTokens: number;
    inputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    cacheHitRate: number;
    estimatedCostUsd: number | null;
    unpricedTokens: number;
    unpricedEvents: number;
    totalEvents: number;
    activeDays: number;
    activeAgents: number;
    latestDayTokens: number;
    latestDayDate: string | null;
    todayTokens: number;
    todayDate: string;
    isLatestDayToday: boolean;
    dailyAvgTokens: number;
    firstDate: string | null;
    lastDate: string | null;
  };
  agents: AgentWithModels[];
  models: ModelSummary[];
  series: SeriesBucket[];
  heatmap: HeatmapCell[];
  allAgentOptions: Array<{ id: string; name: string }>;
  allModelOptions: string[];
}

export function filterAndAggregate(
  snapshot: StatsSnapshot,
  filter: DashboardFilter,
  nowDate?: Date
): DerivedDashboardData {
  const rows = Array.isArray(snapshot.dailyByAgentModel) ? snapshot.dailyByAgentModel : [];
  const baseAgentMeta = new Map<string, AgentSummary>();
  for (const a of snapshot.agents || []) {
    baseAgentMeta.set(a.id, a);
  }

  const todayLocal = getLocalToday(snapshot.timezone || 'Asia/Shanghai', nowDate || new Date());

  // Anchor range cutoff to latest date in snapshot (or local today) so historical snapshots still show meaningful windows
  let latestDate = snapshot.summary?.lastDate || null;
  if (!latestDate && rows.length > 0) {
    latestDate = rows[rows.length - 1].date;
  }
  const anchor = latestDate || todayLocal;
  const cutoff = getRangeCutoff(anchor, filter.range);

  const allAgentOptions = (snapshot.agents || []).map((a) => ({ id: a.id, name: a.name }));
  const modelSet = new Set<string>();
  for (const r of rows) modelSet.add(r.model);
  const allModelOptions = [...modelSet].sort();

  const summary = {
    totalTokens: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cacheHitRate: 0,
    estimatedCostUsd: null as number | null,
    unpricedTokens: 0,
    unpricedEvents: 0,
    totalEvents: 0,
    activeDays: 0,
    activeAgents: 0,
    latestDayTokens: 0,
    latestDayDate: null as string | null,
    todayTokens: 0,
    todayDate: todayLocal,
    isLatestDayToday: false,
    dailyAvgTokens: 0,
    firstDate: null as string | null,
    lastDate: null as string | null,
  };
  let summaryCostSum = 0;
  let summaryHasCost = false;
  const dayTotalMap = new Map<string, number>();

  const agentAcc = new Map<
    string,
    AgentSummary & {
      costSum: number;
      hasCost: boolean;
      unpricedTokens: number;
      unpricedEvents: number;
      modelMap: Map<string, { model: string; provider: string; totalTokens: number; inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; outputTokens: number; events: number; costSum: number; hasCost: boolean; unpricedTokens: number; unpricedEvents: number }>;
    }
  >();
  const modelAcc = new Map<
    string,
    ModelSummary & { costSum: number; hasCost: boolean; unpricedTokens: number; unpricedEvents: number }
  >();
  const seriesAcc = new Map<string, SeriesBucket>();
  const activeDaySet = new Set<string>();
  const heatmapAcc = new Map<string, { total: number; byAgent: Map<string, number> }>();

  for (const r of rows) {
    if (filter.agent !== 'all' && r.agent !== filter.agent) continue;
    if (filter.model !== 'all' && r.model !== filter.model) continue;

    // Heatmap always keeps up to 365 days for the selected agent/model so calendar stays rich
    const hmCutoff = addDays(anchor, -364);
    if (r.date >= hmCutoff && r.date <= anchor) {
      let hm = heatmapAcc.get(r.date);
      if (!hm) {
        hm = { total: 0, byAgent: new Map() };
        heatmapAcc.set(r.date, hm);
      }
      hm.total += r.total;
      hm.byAgent.set(r.agent, (hm.byAgent.get(r.agent) || 0) + r.total);
    }

    if (cutoff && r.date < cutoff) continue;

    const rowUnpricedTokens =
      r.unpricedTokens !== undefined
        ? r.unpricedTokens
        : (r.costUsd === null || r.costUsd === undefined ? r.total : 0);
    const rowUnpricedEvents =
      r.unpricedEvents !== undefined
        ? r.unpricedEvents
        : (r.costUsd === null || r.costUsd === undefined ? r.events : 0);

    activeDaySet.add(r.date);
    dayTotalMap.set(r.date, (dayTotalMap.get(r.date) || 0) + r.total);
    summary.totalTokens += r.total;
    summary.inputTokens += r.input;
    summary.cacheReadTokens += r.cacheRead;
    summary.cacheWriteTokens += r.cacheWrite;
    summary.outputTokens += r.output;
    summary.reasoningTokens += r.reasoning;
    if (r.costUsd !== null && r.costUsd !== undefined) {
      summaryCostSum += r.costUsd;
      summaryHasCost = true;
    }
    summary.unpricedTokens += rowUnpricedTokens;
    summary.unpricedEvents += rowUnpricedEvents;
    summary.totalEvents += r.events;
    if (!summary.firstDate || r.date < summary.firstDate) summary.firstDate = r.date;
    if (!summary.lastDate || r.date > summary.lastDate) summary.lastDate = r.date;

    // Agent
    let a = agentAcc.get(r.agent);
    if (!a) {
      const meta = baseAgentMeta.get(r.agent);
      a = {
        id: r.agent,
        name: meta?.name || r.agent,
        category: meta?.category || 'other',
        color: getAgentColor(r.agent, meta?.color),
        sources: meta?.sources || ['local-log'],
        totalTokens: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        estimatedCostUsd: null,
        costSum: 0,
        hasCost: false,
        unpricedTokens: 0,
        unpricedEvents: 0,
        events: 0,
        firstDate: r.date,
        lastDate: r.date,
        modelMap: new Map(),
      };
      agentAcc.set(r.agent, a);
    }
    a.totalTokens += r.total;
    a.inputTokens += r.input;
    a.cacheReadTokens += r.cacheRead;
    a.cacheWriteTokens += r.cacheWrite;
    a.outputTokens += r.output;
    a.reasoningTokens += r.reasoning;
    if (r.costUsd !== null && r.costUsd !== undefined) {
      a.costSum += r.costUsd;
      a.hasCost = true;
    }
    a.unpricedTokens += rowUnpricedTokens;
    a.unpricedEvents += rowUnpricedEvents;
    a.events += r.events;
    if (!a.firstDate || r.date < a.firstDate) a.firstDate = r.date;
    if (!a.lastDate || r.date > a.lastDate) a.lastDate = r.date;

    const amKey = `${r.model}\u0000${r.provider}`;
    let am = a.modelMap.get(amKey);
    if (!am) {
      am = {
        model: r.model,
        provider: r.provider,
        totalTokens: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        events: 0,
        costSum: 0,
        hasCost: false,
        unpricedTokens: 0,
        unpricedEvents: 0,
      };
      a.modelMap.set(amKey, am);
    }
    am.totalTokens += r.total;
    am.inputTokens += r.input;
    am.cacheReadTokens += r.cacheRead;
    am.cacheWriteTokens += r.cacheWrite;
    am.outputTokens += r.output;
    am.events += r.events;
    if (r.costUsd !== null && r.costUsd !== undefined) {
      am.costSum += r.costUsd;
      am.hasCost = true;
    }
    am.unpricedTokens += rowUnpricedTokens;
    am.unpricedEvents += rowUnpricedEvents;

    // Model
    const mKey = `${r.model}\u0000${r.provider}`;
    let m = modelAcc.get(mKey);
    if (!m) {
      m = {
        model: r.model,
        provider: r.provider,
        totalTokens: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        estimatedCostUsd: null,
        unpricedTokens: 0,
        unpricedEvents: 0,
        events: 0,
        costSum: 0,
        hasCost: false,
      };
      modelAcc.set(mKey, m);
    }
    m.totalTokens += r.total;
    m.inputTokens += r.input;
    m.cacheReadTokens += r.cacheRead;
    m.cacheWriteTokens += r.cacheWrite;
    m.outputTokens += r.output;
    m.reasoningTokens += r.reasoning;
    m.events += r.events;
    if (r.costUsd !== null && r.costUsd !== undefined) {
      m.costSum += r.costUsd;
      m.hasCost = true;
    }
    m.unpricedTokens += rowUnpricedTokens;
    m.unpricedEvents += rowUnpricedEvents;

    // Time series bucket
    const bKey = toBucketKey(r.date, filter.granularity);
    let b = seriesAcc.get(bKey);
    if (!b) {
      b = {
        bucket: bKey,
        total: 0,
        cumulative: 0,
        input: 0,
        cacheRead: 0,
        cacheWrite: 0,
        output: 0,
        reasoning: 0,
        costUsd: 0,
        events: 0,
        byAgent: {},
      };
      seriesAcc.set(bKey, b);
    }
    b.total += r.total;
    b.input += r.input;
    b.cacheRead += r.cacheRead;
    b.cacheWrite += r.cacheWrite;
    b.output += r.output;
    b.reasoning += r.reasoning;
    b.costUsd += r.costUsd ?? 0;
    b.events += r.events;
    b.byAgent[r.agent] = (b.byAgent[r.agent] || 0) + r.total;
  }

  const totalInputAll = summary.inputTokens + summary.cacheReadTokens + summary.cacheWriteTokens;
  summary.cacheHitRate = totalInputAll > 0 ? (summary.cacheReadTokens / totalInputAll) * 100 : 0;
  summary.activeDays = activeDaySet.size;
  summary.activeAgents = agentAcc.size;
  summary.latestDayDate = summary.lastDate;
  summary.latestDayTokens = summary.lastDate ? (dayTotalMap.get(summary.lastDate) || 0) : 0;
  summary.todayTokens = dayTotalMap.get(todayLocal) || 0;
  summary.isLatestDayToday = Boolean(summary.lastDate && summary.lastDate === todayLocal);
  summary.dailyAvgTokens = summary.activeDays > 0 ? Math.round(summary.totalTokens / summary.activeDays) : 0;
  summary.estimatedCostUsd = summaryHasCost ? Math.round(summaryCostSum * 10000) / 10000 : null;

  const agents: AgentWithModels[] = [...agentAcc.values()]
    .map((a) => ({
      id: a.id,
      name: a.name,
      category: a.category,
      color: a.color,
      sources: a.sources,
      totalTokens: a.totalTokens,
      inputTokens: a.inputTokens,
      cacheReadTokens: a.cacheReadTokens,
      cacheWriteTokens: a.cacheWriteTokens,
      outputTokens: a.outputTokens,
      reasoningTokens: a.reasoningTokens,
      estimatedCostUsd: a.hasCost ? Math.round(a.costSum * 10000) / 10000 : null,
      unpricedTokens: a.unpricedTokens,
      unpricedEvents: a.unpricedEvents,
      events: a.events,
      firstDate: a.firstDate,
      lastDate: a.lastDate,
      sharePct: summary.totalTokens > 0 ? (a.totalTokens / summary.totalTokens) * 100 : 0,
      models: [...a.modelMap.values()]
        .map((m) => ({
          model: m.model,
          provider: m.provider,
          totalTokens: m.totalTokens,
          inputTokens: m.inputTokens,
          cacheReadTokens: m.cacheReadTokens,
          cacheWriteTokens: m.cacheWriteTokens,
          outputTokens: m.outputTokens,
          events: m.events,
          estimatedCostUsd: m.hasCost ? Math.round(m.costSum * 10000) / 10000 : null,
          unpricedTokens: m.unpricedTokens,
          unpricedEvents: m.unpricedEvents,
        }))
        .sort((x, y) => y.totalTokens - x.totalTokens),
    }))
    .sort((x, y) => y.totalTokens - x.totalTokens);

  const models: ModelSummary[] = [...modelAcc.values()]
    .map((m) => ({
      model: m.model,
      provider: m.provider,
      totalTokens: m.totalTokens,
      inputTokens: m.inputTokens,
      cacheReadTokens: m.cacheReadTokens,
      cacheWriteTokens: m.cacheWriteTokens,
      outputTokens: m.outputTokens,
      reasoningTokens: m.reasoningTokens,
      estimatedCostUsd: m.hasCost ? Math.round(m.costSum * 10000) / 10000 : null,
      unpricedTokens: m.unpricedTokens,
      unpricedEvents: m.unpricedEvents,
      events: m.events,
    }))
    .sort((x, y) => y.totalTokens - x.totalTokens);

  const series = [...seriesAcc.values()].sort((x, y) => x.bucket.localeCompare(y.bucket));
  let runningTotal = 0;
  for (const b of series) {
    runningTotal += b.total;
    b.cumulative = runningTotal;
  }

  // Build full 365-day heatmap grid ending on anchor date
  const heatmap: HeatmapCell[] = [];
  for (let i = 364; i >= 0; i--) {
    const d = addDays(anchor, -i);
    const entry = heatmapAcc.get(d);
    if (!entry) {
      heatmap.push({ date: d, total: 0, topAgents: [] });
    } else {
      const topAgents = [...entry.byAgent.entries()]
        .map(([id, total]) => ({
          id,
          name: baseAgentMeta.get(id)?.name || id,
          total,
        }))
        .sort((x, y) => y.total - x.total)
        .slice(0, 3);
      heatmap.push({ date: d, total: entry.total, topAgents });
    }
  }

  return {
    summary,
    agents,
    models,
    series,
    heatmap,
    allAgentOptions,
    allModelOptions,
  };
}
