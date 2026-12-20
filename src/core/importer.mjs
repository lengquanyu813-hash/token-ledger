import crypto from 'node:crypto';
import { estimateCostUsd } from './config.mjs';
import { normalizeTokens, toLocalDate } from './normalize.mjs';

function parseCsvLines(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell !== '')) rows.push(row);
  }
  return rows;
}

function inferProviderFromModel(model) {
  const m = String(model || '').toLowerCase().trim();
  if (!m || m === 'unknown') return 'unknown';
  if (m.includes('claude')) return 'anthropic';
  if (m.includes('deepseek')) return 'deepseek';
  if (m.includes('gemini')) return 'google';
  if (m.includes('gpt') || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4')) return 'openai';
  if (m.includes('qwen')) return 'alibaba';
  return 'unknown';
}

function parseCcusageJson(obj, defaultAgent = 'claude-code') {
  const records = [];
  const dailyList = Array.isArray(obj.daily) ? obj.daily : [];
  for (const day of dailyList) {
    const date = day.date;
    if (!date) continue;
    if (Array.isArray(day.modelBreakdowns) && day.modelBreakdowns.length > 0) {
      for (const mb of day.modelBreakdowns) {
        const model = mb.modelName || mb.model || 'unknown';
        const agent = mb.agent || day.agent || defaultAgent;
        records.push({
          event_key: `import:ccusage:${agent}:${date}:${model}`,
          occurred_at: `${date}T12:00:00Z`,
          local_date: date,
          _dateOnly: true,
          agent,
          provider: mb.provider || inferProviderFromModel(model),
          model,
          input_tokens: mb.inputTokens ?? mb.input_tokens ?? 0,
          cache_read_tokens: mb.cacheReadTokens ?? mb.cache_read_tokens ?? 0,
          cache_write_tokens: mb.cacheCreationTokens ?? mb.cache_write_tokens ?? 0,
          output_tokens: mb.outputTokens ?? mb.output_tokens ?? 0,
          reasoning_tokens: mb.reasoningTokens ?? 0,
          estimated_cost_usd: mb.cost ?? null,
        });
      }
    } else {
      const agent = day.agent || defaultAgent;
      const model = (Array.isArray(day.modelsUsed) && day.modelsUsed[0]) || day.model || 'unknown';
      records.push({
        event_key: `import:ccusage:${agent}:${date}:${model}`,
        occurred_at: `${date}T12:00:00Z`,
        local_date: date,
        _dateOnly: true,
        agent,
        provider: inferProviderFromModel(model),
        model,
        input_tokens: day.inputTokens ?? 0,
        cache_read_tokens: day.cacheReadTokens ?? 0,
        cache_write_tokens: day.cacheCreationTokens ?? 0,
        output_tokens: day.outputTokens ?? 0,
        reasoning_tokens: 0,
        estimated_cost_usd: day.totalCost ?? null,
      });
    }
  }
  return records;
}

export function parseImportPayload(rawText, format = 'auto') {
  const trimmed = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) return { format: format === 'auto' ? 'json' : format, records: [] };

  let detected = format;
  if (detected === 'auto') {
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      const obj = JSON.parse(trimmed);
      if (obj && !Array.isArray(obj) && Array.isArray(obj.daily)) {
        return { format: 'ccusage', records: parseCcusageJson(obj) };
      }
      detected = 'json';
    } else {
      detected = 'csv';
    }
  }

  if (detected === 'ccusage') {
    const obj = JSON.parse(trimmed);
    return { format: 'ccusage', records: parseCcusageJson(obj) };
  }

  if (detected === 'json') {
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.events) ? parsed.events : [parsed]);
    const records = list.map((item, idx) => ({
      event_key: item.event_key || null,
      occurred_at: item.occurred_at || (item.date ? `${item.date}T12:00:00Z` : new Date().toISOString()),
      local_date: item.local_date || item.date || null,
      _dateOnly: !item.occurred_at && Boolean(item.date || item.local_date),
      mode: item.mode || null,
      agent: item.agent || 'imported',
      agent_display_name: item.agent_display_name || item.agent || 'Imported',
      provider: item.provider || 'custom',
      model: item.model || 'unknown',
      input_tokens: item.input_tokens ?? item.inputTokens ?? item.input ?? 0,
      cache_read_tokens: item.cache_read_tokens ?? item.cacheReadTokens ?? item.cacheRead ?? 0,
      cache_write_tokens: item.cache_write_tokens ?? item.cacheWriteTokens ?? item.cacheWrite ?? 0,
      output_tokens: item.output_tokens ?? item.outputTokens ?? item.output ?? 0,
      reasoning_tokens: item.reasoning_tokens ?? item.reasoningTokens ?? item.reasoning ?? 0,
      estimated_cost_usd: item.estimated_cost_usd ?? item.cost_usd ?? item.cost ?? null,
      _rowIdx: idx,
    }));
    return { format: 'json', records };
  }

  if (detected === 'csv') {
    const rows = parseCsvLines(trimmed);
    if (rows.length < 2) return { format: 'csv', records: [] };
    const headers = rows[0].map((h) => h.toLowerCase().trim());
    const idxOf = (...names) => headers.findIndex((h) => names.includes(h));

    const dateIdx = idxOf('date', 'local_date', 'occurred_at', 'timestamp');
    const agentIdx = idxOf('agent', 'tool', 'source_agent');
    const modelIdx = idxOf('model', 'model_name');
    const providerIdx = idxOf('provider');
    const inputIdx = idxOf('input_tokens', 'input', 'prompt_tokens');
    const cacheReadIdx = idxOf('cache_read_tokens', 'cache_read', 'cached_tokens');
    const cacheWriteIdx = idxOf('cache_write_tokens', 'cache_write', 'cache_creation_tokens');
    const outputIdx = idxOf('output_tokens', 'output', 'completion_tokens');
    const reasoningIdx = idxOf('reasoning_tokens', 'reasoning');
    const costIdx = idxOf('estimated_cost_usd', 'cost_usd', 'cost');

    const records = [];
    for (let i = 1; i < rows.length; i++) {
      const cols = rows[i];
      const rawDate = dateIdx >= 0 ? cols[dateIdx] : '';
      if (!rawDate) continue;
      const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(rawDate);
      records.push({
        event_key: null,
        occurred_at: isDateOnly ? `${rawDate}T12:00:00Z` : rawDate,
        local_date: isDateOnly ? rawDate : null,
        _dateOnly: isDateOnly,
        agent: (agentIdx >= 0 && cols[agentIdx]) ? cols[agentIdx] : 'imported',
        provider: (providerIdx >= 0 && cols[providerIdx]) ? cols[providerIdx] : 'custom',
        model: (modelIdx >= 0 && cols[modelIdx]) ? cols[modelIdx] : 'unknown',
        input_tokens: inputIdx >= 0 ? Number(cols[inputIdx]) || 0 : 0,
        cache_read_tokens: cacheReadIdx >= 0 ? Number(cols[cacheReadIdx]) || 0 : 0,
        cache_write_tokens: cacheWriteIdx >= 0 ? Number(cols[cacheWriteIdx]) || 0 : 0,
        output_tokens: outputIdx >= 0 ? Number(cols[outputIdx]) || 0 : 0,
        reasoning_tokens: reasoningIdx >= 0 ? Number(cols[reasoningIdx]) || 0 : 0,
        estimated_cost_usd: (costIdx >= 0 && cols[costIdx] !== '') ? Number(cols[costIdx]) : null,
        _rowIdx: i,
      });
    }
    return { format: 'csv', records };
  }

  throw new Error(`Unsupported import format: ${detected}`);
}

export function importRecords(ledger, records, options = {}) {
  const {
    format = 'json',
    strategy = 'skip-overlap',
    fileName = null,
    pricing = null,
    timezone = 'Asia/Shanghai',
    mode = 'disjoint',
  } = options;

  if (!['skip-overlap', 'replace-range'].includes(strategy)) {
    throw new Error(`Invalid import strategy: ${strategy}`);
  }

  const db = ledger.db;
  const batchId = `batch_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();

  const hasPriorOverlapStmt = db.prepare(`
    SELECT COUNT(*) as c FROM usage_events
    WHERE agent = ? AND local_date = ?
      AND (source IN ('local-log', 'api-proxy', 'api-ingest') OR (source = 'import' AND import_batch_id != ?))
      AND superseded_by_batch_id IS NULL
  `);

  const supersedeStmt = db.prepare(`
    UPDATE usage_events
    SET superseded_by_batch_id = ?
    WHERE agent = ? AND local_date = ?
      AND (source IN ('local-log', 'api-proxy', 'api-ingest') OR (source = 'import' AND import_batch_id != ?))
      AND superseded_by_batch_id IS NULL
  `);

  const insertEventStmt = db.prepare(`
    INSERT ${strategy === 'skip-overlap' ? 'OR IGNORE' : ''} INTO usage_events (
      event_key, occurred_at, local_date, agent, agent_display_name, source,
      provider, model, session_hash,
      input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, reasoning_tokens, total_tokens,
      estimated_cost_usd, import_batch_id, superseded_by_batch_id, note, ingested_at
    ) VALUES (
      @event_key, @occurred_at, @local_date, @agent, @agent_display_name, 'import',
      @provider, @model, NULL,
      @input_tokens, @cache_read_tokens, @cache_write_tokens, @output_tokens, @reasoning_tokens, @total_tokens,
      @estimated_cost_usd, @import_batch_id, NULL, NULL, @ingested_at
    )
  `);

  let insertedCount = 0;
  let skippedCount = 0;
  let supersededCount = 0;
  let tokensAdded = 0;
  const supersededPairs = new Set();

  db.exec('BEGIN IMMEDIATE');
  try {
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const occurredAt = rec.occurred_at || now;
      const localDate = rec.local_date || toLocalDate(occurredAt, timezone);
      const agent = String(rec.agent || 'imported').trim();
      const model = String(rec.model || 'unknown').trim();

      const norm = normalizeTokens({
        input: rec.input_tokens,
        cacheRead: rec.cache_read_tokens,
        cacheWrite: rec.cache_write_tokens,
        output: rec.output_tokens,
        reasoning: rec.reasoning_tokens,
        mode: rec.mode || mode || 'disjoint',
      });
      if (strategy === 'replace-range' && (norm.total_tokens <= 0 || !agent ||
          !/^\d{4}-\d{2}-\d{2}$/.test(localDate) ||
          !Number.isFinite(Date.parse(localDate)) || new Date(localDate).toISOString().slice(0, 10) !== localDate)) {
        throw new Error('覆盖数据含无效行，已取消本批次。行号 ' + (i + 1));
      }
      if (norm.total_tokens <= 0) {
        skippedCount++;
        continue;
      }

      if (strategy === 'skip-overlap') {
        const overlap = hasPriorOverlapStmt.get(agent, localDate, batchId).c;
        if (overlap > 0) {
          skippedCount++;
          continue;
        }
      } else if (strategy === 'replace-range') {
        const pairKey = `${agent}\u0000${localDate}`;
        if (!supersededPairs.has(pairKey)) {
          supersededPairs.add(pairKey);
          const supRes = supersedeStmt.run(batchId, agent, localDate, batchId);
          supersededCount += Number(supRes.changes || 0);
        }
      }

      const eventKey = strategy === 'replace-range' && rec.event_key
        ? `import:${batchId}:key:${rec.event_key}`
        : rec.event_key || `import:${batchId}:${i}:${agent}:${localDate}:${model}`;
      const provider = rec.provider || 'custom';
      const costUsd = rec.estimated_cost_usd !== null && rec.estimated_cost_usd !== undefined
        ? Number(rec.estimated_cost_usd)
        : (pricing
            ? estimateCostUsd(model, norm, pricing, rec._dateOnly ? null : occurredAt, {
                provider,
                skipLongContext: true,
              })
            : null);

      const res = insertEventStmt.run({
        event_key: eventKey,
        occurred_at: occurredAt,
        local_date: localDate,
        agent,
        agent_display_name: rec.agent_display_name || agent,
        provider,
        model,
        ...norm,
        estimated_cost_usd: Number.isFinite(costUsd) ? costUsd : null,
        import_batch_id: batchId,
        ingested_at: now,
      });

      if (Number(res.changes || 0) > 0) {
        insertedCount++;
        tokensAdded += norm.total_tokens;
      } else {
        skippedCount++;
      }
    }

    db.prepare(`
      INSERT INTO import_batches (id, created_at, format, strategy, file_name, inserted_count, skipped_count, superseded_count, rolled_back_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
    `).run(batchId, now, format, strategy, fileName, insertedCount, skippedCount, supersededCount);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    batchId,
    format,
    strategy,
    insertedCount,
    skippedCount,
    supersededCount,
    tokensAdded,
  };
}

export function rollbackImportBatch(ledger, batchId) {
  const db = ledger.db;
  const batch = db.prepare('SELECT * FROM import_batches WHERE id = ?').get(batchId);
  if (!batch) {
    throw new Error(`Import batch not found: ${batchId}`);
  }
  if (batch.rolled_back_at) {
    return { batchId, deletedCount: 0, restoredCount: 0, alreadyRolledBack: true };
  }

  let deletedCount = 0;
  let restoredCount = 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT 1 FROM usage_events WHERE import_batch_id = ? AND superseded_by_batch_id IS NOT NULL').get(batchId)) {
      throw new Error('请先回滚覆盖该批次的后续导入');
    }
    const delRes = db.prepare('DELETE FROM usage_events WHERE import_batch_id = ?').run(batchId);
    deletedCount = Number(delRes.changes || 0);

    const restRes = db
      .prepare('UPDATE usage_events SET superseded_by_batch_id = NULL WHERE superseded_by_batch_id = ?')
      .run(batchId);
    restoredCount = Number(restRes.changes || 0);

    db.prepare('UPDATE import_batches SET rolled_back_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      batchId
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { batchId, deletedCount, restoredCount, alreadyRolledBack: false };
}

export function listImportBatches(ledger, limit = 50) {
  return ledger.db
    .prepare('SELECT * FROM import_batches ORDER BY created_at DESC LIMIT ?')
    .all(limit);
}
