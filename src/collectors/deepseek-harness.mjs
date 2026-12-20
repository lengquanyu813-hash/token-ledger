import { missingStatus } from './jsonl.mjs';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { estimateCostUsd } from '../core/config.mjs';
import { normalizeTokens, sha256Short, toLocalDate } from '../core/normalize.mjs';

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

/**
 * Decompresses single-frame OR concatenated multi-frame zstd files (DeepSeek Harness v4 format).
 * Handles accidental occurrences of the 4-byte zstd magic inside compressed frame bodies by
 * extending the end boundary to the next frame offset when decompression throws.
 */
function decompressMultiFrameZstd(buf) {
  const offsets = [];
  let idx = 0;
  while ((idx = buf.indexOf(ZSTD_MAGIC, idx)) !== -1) {
    offsets.push(idx);
    idx += 4;
  }
  if (offsets.length === 0) {
    return { text: zlib.zstdDecompressSync(buf).toString('utf8'), droppedFrames: 0 };
  }

  const chunks = [];
  let droppedFrames = 0;
  let i = 0;
  while (i < offsets.length) {
    const start = offsets[i];
    let decoded = null;
    let nextIdx = i + 1;

    for (let j = i + 1; j <= offsets.length; j++) {
      const end = j < offsets.length ? offsets[j] : buf.length;
      try {
        decoded = zlib.zstdDecompressSync(buf.subarray(start, end)).toString('utf8');
        nextIdx = j;
        break;
      } catch {
        // Keep extending end in case the magic bytes appeared inside compressed payload
      }
    }

    if (decoded !== null) {
      chunks.push(decoded);
    } else {
      droppedFrames++;
    }
    i = nextIdx;
  }

  return { text: chunks.join('\n'), droppedFrames };
}

function walkSessionFiles(sessionsDir, onError) {
  const out = [];
  if (!sessionsDir || !fs.existsSync(sessionsDir)) return out;
  const stack = [sessionsDir];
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
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (
        ent.isFile() &&
        (ent.name.endsWith('.jsonl.zstd') || ent.name.endsWith('.jsonl.zst') || ent.name.endsWith('.jsonl'))
      ) {
        out.push(full);
      }
    }
  }
  return out;
}

function readSessionText(filePath) {
  const buf = fs.readFileSync(filePath);
  if (filePath.endsWith('.zstd') || filePath.endsWith('.zst')) {
    return decompressMultiFrameZstd(buf);
  }
  return { text: buf.toString('utf8'), droppedFrames: 0 };
}

export const deepseekHarnessCollector = {
  id: 'deepseek-harness',
  displayName: 'DeepSeek Harness',

  async collect({ db, config, pricing, force = false }) {
    const cfg = config.collectors?.['deepseek-harness'];
    const dshDir = cfg?.dshDir;
    const timezone = config.timezone || 'Asia/Shanghai';
    const displayName = config.agents?.['deepseek-harness']?.displayName || 'DeepSeek Harness';

    if (!dshDir || !fs.existsSync(dshDir)) {
      return {
        collector: this.id,
        status: missingStatus(db, this.id),
        filesScanned: 0,
        filesSkipped: 0,
        eventsUpserted: 0,
        tokensAdded: 0,
        diagnostics: ['DeepSeek Harness (.dsh) directory not found'],
      };
    }

    const sessionsDir = path.join(dshDir, 'sessions');
    let readErrors = 0;
    const files = walkSessionFiles(sessionsDir, () => readErrors++);

    let filesScanned = 0;
    let filesSkipped = 0;
    let eventsUpserted = 0;
    let tokensAdded = 0;
    let malformedLines = 0;
    let droppedFrames = 0;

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
      let rawText;
      try {
        const readRes = readSessionText(filePath);
        rawText = readRes.text;
        droppedFrames += readRes.droppedFrames || 0;
      } catch {
        malformedLines++;
        continue;
      }

      let sessionId = path.basename(path.dirname(filePath)) || sha256Short(filePath);
      let currentModel = 'unknown';
      let currentProvider = 'deepseek';

      const events = [];
      const lines = rawText.split(/\r?\n/);

      for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx].trim();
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

        if (obj.type === 'session' && obj.id) {
          sessionId = String(obj.id);
        }

        if (obj.type === 'request/header' && obj.data?.header?.config) {
          const hCfg = obj.data.header.config;
          if (hCfg.model) currentModel = String(hCfg.model);
          if (hCfg.provider) currentProvider = String(hCfg.provider);
        }

        if (obj.type === 'assistant/message' && obj.data?.usage) {
          const u = obj.data.usage;
          const norm = normalizeTokens({
            input: u.inputTokens ?? u.uncachedInputTokens ?? u.input_tokens ?? 0,
            cacheRead: u.cacheReadTokens ?? u.cache_read_tokens ?? 0,
            cacheWrite: u.cacheWriteTokens ?? u.cache_write_tokens ?? 0,
            output: u.outputTokens ?? u.output_tokens ?? 0,
            reasoning: u.reasoningTokens ?? u.reasoning_tokens ?? 0,
            mode: 'disjoint',
          });
          if (norm.total_tokens <= 0) continue;

          const seq = obj.seq !== undefined ? obj.seq : idx;
          const timeMs = Number(obj.time);
          const occurredAt = Number.isFinite(timeMs) && timeMs > 0
            ? new Date(timeMs).toISOString()
            : new Date(stat.mtimeMs).toISOString();

          events.push({
            event_key: `dsh:${sessionId}:${seq}`,
            occurred_at: occurredAt,
            local_date: toLocalDate(occurredAt, timezone),
            agent: this.id,
            agent_display_name: displayName,
            source: 'local-log',
            provider: currentProvider,
            model: currentModel,
            session_hash: sha256Short(`dsh:${sessionId}`),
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

      db.setFileCheckpoint(this.id, filePath, stat.size, Math.floor(stat.mtimeMs));
    }

    const diagnostics = [];
    if (readErrors) diagnostics.push('Failed to read ' + readErrors + ' file(s) or directories');
    if (!filesScanned && !filesSkipped && missingStatus(db, this.id) === 'partial') {
      readErrors++;
      diagnostics.push('Previously tracked logs are no longer available');
    }
    if (malformedLines > 0) {
      diagnostics.push(`Skipped ${malformedLines} malformed/partial DeepSeek Harness line(s)`);
    }
    if (droppedFrames > 0) {
      diagnostics.push(`Skipped ${droppedFrames} unreadable zstd frame(s) in DeepSeek Harness archive(s)`);
    }

    return {
      collector: this.id,
      status: readErrors || malformedLines || droppedFrames ? 'partial' : 'ok',
      filesScanned,
      filesSkipped,
      eventsUpserted,
      tokensAdded,
      diagnostics,
    };
  },
};
