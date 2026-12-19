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
        status: 'ok',
        filesScanned: 0,
        filesSkipped: 0,
        eventsUpserted: 0,
        tokensAdded: 0,
        diagnostics: ['Antigravity brain directory not found'],
      };
    }

    let convDirs;
    try {
      convDirs = fs.readdirSync(brainDir, { withFileTypes: true }).filter((e) => e.isDirectory());
    } catch {
      convDirs = [];
    }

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
        continue;
      }

      const cp = db.getFileCheckpoint(this.id, transcriptPath);
      if (!force && cp && cp.file_size === stat.size && cp.mtime_ms === Math.floor(stat.mtimeMs)) {
        filesSkipped++;
        continue;
      }

      filesScanned++;
      let content;
      try {
        content = fs.readFileSync(transcriptPath, 'utf8');
      } catch {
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

        const stepIdx = obj.step_index !== undefined ? obj.step_index : idx;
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

      db.setFileCheckpoint(this.id, transcriptPath, stat.size, Math.floor(stat.mtimeMs));
    }

    const diagnostics = [];
    if (malformedLines > 0) {
      diagnostics.push(`Skipped ${malformedLines} malformed/partial transcript line(s)`);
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
