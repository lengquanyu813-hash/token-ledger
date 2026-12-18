import { claudeCodeCollector } from './claude-code.mjs';
import { codexCollector } from './codex.mjs';
import { antigravityCollector } from './antigravity.mjs';
import { cursorCollector } from './cursor.mjs';
import { deepseekHarnessCollector } from './deepseek-harness.mjs';

export const DEFAULT_COLLECTORS = [
  claudeCodeCollector,
  codexCollector,
  antigravityCollector,
  cursorCollector,
  deepseekHarnessCollector,
];

function seedAgentMetadata(db, config) {
  const existing = new Set(db.listAgentMeta().map((m) => m.agent));
  for (const [agentId, meta] of Object.entries(config.agents || {})) {
    if (!existing.has(agentId)) {
      db.upsertAgentMeta(agentId, meta);
    }
  }
}

export async function runSync({ db, config, pricing, collectors = DEFAULT_COLLECTORS, only = null, force = false }) {
  seedAgentMetadata(db, config);

  const selected = collectors.filter((c) => {
    if (only && only.length > 0 && !only.includes(c.id)) return false;
    const cfg = config.collectors?.[c.id];
    if (cfg && cfg.enabled === false) return false;
    return true;
  });

  const results = [];
  let totalEventsUpserted = 0;
  let totalTokensAdded = 0;

  for (const collector of selected) {
    const startedAt = new Date().toISOString();
    try {
      const res = await collector.collect({ db, config, pricing, force });
      const finishedAt = new Date().toISOString();
      db.recordSyncRun({
        started_at: startedAt,
        finished_at: finishedAt,
        status: res.status || 'ok',
        collector: collector.id,
        files_scanned: res.filesScanned || 0,
        events_upserted: res.eventsUpserted || 0,
        tokens_added: res.tokensAdded || 0,
        diagnostics: res.diagnostics || [],
        error_message: res.errorMessage || null,
      });
      totalEventsUpserted += res.eventsUpserted || 0;
      totalTokensAdded += res.tokensAdded || 0;
      results.push(res);
    } catch (err) {
      const finishedAt = new Date().toISOString();
      const message = err?.message || String(err);
      db.recordSyncRun({
        started_at: startedAt,
        finished_at: finishedAt,
        status: 'error',
        collector: collector.id,
        files_scanned: 0,
        events_upserted: 0,
        tokens_added: 0,
        diagnostics: [],
        error_message: message,
      });
      results.push({
        collector: collector.id,
        status: 'error',
        filesScanned: 0,
        filesSkipped: 0,
        eventsUpserted: 0,
        tokensAdded: 0,
        diagnostics: [],
        errorMessage: message,
      });
    }
  }

  return {
    syncedAt: new Date().toISOString(),
    results,
    totalEventsUpserted,
    totalTokensAdded,
  };
}
