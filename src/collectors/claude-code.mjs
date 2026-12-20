import { missingStatus, readJsonl } from './jsonl.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { estimateCostUsd } from '../core/config.mjs';
import { normalizeTokens, sha256Short, toLocalDate } from '../core/normalize.mjs';

function inferProvider(model) {
  const m = String(model || '').toLowerCase().trim();
  if (!m || m === 'unknown') return 'unknown';
  if (m.includes('claude')) return 'anthropic';
  if (m.includes('deepseek')) return 'deepseek';
  if (m.includes('gemini')) return 'google';
  if (m.includes('gpt') || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4')) return 'openai';
  if (m.includes('qwen')) return 'alibaba';
  if (m.includes('kimi') || m.includes('moonshot')) return 'moonshot';
  return 'unknown';
}

function walkJsonlFiles(rootDir, onError) {
  const out = [];
  if (!rootDir || !fs.existsSync(rootDir)) return out;
  const stack = [rootDir];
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
      else if (ent.isFile() && ent.name.endsWith('.jsonl')) out.push(full);
    }
  }
  return out;
}

export const claudeCodeCollector = {
  id: 'claude-code',
  displayName: 'Claude Code',

  async collect({ db, config, pricing, force = false }) {
    const cfg = config.collectors?.['claude-code'];
    const projectsDir = cfg?.projectsDir;
    const timezone = config.timezone || 'Asia/Shanghai';
    const displayName = config.agents?.['claude-code']?.displayName || 'Claude Code';

    if (!projectsDir || !fs.existsSync(projectsDir)) {
      return {
        collector: this.id,
        status: missingStatus(db, this.id),
        filesScanned: 0,
        filesSkipped: 0,
        eventsUpserted: 0,
        tokensAdded: 0,
        diagnostics: ['Claude Code projects directory not found'],
      };
    }

    let readErrors = 0;
    const files = walkJsonlFiles(projectsDir, () => readErrors++);
    let incrementalFiles = 0;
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
      let content;
      try {
        chunk = readJsonl(db, this.id, filePath, stat, force ? null : cp);
        content = chunk.text;
      } catch {
        readErrors++;
        continue;
      }

      const byKey = new Map();
      const lines = content.split(/\r?\n/);
      const fileHash = sha256Short(filePath);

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

        const usage = obj?.message?.usage || obj?.usage;
        if (!usage || typeof usage !== 'object') continue;

        const norm = normalizeTokens({
          input: usage.input_tokens,
          cacheRead: usage.cache_read_input_tokens,
          cacheWrite: usage.cache_creation_input_tokens,
          output: usage.output_tokens,
          reasoning: 0,
          mode: 'disjoint',
        });
        if (norm.total_tokens <= 0) continue;

        const msgId = obj?.message?.id || obj?.requestId || `${fileHash}:${chunk.lineOffset + idx}`;
        const eventKey = `claude:${msgId}`;
        const model = obj?.message?.model || obj?.model || 'unknown';
        const provider = inferProvider(model);
        const occurredAt = obj?.timestamp || new Date(stat.mtimeMs).toISOString();
        const sessionId = obj?.sessionId || path.basename(filePath, '.jsonl');

        const cacheWrite1h = Number(usage?.cache_creation?.ephemeral_1h_input_tokens) || 0;
        const candidate = {
          event_key: eventKey,
          occurred_at: occurredAt,
          local_date: toLocalDate(occurredAt, timezone),
          agent: this.id,
          agent_display_name: displayName,
          source: 'local-log',
          provider,
          model,
          session_hash: sha256Short(`claude:${sessionId}`),
          ...norm,
          estimated_cost_usd: estimateCostUsd(model, norm, pricing, occurredAt, {
            provider,
            cacheWrite1hTokens: cacheWrite1h,
          }),
        };

        const prev = byKey.get(eventKey);
        if (
          !prev ||
          candidate.total_tokens > prev.total_tokens ||
          (candidate.total_tokens === prev.total_tokens && candidate.output_tokens >= prev.output_tokens)
        ) {
          byKey.set(eventKey, candidate);
        }
      }

      const events = [...byKey.values()];
      if (events.length > 0) {
        const res = db.upsertEvents(events, { force });
        eventsUpserted += res.inserted + res.updated;
        tokensAdded += res.tokensAdded;
      }

      if (chunk?.lineOffset) incrementalFiles++;
      db.setFileCheckpoint(this.id, filePath, stat.size, Math.floor(stat.mtimeMs));
      if (before === malformedLines) chunk?.save(lines.length);
    }

    const diagnostics = [];
    if (readErrors) diagnostics.push('Failed to read ' + readErrors + ' file(s) or directories');
    if (!filesScanned && !filesSkipped && missingStatus(db, this.id) === 'partial') {
      readErrors++;
      diagnostics.push('Previously tracked logs are no longer available');
    }
    if (malformedLines > 0) {
      diagnostics.push(`Skipped ${malformedLines} malformed/partial JSONL line(s)`);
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
