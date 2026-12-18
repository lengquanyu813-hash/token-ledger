import fs from 'node:fs';
import { estimateCostUsd } from '../core/config.mjs';
import { withReadOnlySqliteCopy } from '../core/db.mjs';
import { normalizeTokens, sha256Short, toLocalDate } from '../core/normalize.mjs';

function inferProvider(model) {
  const m = String(model || '').toLowerCase();
  if (m.includes('claude')) return 'anthropic';
  if (m.includes('gemini')) return 'google';
  if (m.includes('deepseek')) return 'deepseek';
  if (m.includes('gpt') || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('o4')) return 'openai';
  return 'cursor';
}

function combinedDbFingerprint(dbPath) {
  const mainStat = fs.statSync(dbPath);
  let totalSize = mainStat.size;
  let maxMtime = Math.floor(mainStat.mtimeMs);
  for (const suffix of ['-wal', '-shm']) {
    const p = dbPath + suffix;
    if (fs.existsSync(p)) {
      const s = fs.statSync(p);
      totalSize += s.size;
      maxMtime = Math.max(maxMtime, Math.floor(s.mtimeMs));
    }
  }
  return { totalSize, maxMtime };
}

export const cursorCollector = {
  id: 'cursor',
  displayName: 'Cursor',

  async collect({ db, config, pricing, force = false }) {
    const cfg = config.collectors?.cursor;
    const stateDbPath = cfg?.stateDbPath;
    const timezone = config.timezone || 'Asia/Shanghai';
    const displayName = config.agents?.cursor?.displayName || 'Cursor';

    if (!stateDbPath || !fs.existsSync(stateDbPath)) {
      return {
        collector: this.id,
        status: 'ok',
        filesScanned: 0,
        filesSkipped: 0,
        eventsUpserted: 0,
        tokensAdded: 0,
        diagnostics: ['Cursor state.vscdb not found'],
      };
    }

    const { totalSize, maxMtime } = combinedDbFingerprint(stateDbPath);
    const cp = db.getFileCheckpoint(this.id, stateDbPath);
    if (!force && cp && cp.file_size === totalSize && cp.mtime_ms === maxMtime) {
      return {
        collector: this.id,
        status: 'ok',
        filesScanned: 0,
        filesSkipped: 1,
        eventsUpserted: 0,
        tokensAdded: 0,
        diagnostics: [],
      };
    }

    let zeroTokenCount = 0;
    const events = [];

    withReadOnlySqliteCopy(stateDbPath, (roDb) => {
      const hasTable = roDb
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='cursorDiskKV'")
        .get();
      if (!hasTable) return;

      const rows = roDb
        .prepare("SELECT key, value FROM cursorDiskKV WHERE key LIKE 'bubbleId:%'")
        .all();

      for (const row of rows) {
        if (!row.value) continue;
        let obj;
        try {
          obj = JSON.parse(row.value);
        } catch {
          continue;
        }
        const tc = obj?.tokenCount;
        if (!tc || typeof tc !== 'object') continue;

        const norm = normalizeTokens({
          input: tc.inputTokens,
          cacheRead: tc.cacheReadTokens || 0,
          cacheWrite: tc.cacheWriteTokens || 0,
          output: tc.outputTokens,
          mode: 'disjoint',
        });

        if (norm.total_tokens <= 0) {
          zeroTokenCount++;
          continue;
        }

        const model = obj?.modelInfo?.modelName || 'unknown';
        const occurredAt = obj?.createdAt || new Date(maxMtime).toISOString();
        const keyParts = String(row.key).split(':');
        const convId = keyParts[1] || 'default';

        events.push({
          event_key: `cursor:${row.key}`,
          occurred_at: occurredAt,
          local_date: toLocalDate(occurredAt, timezone),
          agent: this.id,
          agent_display_name: displayName,
          source: 'local-log',
          provider: inferProvider(model),
          model,
          session_hash: sha256Short(`cursor:${convId}`),
          ...norm,
          estimated_cost_usd: estimateCostUsd(model, norm, pricing),
        });
      }
    });

    let eventsUpserted = 0;
    let tokensAdded = 0;
    if (events.length > 0) {
      const res = db.upsertEvents(events);
      eventsUpserted = res.inserted + res.updated;
      tokensAdded = res.tokensAdded;
    }

    db.setFileCheckpoint(this.id, stateDbPath, totalSize, maxMtime);

    const diagnostics = [];
    if (zeroTokenCount > 0) {
      diagnostics.push(
        `Skipped ${zeroTokenCount} zero-token Cursor bubble(s) (subscription/cloud-billed turns may report 0 locally; use CSV import if needed)`
      );
    }

    return {
      collector: this.id,
      status: 'ok',
      filesScanned: 1,
      filesSkipped: 0,
      eventsUpserted,
      tokensAdded,
      diagnostics,
    };
  },
};
