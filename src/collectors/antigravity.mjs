import { missingStatus, readJsonl } from './jsonl.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { estimateCostUsd } from '../core/config.mjs';
import { normalizeTokens, sha256Short, toLocalDate } from '../core/normalize.mjs';

function inferProvider(model) {
  const m = String(model || '').toLowerCase().trim();
  if (!m || m === 'unknown') return 'unknown';
  if (m.includes('gemini')) return 'google';
  if (m.includes('claude')) return 'anthropic';
  if (m.includes('deepseek')) return 'deepseek';
  if (m.includes('gpt') || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4')) return 'openai';
  return 'unknown';
}

export const antigravityCollector = {
  id: 'antigravity',
  displayName: 'Antigravity',

  async collect({ db, config, pricing, force = false }) {
    const cfg = config.collectors?.antigravity;
    const brainDir = cfg?.brainDir;
    const timezone = config.timezone || 'Asia/Shanghai';
    const displayName = config.agents?.antigravity?.displayName || 'Antigravity';

    if (!brainDir || !fs.existsSync(brainDir)) {
      return {
        collector: this.id,
        status: missingStatus(db, this.id),
        filesScanned: 0,
        filesSkipped: 0,
        eventsUpserted: 0,
        tokensAdded: 0,
        diagnostics: ['Antigravity brain directory not found'],
      };
    }

    let readErrors = 0;
    let convDirs;
    try {
      convDirs = fs.readdirSync(brainDir, { withFileTypes: true }).filter((e) => e.isDirectory());
    } catch {
      readErrors++;
      convDirs = [];
    }

    let incrementalFiles = 0;
    let filesScanned = 0;
    let filesSkipped = 0;
    let eventsUpserted = 0;
    let tokensAdded = 0;
    let malformedLines = 0;

    for (const ent of convDirs) {
      const convId = ent.name;
      const transcriptPath = path.join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
      if (!fs.existsSync(transcriptPath)) continue;

      let stat;
      try {
        stat = fs.statSync(transcriptPath);
      } catch {
        readErrors++;
        continue;
      }

      const cp = db.getFileCheckpoint(this.id, transcriptPath);
      if (!force && cp && cp.file_size === stat.size && cp.mtime_ms === Math.floor(stat.mtimeMs)) {
        filesSkipped++;
        continue;
      }

      filesScanned++;
      const before = malformedLines;
      let chunk;
      let content;
      try {
        chunk = readJsonl(db, this.id, transcriptPath, stat, force ? null : cp);
        content = chunk.text;
      } catch {
        readErrors++;
        continue;
      }

      const events = [];
      const lines = content.split(/\r?\n/);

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

        const norm = normalizeTokens({
          input: obj.input_tokens,
          cacheRead: obj.cache_read_tokens,
          cacheWrite: obj.cache_write_tokens || 0,
          output: obj.output_tokens,
          reasoning: obj.thinking_tokens || obj.reasoning_tokens || 0,
          mode: 'disjoint',
        });
        if (norm.total_tokens <= 0) continue;

        const stepIdx = obj.step_index !== undefined ? obj.step_index : chunk.lineOffset + idx;
        const model = obj.model || 'unknown';
        const provider = inferProvider(model);
        const occurredAt = obj.created_at || new Date(stat.mtimeMs).toISOString();

        events.push({
          event_key: `antigravity:${convId}:${stepIdx}`,
          occurred_at: occurredAt,
          local_date: toLocalDate(occurredAt, timezone),
          agent: this.id,
          agent_display_name: displayName,
          source: 'local-log',
          provider,
          model,
          session_hash: sha256Short(`antigravity:${convId}`),
          ...norm,
          estimated_cost_usd: estimateCostUsd(model, norm, pricing, occurredAt, { provider }),
        });
      }

      if (events.length > 0) {
        const res = db.upsertEvents(events, { force });
        eventsUpserted += res.inserted + res.updated;
        tokensAdded += res.tokensAdded;
      }

      if (chunk?.lineOffset) incrementalFiles++;
      db.setFileCheckpoint(this.id, transcriptPath, stat.size, Math.floor(stat.mtimeMs));
      if (before === malformedLines) chunk?.save(lines.length);
    }

    const diagnostics = [];
    if (readErrors) diagnostics.push('Failed to read ' + readErrors + ' file(s) or directories');
    if (!filesScanned && !filesSkipped && missingStatus(db, this.id) === 'partial') {
      readErrors++;
      diagnostics.push('Previously tracked logs are no longer available');
    }
    if (malformedLines > 0) {
      diagnostics.push(`Skipped ${malformedLines} malformed/partial transcript line(s)`);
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
