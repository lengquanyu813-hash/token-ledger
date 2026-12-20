import { missingStatus, readJsonl } from './jsonl.mjs';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { estimateCostUsd } from '../core/config.mjs';
import { withReadOnlySqliteCopy } from '../core/db.mjs';
import { normalizeTokens, sha256Short, toLocalDate } from '../core/normalize.mjs';

function walkCodexRollouts(codexDir, onError) {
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
        onError();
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
        status: missingStatus(db, this.id),
        filesScanned: 0,
        filesSkipped: 0,
        eventsUpserted: 0,
        tokensAdded: 0,
        diagnostics: ['Codex directory not found'],
      };
    }

    const threadMeta = loadThreadMetadata(codexDir);
    let readErrors = 0;
    const files = walkCodexRollouts(codexDir, () => readErrors++);

    let incrementalFiles = 0;
    let filesScanned = 0;
    let filesSkipped = 0;
    let eventsUpserted = 0;
    let tokensAdded = 0;
    let malformedLines = 0;
    let skippedZeroBreakdown = 0;
    let forkedMissingLastUsage = 0;

    for (const filePath of files) {
      let stat;
      try {
        stat = fs.statSync(filePath);
      } catch {
        readErrors++;
        continue;
      }

      const cp = db.getFileCheckpoint(this.id, filePath);
      if (!force && cp && cp.file_size === stat.size && cp.mtime_ms === Math.floor(stat.mtimeMs)) {
        filesSkipped++;
        continue;
      }

      filesScanned++;
      const before = malformedLines;
      let chunk;
      let rawText;
      try {
        if (filePath.endsWith('.zst')) {
          rawText = readRolloutText(filePath);
        } else {
          chunk = readJsonl(db, this.id, filePath, stat, force ? null : cp);
          rawText = chunk.text;
        }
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
      let isForked = false;
      let hasValidBaseline = false;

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
      if (chunk?.state) {
        ({ sessionId, currentModel, isForked, hasValidBaseline, segmentIdx, prevCum } = chunk.state);
      }

      // Pre-scan first turn_context model so early token_count lines before turn_context never fall back to 'unknown'
      if (currentModel === 'unknown') {
        for (const rawLine of lines) {
          if (!rawLine.includes('"turn_context"')) continue;
          try {
            const parsed = JSON.parse(rawLine);
            if (parsed?.type === 'turn_context' && parsed?.payload?.model) {
              currentModel = parsed.payload.model;
              break;
            }
          } catch {}
        }
      }

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        let obj;
        try {
          obj = JSON.parse(line);
          if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
            malformedLines++;
            continue;
          }
        } catch {
          malformedLines++;
          continue;
        }

        if (obj.type === 'session_meta') {
          if (obj.payload?.id) {
            sessionId = obj.payload.id;
            const meta = threadMeta.get(sessionId);
            if (meta?.model && currentModel === 'unknown') currentModel = meta.model;
          }
          if (obj.payload?.forked_from_id) {
            isForked = true;
          }
        }

        if (obj.type === 'turn_context' && obj.payload?.model) {
          currentModel = obj.payload.model;
        }

        if (obj.type === 'event_msg' && obj.payload?.type === 'token_count') {
          const totalUsage = obj.payload?.info?.total_token_usage;
          const lastUsage = obj.payload?.info?.last_token_usage;
          if (!totalUsage || typeof totalUsage !== 'object') continue;

          const curRawInput = Number(totalUsage.input_tokens) || 0;
          const curCacheRead = Number(totalUsage.cached_input_tokens) || 0;
          const curCacheWrite = Number(totalUsage.cache_write_input_tokens) || 0;
          const curOutput = Number(totalUsage.output_tokens) || 0;
          const curReasoning = Number(totalUsage.reasoning_output_tokens) || 0;
          const curTotal = Number(totalUsage.total_tokens) || (curRawInput + curOutput);

          // Ignore placeholder/zero-breakdown records before mutating prevCum or segmentIdx
          if (curRawInput <= 0 && curCacheRead <= 0 && curCacheWrite <= 0 && curOutput <= 0) {
            if (curTotal > 0) skippedZeroBreakdown++;
            continue;
          }
          if (curTotal <= 0) continue;

          // Skip exact repeated emissions of the same cumulative total
          if (hasValidBaseline && curTotal === prevCum.total) {
            continue;
          }

          let nextSegmentIdx = segmentIdx;
          let nextPrevCum;
          let norm;

          if (isForked && !hasValidBaseline) {
            // Forked Codex sessions inherit the parent's cumulative total_token_usage.
            // Anchor prevCum to total_token_usage and record only last_token_usage for the child's first turn.
            nextPrevCum = {
              input: curRawInput,
              cacheRead: curCacheRead,
              cacheWrite: curCacheWrite,
              output: curOutput,
              reasoning: curReasoning,
              total: curTotal,
            };

            if (lastUsage && typeof lastUsage === 'object') {
              norm = normalizeTokens({
                input: Number(lastUsage.input_tokens) || 0,
                cacheRead: Number(lastUsage.cached_input_tokens) || 0,
                cacheWrite: Number(lastUsage.cache_write_input_tokens) || 0,
                output: Number(lastUsage.output_tokens) || 0,
                reasoning: Number(lastUsage.reasoning_output_tokens) || 0,
                mode: 'inclusive-input',
              });
              if (norm.total_tokens <= 0) {
                // Inherited parent baseline snapshot with 0 new tokens in child session
                prevCum = nextPrevCum;
                hasValidBaseline = true;
                continue;
              }
            } else {
              forkedMissingLastUsage++;
              norm = normalizeTokens({
                input: curRawInput,
                cacheRead: curCacheRead,
                cacheWrite: curCacheWrite,
                output: curOutput,
                reasoning: curReasoning,
                mode: 'inclusive-input',
              });
            }
          } else {
            // On resumed/compacted Codex sessions, total_token_usage resets and climbs again from 0
            let baseCum = prevCum;
            if (hasValidBaseline && curTotal < prevCum.total) {
              nextSegmentIdx = segmentIdx + 1;
              baseCum = {
                input: 0,
                cacheRead: 0,
                cacheWrite: 0,
                output: 0,
                reasoning: 0,
                total: 0,
              };
            }

            const deltaRawInput = Math.max(0, curRawInput - baseCum.input);
            const deltaCacheRead = Math.max(0, curCacheRead - baseCum.cacheRead);
            const deltaCacheWrite = Math.max(0, curCacheWrite - baseCum.cacheWrite);
            const deltaOutput = Math.max(0, curOutput - baseCum.output);
            const deltaReasoning = Math.max(0, curReasoning - baseCum.reasoning);

            norm = normalizeTokens({
              input: deltaRawInput,
              cacheRead: deltaCacheRead,
              cacheWrite: deltaCacheWrite,
              output: deltaOutput,
              reasoning: deltaReasoning,
              mode: 'inclusive-input',
            });

            nextPrevCum = {
              input: Math.max(baseCum.input, curRawInput),
              cacheRead: Math.max(baseCum.cacheRead, curCacheRead),
              cacheWrite: Math.max(baseCum.cacheWrite, curCacheWrite),
              output: Math.max(baseCum.output, curOutput),
              reasoning: Math.max(baseCum.reasoning, curReasoning),
              total: curTotal,
            };
          }

          if (norm.total_tokens <= 0) continue;

          segmentIdx = nextSegmentIdx;
          prevCum = nextPrevCum;
          hasValidBaseline = true;

          const occurredAt = obj.timestamp || new Date(stat.mtimeMs).toISOString();
          // An archived copy has the same identity, independently of its file path.
          const eventKey = `codex:${sessionId}:s${segmentIdx}:${curTotal}`;
          events.push({
            event_key: eventKey,
            occurred_at: occurredAt,
            local_date: toLocalDate(occurredAt, timezone),
            agent: this.id,
            agent_display_name: displayName,
            source: 'local-log',
            provider: currentProvider,
            model: currentModel,
            session_hash: sha256Short(`codex:${sessionId}`),
            ...norm,
            estimated_cost_usd: estimateCostUsd(currentModel, norm, pricing, occurredAt, { provider: currentProvider }),
          });
        }
      }

      if (events.length > 0) {
        const res = db.upsertEvents(events, { force });
        eventsUpserted += res.inserted + res.updated;
        tokensAdded += res.tokensAdded;
      }

      if (chunk?.lineOffset) incrementalFiles++;
      db.setFileCheckpoint(this.id, filePath, stat.size, Math.floor(stat.mtimeMs));
      if (before === malformedLines) chunk?.save(lines.length, {
        sessionId, currentModel, isForked, hasValidBaseline, segmentIdx, prevCum,
      });
    }

    const diagnostics = [];
    if (readErrors) diagnostics.push('Failed to read ' + readErrors + ' file(s) or directories');
    if (!filesScanned && !filesSkipped && missingStatus(db, this.id) === 'partial') {
      readErrors++;
      diagnostics.push('Previously tracked logs are no longer available');
    }
    if (malformedLines > 0) {
      diagnostics.push(`Skipped ${malformedLines} malformed/unreadable line(s) or archive(s)`);
    }
    if (skippedZeroBreakdown > 0) {
      diagnostics.push(`Skipped ${skippedZeroBreakdown} zero-breakdown token_count event(s) without advancing cumulative state`);
    }
    if (forkedMissingLastUsage > 0) {
      diagnostics.push(`${forkedMissingLastUsage} forked session(s) lacked last_token_usage on initial token_count`);
    }

    return {
      collector: this.id,
      status: readErrors || malformedLines ? 'partial' : 'ok',
      filesScanned,
      incrementalFiles,
      filesSkipped,
      eventsUpserted,
      tokensAdded,
      diagnostics,
    };
  },
};
