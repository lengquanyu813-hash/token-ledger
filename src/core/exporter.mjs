import fs from 'node:fs';
import path from 'node:path';

function roundUsd(val) {
  if (val === null || val === undefined || !Number.isFinite(val)) return 0;
  return Math.round(val * 10000) / 10000;
}

export function buildStatsSnapshot(ledger, config, { includeHidden = false } = {}) {
  const db = ledger.db;
  const timezone = config?.timezone || 'Asia/Shanghai';
  const metaRows = ledger.listAgentMeta();
  const metaMap = new Map(metaRows.map((m) => [m.agent, m]));
  const cfgAgents = config?.agents || {};

  const hiddenAgents = new Set();
  if (!includeHidden) {
    for (const m of metaRows) {
      if (m.include_in_export === 0) hiddenAgents.add(m.agent);
    }
    for (const [id, c] of Object.entries(cfgAgents)) {
      if (!metaMap.has(id) && c?.includeInExport === false) {
        hiddenAgents.add(id);
      }
    }
  }

  // Pull aggregated daily × agent × model × provider × source rows (strictly zero PII / notes / paths / session hashes)
  const rawRows = db
    .prepare(`
      SELECT
        local_date,
        agent,
        MAX(agent_display_name) AS agent_display_name,
        model,
        provider,
        source,
        SUM(input_tokens) AS input_tokens,
        SUM(cache_read_tokens) AS cache_read_tokens,
        SUM(cache_write_tokens) AS cache_write_tokens,
        SUM(output_tokens) AS output_tokens,
        SUM(reasoning_tokens) AS reasoning_tokens,
        SUM(total_tokens) AS total_tokens,
        SUM(COALESCE(estimated_cost_usd, 0)) AS cost_usd,
        SUM(CASE WHEN estimated_cost_usd IS NOT NULL THEN 1 ELSE 0 END) AS priced_events,
        SUM(CASE WHEN estimated_cost_usd IS NULL THEN total_tokens ELSE 0 END) AS unpriced_tokens,
        SUM(CASE WHEN estimated_cost_usd IS NULL THEN 1 ELSE 0 END) AS unpriced_events,
        COUNT(*) AS events
      FROM usage_events
      WHERE superseded_by_batch_id IS NULL
      GROUP BY local_date, agent, model, provider, source
      ORDER BY local_date ASC
    `)
    .all();

  const summary = {
    totalTokens: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    estimatedCostUsd: 0,
    pricedEvents: 0,
    unpricedTokens: 0,
    unpricedEvents: 0,
    totalEvents: 0,
    activeDays: 0,
    firstDate: null,
    lastDate: null,
  };

  const agentMap = new Map();
  const modelMap = new Map();
  const dailyMap = new Map();
  const dailyAgentModelMap = new Map();

  for (const r of rawRows) {
    if (hiddenAgents.has(r.agent)) continue;

    const meta = metaMap.get(r.agent);
    const cfgA = cfgAgents[r.agent];
    const displayName = meta?.display_name || cfgA?.displayName || r.agent_display_name || r.agent;
    const category = meta?.category || cfgA?.category || (r.source === 'api-proxy' || r.source === 'api-ingest' ? 'api-agent' : 'other');
    const color = meta?.color || cfgA?.color || null;

    summary.totalTokens += r.total_tokens;
    summary.inputTokens += r.input_tokens;
    summary.cacheReadTokens += r.cache_read_tokens;
    summary.cacheWriteTokens += r.cache_write_tokens;
    summary.outputTokens += r.output_tokens;
    summary.reasoningTokens += r.reasoning_tokens;
    summary.estimatedCostUsd += r.cost_usd;
    summary.pricedEvents += r.priced_events;
    summary.unpricedTokens += r.unpriced_tokens;
    summary.unpricedEvents += r.unpriced_events;
    summary.totalEvents += r.events;
    if (!summary.firstDate || r.local_date < summary.firstDate) summary.firstDate = r.local_date;
    if (!summary.lastDate || r.local_date > summary.lastDate) summary.lastDate = r.local_date;

    // Agent aggregate
    let a = agentMap.get(r.agent);
    if (!a) {
      a = {
        id: r.agent,
        name: displayName,
        category,
        color,
        sources: new Set(),
        totalTokens: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        estimatedCostUsd: 0,
        pricedEvents: 0,
        unpricedTokens: 0,
        unpricedEvents: 0,
        events: 0,
        firstDate: r.local_date,
        lastDate: r.local_date,
      };
      agentMap.set(r.agent, a);
    }
    a.sources.add(r.source);
    a.totalTokens += r.total_tokens;
    a.inputTokens += r.input_tokens;
    a.cacheReadTokens += r.cache_read_tokens;
    a.cacheWriteTokens += r.cache_write_tokens;
    a.outputTokens += r.output_tokens;
    a.reasoningTokens += r.reasoning_tokens;
    a.estimatedCostUsd += r.cost_usd;
    a.pricedEvents += r.priced_events;
    a.unpricedTokens += r.unpriced_tokens;
    a.unpricedEvents += r.unpriced_events;
    a.events += r.events;
    if (r.local_date < a.firstDate) a.firstDate = r.local_date;
    if (r.local_date > a.lastDate) a.lastDate = r.local_date;

    // Model aggregate
    const mKey = `${r.model}\u0000${r.provider}`;
    let m = modelMap.get(mKey);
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
        estimatedCostUsd: 0,
        pricedEvents: 0,
        unpricedTokens: 0,
        unpricedEvents: 0,
        events: 0,
      };
      modelMap.set(mKey, m);
    }
    m.totalTokens += r.total_tokens;
    m.inputTokens += r.input_tokens;
    m.cacheReadTokens += r.cache_read_tokens;
    m.cacheWriteTokens += r.cache_write_tokens;
    m.outputTokens += r.output_tokens;
    m.reasoningTokens += r.reasoning_tokens;
    m.estimatedCostUsd += r.cost_usd;
    m.pricedEvents += r.priced_events;
    m.unpricedTokens += r.unpriced_tokens;
    m.unpricedEvents += r.unpriced_events;
    m.events += r.events;

    // Daily aggregate
    let d = dailyMap.get(r.local_date);
    if (!d) {
      d = {
        date: r.local_date,
        totalTokens: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        estimatedCostUsd: 0,
        pricedEvents: 0,
        events: 0,
        byAgent: {},
      };
      dailyMap.set(r.local_date, d);
    }
    d.totalTokens += r.total_tokens;
    d.inputTokens += r.input_tokens;
    d.cacheReadTokens += r.cache_read_tokens;
    d.cacheWriteTokens += r.cache_write_tokens;
    d.outputTokens += r.output_tokens;
    d.reasoningTokens += r.reasoning_tokens;
    d.estimatedCostUsd += r.cost_usd;
    d.pricedEvents += r.priced_events;
    d.events += r.events;
    if (!d.byAgent[r.agent]) {
      d.byAgent[r.agent] = { total: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
    }
    d.byAgent[r.agent].total += r.total_tokens;
    d.byAgent[r.agent].input += r.input_tokens;
    d.byAgent[r.agent].cacheRead += r.cache_read_tokens;
    d.byAgent[r.agent].cacheWrite += r.cache_write_tokens;
    d.byAgent[r.agent].output += r.output_tokens;

    // Daily × Agent × Model × Provider aggregate (merges across sources cleanly for browser cross-filtering)
    const damKey = `${r.local_date}\u0000${r.agent}\u0000${r.model}\u0000${r.provider}`;
    let dam = dailyAgentModelMap.get(damKey);
    if (!dam) {
      dam = {
        date: r.local_date,
        agent: r.agent,
        model: r.model,
        provider: r.provider,
        total: 0,
        input: 0,
        cacheRead: 0,
        cacheWrite: 0,
        output: 0,
        reasoning: 0,
        costUsd: 0,
        hasCost: false,
        unpricedTokens: 0,
        unpricedEvents: 0,
        events: 0,
      };
      dailyAgentModelMap.set(damKey, dam);
    }
    dam.total += r.total_tokens;
    dam.input += r.input_tokens;
    dam.cacheRead += r.cache_read_tokens;
    dam.cacheWrite += r.cache_write_tokens;
    dam.output += r.output_tokens;
    dam.reasoning += r.reasoning_tokens;
    dam.costUsd += r.cost_usd;
    if (r.priced_events > 0) dam.hasCost = true;
    dam.unpricedTokens += r.unpriced_tokens;
    dam.unpricedEvents += r.unpriced_events;
    dam.events += r.events;
  }

  const finalSummary = {
    totalTokens: summary.totalTokens,
    inputTokens: summary.inputTokens,
    cacheReadTokens: summary.cacheReadTokens,
    cacheWriteTokens: summary.cacheWriteTokens,
    outputTokens: summary.outputTokens,
    reasoningTokens: summary.reasoningTokens,
    estimatedCostUsd: summary.pricedEvents > 0 ? roundUsd(summary.estimatedCostUsd) : null,
    unpricedTokens: summary.unpricedTokens,
    unpricedEvents: summary.unpricedEvents,
    totalEvents: summary.totalEvents,
    activeDays: dailyMap.size,
    firstDate: summary.firstDate,
    lastDate: summary.lastDate,
  };

  const agents = [...agentMap.values()]
    .map(({ pricedEvents, ...a }) => ({
      ...a,
      sources: [...a.sources].sort(),
      estimatedCostUsd: pricedEvents > 0 ? roundUsd(a.estimatedCostUsd) : null,
    }))
    .sort((x, y) => y.totalTokens - x.totalTokens);

  const models = [...modelMap.values()]
    .map((m) => ({
      model: m.model,
      provider: m.provider,
      totalTokens: m.totalTokens,
      inputTokens: m.inputTokens,
      cacheReadTokens: m.cacheReadTokens,
      cacheWriteTokens: m.cacheWriteTokens,
      outputTokens: m.outputTokens,
      reasoningTokens: m.reasoningTokens,
      estimatedCostUsd: m.pricedEvents > 0 ? roundUsd(m.estimatedCostUsd) : null,
      unpricedTokens: m.unpricedTokens,
      unpricedEvents: m.unpricedEvents,
      events: m.events,
    }))
    .sort((x, y) => y.totalTokens - x.totalTokens);

  const daily = [...dailyMap.values()]
    .map(({ pricedEvents, ...d }) => ({
      ...d,
      estimatedCostUsd: pricedEvents > 0 ? roundUsd(d.estimatedCostUsd) : null,
    }))
    .sort((x, y) => x.date.localeCompare(y.date));

  const dailyByAgentModel = [...dailyAgentModelMap.values()]
    .map((x) => ({
      date: x.date,
      agent: x.agent,
      model: x.model,
      provider: x.provider,
      total: x.total,
      input: x.input,
      cacheRead: x.cacheRead,
      cacheWrite: x.cacheWrite,
      output: x.output,
      reasoning: x.reasoning,
      costUsd: x.hasCost ? roundUsd(x.costUsd) : null,
      unpricedTokens: x.unpricedTokens,
      unpricedEvents: x.unpricedEvents,
      events: x.events,
    }))
    .sort((x, y) => x.date.localeCompare(y.date) || y.total - x.total);

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    timezone,
    summary: finalSummary,
    agents,
    models,
    daily,
    dailyByAgentModel,
  };
}

export function writeStatsSnapshot(ledger, config, outPath) {
  const targetPath = outPath || config.exportPath;
  const snapshot = buildStatsSnapshot(ledger, config, { includeHidden: false });
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
  fs.renameSync(tmpPath, targetPath);
  return { outPath: targetPath, snapshot };
}
