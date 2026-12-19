import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { estimateCostUsd } from './config.mjs';
import { normalizeTokens, toLocalDate } from './normalize.mjs';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_key TEXT NOT NULL UNIQUE,
  occurred_at TEXT NOT NULL,
  local_date TEXT NOT NULL,
  agent TEXT NOT NULL,
  agent_display_name TEXT NOT NULL,
  source TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'unknown',
  model TEXT NOT NULL DEFAULT 'unknown',
  session_hash TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL,
  import_batch_id TEXT,
  superseded_by_batch_id TEXT,
  note TEXT,
  ingested_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_usage_events_local_date ON usage_events(local_date);
CREATE INDEX IF NOT EXISTS idx_usage_events_agent_date ON usage_events(agent, local_date);
CREATE INDEX IF NOT EXISTS idx_usage_events_model_date ON usage_events(model, local_date);
CREATE INDEX IF NOT EXISTS idx_usage_events_occurred_at ON usage_events(occurred_at);
CREATE INDEX IF NOT EXISTS idx_usage_events_import_batch ON usage_events(import_batch_id);
CREATE INDEX IF NOT EXISTS idx_usage_events_superseded ON usage_events(superseded_by_batch_id);

CREATE TABLE IF NOT EXISTS file_checkpoints (
  collector TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  last_synced_at TEXT NOT NULL,
  PRIMARY KEY (collector, file_path)
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  status TEXT NOT NULL,
  collector TEXT NOT NULL,
  files_scanned INTEGER NOT NULL DEFAULT 0,
  events_upserted INTEGER NOT NULL DEFAULT 0,
  tokens_added INTEGER NOT NULL DEFAULT 0,
  diagnostics TEXT,
  error_message TEXT
);

CREATE TABLE IF NOT EXISTS import_batches (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  format TEXT NOT NULL,
  strategy TEXT NOT NULL,
  file_name TEXT,
  inserted_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  superseded_count INTEGER NOT NULL DEFAULT 0,
  rolled_back_at TEXT
);

CREATE TABLE IF NOT EXISTS agent_metadata (
  agent TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  color TEXT,
  include_in_export INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
`;

export function withReadOnlySqliteCopy(sourceDbPath, fn) {
  if (!fs.existsSync(sourceDbPath)) {
    throw new Error(`SQLite source not found: ${sourceDbPath}`);
  }
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-ledger-ro-'));
  const baseName = path.basename(sourceDbPath);
  const copyPath = path.join(tempDir, baseName);
  let roDb = null;
  try {
    fs.copyFileSync(sourceDbPath, copyPath);
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = sourceDbPath + suffix;
      if (fs.existsSync(sidecar)) {
        fs.copyFileSync(sidecar, copyPath + suffix);
      }
    }
    // Open read-only; if WAL exists without shm writeability, readOnly: false on our isolated temp copy allows SQLite to recover WAL safely without touching original!
    try {
      roDb = new DatabaseSync(copyPath, { open: true, readOnly: true });
      // Probe read
      roDb.prepare("SELECT name FROM sqlite_master LIMIT 1").get();
    } catch {
      if (roDb) {
        try { roDb.close(); } catch {}
      }
      roDb = new DatabaseSync(copyPath, { open: true });
    }
    return fn(roDb, tempDir);
  } finally {
    if (roDb) {
      try { roDb.close(); } catch {}
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

export function openLedgerDb(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA_SQL);

  const selectExistingStmt = db.prepare(`
    SELECT
      id, occurred_at, local_date, agent, agent_display_name, source,
      provider, model, session_hash,
      input_tokens, cache_read_tokens, cache_write_tokens,
      output_tokens, reasoning_tokens, total_tokens, estimated_cost_usd
    FROM usage_events
    WHERE event_key = ?
  `);

  const insertStmt = db.prepare(`
    INSERT INTO usage_events (
      event_key, occurred_at, local_date, agent, agent_display_name, source,
      provider, model, session_hash,
      input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, reasoning_tokens, total_tokens,
      estimated_cost_usd, import_batch_id, superseded_by_batch_id, note, ingested_at
    ) VALUES (
      @event_key, @occurred_at, @local_date, @agent, @agent_display_name, @source,
      @provider, @model, @session_hash,
      @input_tokens, @cache_read_tokens, @cache_write_tokens, @output_tokens, @reasoning_tokens, @total_tokens,
      @estimated_cost_usd, @import_batch_id, @superseded_by_batch_id, @note, @ingested_at
    )
  `);

  const updateStmt = db.prepare(`
    UPDATE usage_events SET
      occurred_at = @occurred_at,
      local_date = @local_date,
      agent = @agent,
      agent_display_name = @agent_display_name,
      provider = @provider,
      model = @model,
      session_hash = @session_hash,
      input_tokens = @input_tokens,
      cache_read_tokens = @cache_read_tokens,
      cache_write_tokens = @cache_write_tokens,
      output_tokens = @output_tokens,
      reasoning_tokens = @reasoning_tokens,
      total_tokens = @total_tokens,
      estimated_cost_usd = @estimated_cost_usd,
      ingested_at = @ingested_at
    WHERE event_key = @event_key
      AND source = @source
      AND source NOT IN ('manual', 'import')
  `);

  const getCheckpointStmt = db.prepare(
    'SELECT file_size, mtime_ms, last_synced_at FROM file_checkpoints WHERE collector = ? AND file_path = ?'
  );
  const setCheckpointStmt = db.prepare(`
    INSERT INTO file_checkpoints (collector, file_path, file_size, mtime_ms, last_synced_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(collector, file_path) DO UPDATE SET
      file_size = excluded.file_size,
      mtime_ms = excluded.mtime_ms,
      last_synced_at = excluded.last_synced_at
  `);

  const insertSyncRunStmt = db.prepare(`
    INSERT INTO sync_runs (started_at, finished_at, status, collector, files_scanned, events_upserted, tokens_added, diagnostics, error_message)
    VALUES (@started_at, @finished_at, @status, @collector, @files_scanned, @events_upserted, @tokens_added, @diagnostics, @error_message)
  `);

  function hasEventChanged(existing, row) {
    return (
      existing.occurred_at !== row.occurred_at ||
      existing.local_date !== row.local_date ||
      existing.agent !== row.agent ||
      existing.agent_display_name !== row.agent_display_name ||
      existing.provider !== row.provider ||
      existing.model !== row.model ||
      (existing.session_hash ?? null) !== (row.session_hash ?? null) ||
      existing.input_tokens !== row.input_tokens ||
      existing.cache_read_tokens !== row.cache_read_tokens ||
      existing.cache_write_tokens !== row.cache_write_tokens ||
      existing.output_tokens !== row.output_tokens ||
      existing.reasoning_tokens !== row.reasoning_tokens ||
      existing.total_tokens !== row.total_tokens ||
      (existing.estimated_cost_usd ?? null) !== (row.estimated_cost_usd ?? null)
    );
  }

  function upsertEvents(events, options = {}) {
    const force = Boolean(options?.force);
    if (!events || events.length === 0) {
      return { inserted: 0, updated: 0, tokensAdded: 0, tokensDelta: 0 };
    }
    const now = new Date().toISOString();
    let inserted = 0;
    let updated = 0;
    let tokensAdded = 0;
    let tokensDelta = 0;

    db.exec('BEGIN IMMEDIATE');
    try {
      for (const raw of events) {
        const norm = normalizeTokens({
          input: raw.input_tokens,
          cacheRead: raw.cache_read_tokens,
          cacheWrite: raw.cache_write_tokens,
          output: raw.output_tokens,
          reasoning: raw.reasoning_tokens,
          mode: 'disjoint',
        });

        const row = {
          event_key: String(raw.event_key),
          occurred_at: String(raw.occurred_at),
          local_date: String(raw.local_date),
          agent: String(raw.agent),
          agent_display_name: String(raw.agent_display_name || raw.agent),
          source: String(raw.source || 'local-log'),
          provider: String(raw.provider || 'unknown'),
          model: String(raw.model || 'unknown'),
          session_hash: raw.session_hash ?? null,
          ...norm,
          estimated_cost_usd: raw.estimated_cost_usd ?? null,
          import_batch_id: raw.import_batch_id ?? null,
          superseded_by_batch_id: raw.superseded_by_batch_id ?? null,
          note: raw.note ?? null,
          ingested_at: now,
        };

        const existing = selectExistingStmt.get(row.event_key);
        if (!existing) {
          insertStmt.run(row);
          inserted++;
          tokensAdded += row.total_tokens;
          tokensDelta += row.total_tokens;
        } else {
          // Never overwrite user-authored manual or imported rows via collector/ingest upsert
          if (existing.source === 'manual' || existing.source === 'import') {
            continue;
          }
          if (existing.source !== row.source) {
            continue;
          }

          const shouldUpdate = force
            ? hasEventChanged(existing, row)
            : row.total_tokens > existing.total_tokens || row.output_tokens > existing.output_tokens;

          if (shouldUpdate) {
            const res = updateStmt.run({
              event_key: row.event_key,
              source: row.source,
              occurred_at: row.occurred_at,
              local_date: row.local_date,
              agent: row.agent,
              agent_display_name: row.agent_display_name,
              provider: row.provider,
              model: row.model,
              session_hash: row.session_hash,
              input_tokens: row.input_tokens,
              cache_read_tokens: row.cache_read_tokens,
              cache_write_tokens: row.cache_write_tokens,
              output_tokens: row.output_tokens,
              reasoning_tokens: row.reasoning_tokens,
              total_tokens: row.total_tokens,
              estimated_cost_usd: row.estimated_cost_usd,
              ingested_at: row.ingested_at,
            });
            if (Number(res.changes || 0) > 0) {
              const delta = row.total_tokens - existing.total_tokens;
              updated++;
              tokensAdded += Math.max(0, delta);
              tokensDelta += delta;
            }
          }
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return { inserted, updated, tokensAdded, tokensDelta };
  }

  function getFileCheckpoint(collector, filePath) {
    return getCheckpointStmt.get(collector, filePath) || null;
  }

  function setFileCheckpoint(collector, filePath, fileSize, mtimeMs) {
    setCheckpointStmt.run(collector, filePath, fileSize, mtimeMs, new Date().toISOString());
  }

  function recordSyncRun(run) {
    const res = insertSyncRunStmt.run({
      started_at: run.started_at || new Date().toISOString(),
      finished_at: run.finished_at || new Date().toISOString(),
      status: run.status || 'ok',
      collector: run.collector,
      files_scanned: run.files_scanned ?? 0,
      events_upserted: run.events_upserted ?? 0,
      tokens_added: run.tokens_added ?? 0,
      diagnostics: run.diagnostics ? JSON.stringify(run.diagnostics) : null,
      error_message: run.error_message ?? null,
    });
    // Retain latest 500 sync_runs rows so long-running scheduled sync never bloats SQLite
    db.exec(`
      DELETE FROM sync_runs
      WHERE id NOT IN (SELECT id FROM sync_runs ORDER BY id DESC LIMIT 500)
    `);
    return Number(res.lastInsertRowid);
  }

  function listSyncRuns(limit = 30) {
    return db
      .prepare('SELECT * FROM sync_runs ORDER BY id DESC LIMIT ?')
      .all(limit)
      .map((r) => ({
        ...r,
        diagnostics: r.diagnostics ? JSON.parse(r.diagnostics) : [],
      }));
  }

  function createManualEvent(input, timezone = 'Asia/Shanghai') {
    const occurredAt = input.occurred_at || new Date().toISOString();
    const localDate = input.local_date || toLocalDate(occurredAt, timezone);
    const norm = normalizeTokens({
      input: input.input_tokens,
      cacheRead: input.cache_read_tokens,
      cacheWrite: input.cache_write_tokens,
      output: input.output_tokens,
      reasoning: input.reasoning_tokens,
      mode: 'disjoint',
    });
    const eventKey = `manual:${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const res = insertStmt.run({
      event_key: eventKey,
      occurred_at: occurredAt,
      local_date: localDate,
      agent: String(input.agent || 'manual'),
      agent_display_name: String(input.agent_display_name || input.agent || 'Manual Entry'),
      source: 'manual',
      provider: String(input.provider || 'custom'),
      model: String(input.model || 'unknown'),
      session_hash: null,
      ...norm,
      estimated_cost_usd: input.estimated_cost_usd ?? null,
      import_batch_id: null,
      superseded_by_batch_id: null,
      note: input.note ?? null,
      ingested_at: now,
    });
    return db.prepare('SELECT * FROM usage_events WHERE id = ?').get(Number(res.lastInsertRowid));
  }

  function updateManualEvent(id, patch, timezone = 'Asia/Shanghai', pricing = null) {
    const existing = db.prepare("SELECT * FROM usage_events WHERE id = ? AND source = 'manual'").get(id);
    if (!existing) return null;

    const occurredAt = patch.occurred_at ?? existing.occurred_at;
    const localDate = patch.local_date ?? (patch.occurred_at ? toLocalDate(occurredAt, timezone) : existing.local_date);
    const nextProvider = patch.provider ?? existing.provider;
    const nextModel = patch.model ?? existing.model;
    const norm = normalizeTokens({
      input: patch.input_tokens ?? existing.input_tokens,
      cacheRead: patch.cache_read_tokens ?? existing.cache_read_tokens,
      cacheWrite: patch.cache_write_tokens ?? existing.cache_write_tokens,
      output: patch.output_tokens ?? existing.output_tokens,
      reasoning: patch.reasoning_tokens ?? existing.reasoning_tokens,
      mode: 'disjoint',
    });

    let nextCost = existing.estimated_cost_usd;
    if (patch.estimated_cost_usd !== undefined) {
      nextCost = patch.estimated_cost_usd === null || patch.estimated_cost_usd === ''
        ? null
        : Number(patch.estimated_cost_usd);
    } else if (pricing) {
      nextCost = estimateCostUsd(nextModel, norm, pricing, null, {
        provider: nextProvider,
        skipLongContext: true,
      });
    }

    db.prepare(`
      UPDATE usage_events SET
        occurred_at = @occurred_at,
        local_date = @local_date,
        agent = @agent,
        agent_display_name = @agent_display_name,
        provider = @provider,
        model = @model,
        input_tokens = @input_tokens,
        cache_read_tokens = @cache_read_tokens,
        cache_write_tokens = @cache_write_tokens,
        output_tokens = @output_tokens,
        reasoning_tokens = @reasoning_tokens,
        total_tokens = @total_tokens,
        estimated_cost_usd = @estimated_cost_usd,
        note = @note,
        ingested_at = @ingested_at
      WHERE id = @id AND source = 'manual'
    `).run({
      id,
      occurred_at: occurredAt,
      local_date: localDate,
      agent: patch.agent ?? existing.agent,
      agent_display_name: patch.agent_display_name ?? patch.agent ?? existing.agent_display_name,
      provider: nextProvider,
      model: nextModel,
      ...norm,
      estimated_cost_usd: Number.isFinite(nextCost) ? nextCost : null,
      note: patch.note !== undefined ? patch.note : existing.note,
      ingested_at: new Date().toISOString(),
    });

    return db.prepare('SELECT * FROM usage_events WHERE id = ?').get(id);
  }

  function deleteManualEvent(id) {
    const res = db.prepare("DELETE FROM usage_events WHERE id = ? AND source = 'manual'").run(id);
    return Number(res.changes) > 0;
  }

  function listManualEvents(limit = 100) {
    return db
      .prepare("SELECT * FROM usage_events WHERE source = 'manual' ORDER BY occurred_at DESC, id DESC LIMIT ?")
      .all(limit);
  }

  function upsertAgentMeta(agentId, meta = {}) {
    const existing = db.prepare('SELECT * FROM agent_metadata WHERE agent = ?').get(agentId);
    const now = new Date().toISOString();
    const displayName = meta.displayName ?? meta.display_name ?? existing?.display_name ?? agentId;
    let inferredCategory = existing?.category;
    if (!inferredCategory && !meta.category) {
      const sample = db
        .prepare('SELECT source FROM usage_events WHERE agent = ? ORDER BY id DESC LIMIT 1')
        .get(agentId);
      if (sample?.source === 'api-proxy' || sample?.source === 'api-ingest') {
        inferredCategory = 'api-agent';
      } else if (sample?.source === 'local-log') {
        inferredCategory = 'local-agent';
      }
    }
    const category = meta.category ?? inferredCategory ?? 'other';
    const color = meta.color !== undefined ? meta.color : (existing?.color ?? null);
    const includeInExport = meta.includeInExport !== undefined
      ? (meta.includeInExport ? 1 : 0)
      : meta.include_in_export !== undefined
        ? (meta.include_in_export ? 1 : 0)
        : (existing?.include_in_export ?? 1);

    db.prepare(`
      INSERT INTO agent_metadata (agent, display_name, category, color, include_in_export, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(agent) DO UPDATE SET
        display_name = excluded.display_name,
        category = excluded.category,
        color = excluded.color,
        include_in_export = excluded.include_in_export,
        updated_at = excluded.updated_at
    `).run(agentId, displayName, category, color, includeInExport, now);

    return db.prepare('SELECT * FROM agent_metadata WHERE agent = ?').get(agentId);
  }

  function listAgentMeta() {
    return db.prepare('SELECT * FROM agent_metadata ORDER BY agent ASC').all();
  }

  function recalculateCosts(pricing, { includeExplicitManualImport = false } = {}) {
    const rows = db
      .prepare(`
        SELECT id, occurred_at, source, provider, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, reasoning_tokens, total_tokens, estimated_cost_usd
        FROM usage_events
      `)
      .all();
    const updStmt = db.prepare('UPDATE usage_events SET estimated_cost_usd = ? WHERE id = ?');
    let updated = 0;
    let skippedProtected = 0;

    db.exec('BEGIN IMMEDIATE');
    try {
      for (const r of rows) {
        const isManualOrImport = r.source === 'manual' || r.source === 'import';
        if (isManualOrImport && !includeExplicitManualImport && r.estimated_cost_usd !== null) {
          skippedProtected++;
          continue;
        }
        const nextCost = estimateCostUsd(
          r.model,
          r,
          pricing,
          isManualOrImport ? null : r.occurred_at,
          {
            provider: r.provider,
            skipLongContext: isManualOrImport,
          }
        );
        if (nextCost !== r.estimated_cost_usd) {
          updStmt.run(nextCost, r.id);
          updated++;
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    return { totalScanned: rows.length, updated, skippedProtected };
  }

  function safeBackupDb(destPath) {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const tmpPath = `${destPath}.${process.pid}.${Date.now()}.tmp`;
    if (fs.existsSync(tmpPath)) {
      fs.unlinkSync(tmpPath);
    }
    try {
      const escaped = tmpPath.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escaped}'`);
      fs.renameSync(tmpPath, destPath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {}
      throw err;
    }
    return destPath;
  }

  return {
    db,
    dbPath,
    close: () => db.close(),
    upsertEvents,
    getFileCheckpoint,
    setFileCheckpoint,
    recordSyncRun,
    listSyncRuns,
    createManualEvent,
    updateManualEvent,
    deleteManualEvent,
    listManualEvents,
    upsertAgentMeta,
    listAgentMeta,
    recalculateCosts,
    safeBackupDb,
  };
}
