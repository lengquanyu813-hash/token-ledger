import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { estimateCostUsd } from '../core/config.mjs';
import { withReadOnlySqliteCopy } from '../core/db.mjs';
import { normalizeTokens, sha256Short, toLocalDate } from '../core/normalize.mjs';

function walkCodexRollouts(codexDir) {
  const out = [];
  for (const sub of ['sessions', 'archived_sessions']) {
    const dir = path.join(codexDir, sub);
    if (!fs.existsSync(dir)) continue;
    const stack = [dir];
    while (stack.length > 0) {
      const cur = stack.pop();
      let entries;
      try {
        entries = fs.readdirSync(cur, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of entries) {
        const full = path.join(cur, ent.name);
        if (ent.isDirectory()) stack.push(full);
        else if (ent.isFile() && (ent.name.endsWith('.jsonl.zst') || ent.name.endsWith('.jsonl'))) {
          out.push(full);
        }
      }
    }
  }
  return out;
}

function loadThreadMetadata(codexDir) {
  const map = new Map();
  const statePath = path.join(codexDir, 'state_5.sqlite');
  if (!fs.existsSync(statePath)) return map;
  try {
    withReadOnlySqliteCopy(statePath, (roDb) => {
      const rows = roDb.prepare('SELECT id, rollout_path, model, model_provider FROM threads').all();
      for (const r of rows) {
        const info = {
          model: r.model || null,
          provider: r.model_provider || 'openai',
        };
        if (r.id) map.set(r.id, info);
        if (r.rollout_path) map.set(path.basename(r.rollout_path), info);
      }
    });
  } catch {
    // Non-fatal: rollout files still parse without state_5.sqlite
  }
  return map;
}

function readRolloutText(filePath) {
  const buf = fs.readFileSync(filePath);
  if (filePath.endsWith('.zst')) {
    return zlib.zstdDecompressSync(buf).toString('utf8');
  }
  return buf.toString('utf8');
}

export const codexCollector = {
  id: 'codex',
  displayName: 'OpenAI Codex',

  async collect({ db, config, pricing, force = false }) {
    const cfg = config.collectors?.codex;
    const codexDir = cfg?.codexDir;
    const timezone = config.timezone || 'Asia/Shanghai';
    const displayName = config.agents?.codex?.displayName || 'OpenAI Codex';

    if (!codexDir || !fs.existsSync(codexDir)) {
      return {
        collector: this.id,
        status: 'ok',
        filesScanned: 0,
        filesSkipped: 0,
        eventsUpserted: 0,
        tokensAdded: 0,
        diagnostics: ['Codex directory not found'],
      };
    }

    const threadMeta = loadThreadMetadata(codexDir);
    const files = walkCodexRollouts(codexDir);

    let filesScanned = 0;
    let filesSkipped = 0;
    let eventsUpserted = 0;
    let tokensAdded = 0;
    let malformedLines = 0;

    for (const filePath of files) {
      let stat;
      try {
        stat = fs.statSync(filePath);
      } catch {
        continue;
      }

      const cp = db.getFileCheckpoint(this.id, filePath);
      if (!force && cp && cp.file_size === stat.size && cp.mtime_ms === Math.floor(stat.mtimeMs)) {
        filesSkipped++;
        continue;
      }

      filesScanned++;
      let rawText;
      try {
        rawText = readRolloutText(filePath);
      } catch {
        malformedLines++;
        continue;
      }

      const baseName = path.basename(filePath);
      const idMatch = baseName.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
      let sessionId = idMatch ? idMatch[1] : sha256Short(filePath);

      const metaFromDb = threadMeta.get(sessionId) || threadMeta.get(baseName) || null;
      let currentModel = metaFromDb?.model || 'unknown';
      const currentProvider = metaFromDb?.provider || 'openai';

      let segmentIdx = 0;
      let prevCum = {
        input: 0,
        cacheRead: 0,
        cacheWrite: 0,
        output: 0,
        reasoning: 0,
        total: 0,
      };

      const events = [];
      const lines = rawText.split(/\r?\n/);

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        let obj;
        try {
          obj = JSON.parse(line);
        } catch {
          malformedLines++;
          continue;
        }

        if (obj.type === 'session_meta' && obj.payload?.id) {
          sessionId = obj.payload.id;
          const meta = threadMeta.get(sessionId);
          if (meta?.model && currentModel === 'unknown') currentModel = meta.model;
        }

        if (obj.type === 'turn_context' && obj.payload?.model) {
          currentModel = obj.payload.model;
        }

        if (obj.type === 'event_msg' && obj.payload?.type === 'token_count') {
          const totalUsage = obj.payload?.info?.total_token_usage;
          if (!totalUsage || typeof totalUsage !== 'object') continue;

          const curRawInput = Number(totalUsage.input_tokens) || 0;
          const curCacheRead = Number(totalUsage.cached_input_tokens) || 0;
          const curCacheWrite = Number(totalUsage.cache_write_input_tokens) || 0;
          const curOutput = Number(totalUsage.output_tokens) || 0;
          const curReasoning = Number(totalUsage.reasoning_output_tokens) || 0;
          const curTotal = Number(totalUsage.total_tokens) || (curRawInput + curOutput);

          // Skip exact repeated emissions of the same cumulative total
          if (curTotal === prevCum.total || curTotal <= 0) {
            continue;
          }

          // On resumed/compacted Codex sessions, total_token_usage resets and climbs again from 0
          if (curTotal < prevCum.total) {
            segmentIdx++;
            prevCum = {
              input: 0,
              cacheRead: 0,
              cacheWrite: 0,
              output: 0,
              reasoning: 0,
              total: 0,
            };
          }

          const deltaRawInput = Math.max(0, curRawInput - prevCum.input);
          const deltaCacheRead = Math.max(0, curCacheRead - prevCum.cacheRead);
          const deltaCacheWrite = Math.max(0, curCacheWrite - prevCum.cacheWrite);
          const deltaOutput = Math.max(0, curOutput - prevCum.output);
          const deltaReasoning = Math.max(0, curReasoning - prevCum.reasoning);

          const norm = normalizeTokens({
            input: deltaRawInput,
            cacheRead: deltaCacheRead,
            cacheWrite: deltaCacheWrite,
            output: deltaOutput,
            reasoning: deltaReasoning,
            mode: 'inclusive-input',
          });

          prevCum = {
            input: Math.max(prevCum.input, curRawInput),
            cacheRead: Math.max(prevCum.cacheRead, curCacheRead),
            cacheWrite: Math.max(prevCum.cacheWrite, curCacheWrite),
            output: Math.max(prevCum.output, curOutput),
            reasoning: Math.max(prevCum.reasoning, curReasoning),
            total: curTotal,
          };

          if (norm.total_tokens <= 0) continue;

          const occurredAt = obj.timestamp || new Date(stat.mtimeMs).toISOString();
          events.push({
            event_key: `codex:${sessionId}:s${segmentIdx}:${curTotal}`,
            occurred_at: occurredAt,
            local_date: toLocalDate(occurredAt, timezone),
            agent: this.id,
            agent_display_name: displayName,
            source: 'local-log',
            provider: currentProvider,
            model: currentModel,
            session_hash: sha256Short(`codex:${sessionId}`),
            ...norm,
            estimated_cost_usd: estimateCostUsd(currentModel, norm, pricing, occurredAt),
          });
        }
      }

      if (events.length > 0) {
        const res = db.upsertEvents(events);
        eventsUpserted += res.inserted + res.updated;
        tokensAdded += res.tokensAdded;
      }

      db.setFileCheckpoint(this.id, filePath, stat.size, Math.floor(stat.mtimeMs));
    }

    const diagnostics = [];
    if (malformedLines > 0) {
      diagnostics.push(`Skipped ${malformedLines} malformed/unreadable line(s) or archive(s)`);
    }

    return {
      collector: this.id,
      status: 'ok',
      filesScanned,
      filesSkipped,
      eventsUpserted,
      tokensAdded,
      diagnostics,
    };
  },
};
