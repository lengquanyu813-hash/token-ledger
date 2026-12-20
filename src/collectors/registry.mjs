import { dailyBackup } from '../core/backup.mjs';
import fs from 'node:fs';
import { claudeCodeCollector } from './claude-code.mjs';
import { codexCollector } from './codex.mjs';
import { antigravityCollector } from './antigravity.mjs';
import { cursorCollector } from './cursor.mjs';
import { deepseekHarnessCollector } from './deepseek-harness.mjs';

const SYNC_LOCK_STALE_MS = 10 * 60 * 1000;

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function acquireSyncLock(dbPath) {
  if (!dbPath || dbPath === ':memory:') return null;
  const lockPath = `${dbPath}.sync.lock`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      return {
        lockPath,
        release() {
          try {
            fs.unlinkSync(lockPath);
          } catch {}
        },
      };
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      // Check if existing lock is stale (dead PID or expired)
      try {
        const stat = fs.statSync(lockPath);
        const ageMs = Date.now() - stat.mtimeMs;
        let holderPid = null;
        try {
          const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
          holderPid = Number(parsed?.pid) || null;
        } catch {}
        const stale = (!holderPid && ageMs > SYNC_LOCK_STALE_MS) || (holderPid && holderPid !== process.pid && !isPidAlive(holderPid));
        if (stale) {
          fs.unlinkSync(lockPath);
          continue;
        }
        return { busy: true, holderPid, lockPath };
      } catch {
        continue;
      }
    }
  }
  return { busy: true, holderPid: null, lockPath };
}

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
  const lock = acquireSyncLock(db.dbPath);
  if (lock?.busy) {
    return {
      syncedAt: new Date().toISOString(),
      status: 'busy', skippedDueToLock: true,
      holderPid: lock.holderPid,
      results: [],
      totalEventsUpserted: 0,
      totalTokensAdded: 0,
    };
  }

  try {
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

    const failures = results.filter(r => r.status === 'error').length;
    const status = !results.length || failures === results.length ? 'error'
      : results.some(r => r.status && r.status !== 'ok') ? 'partial' : 'ok';
    if (status === 'ok') dailyBackup(db, config);
    return {
      status,
      syncedAt: new Date().toISOString(),
      results,
      totalEventsUpserted,
      totalTokensAdded,
    };
  } finally {
    if (lock && typeof lock.release === 'function') {
      lock.release();
    }
  }
}
