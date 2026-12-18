import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { normalizeTokens, toLocalDate, sha256Short } from '../src/core/normalize.mjs';
import { loadConfig, loadPricing, estimateCostUsd } from '../src/core/config.mjs';
import { openLedgerDb, withReadOnlySqliteCopy } from '../src/core/db.mjs';

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'token-ledger-core-'));
}

describe('normalizeTokens & helpers', () => {
  it('computes mutually-exclusive total_tokens in disjoint mode and never double-counts reasoning_tokens', () => {
    const res = normalizeTokens({
      input: 1000,
      cacheRead: 2500,
      cacheWrite: 500,
      output: 400,
      reasoning: 150,
      mode: 'disjoint',
    });
    assert.deepEqual(res, {
      input_tokens: 1000,
      cache_read_tokens: 2500,
      cache_write_tokens: 500,
      output_tokens: 400,
      reasoning_tokens: 150,
      total_tokens: 4400,
    });
  });

  it('subtracts cache tokens from input in inclusive-input mode and clamps negatives to 0', () => {
    const res = normalizeTokens({
      input: 28863,
      cacheRead: 14976,
      cacheWrite: 0,
      output: 323,
      reasoning: 50,
      mode: 'inclusive-input',
    });
    assert.deepEqual(res, {
      input_tokens: 13887,
      cache_read_tokens: 14976,
      cache_write_tokens: 0,
      output_tokens: 323,
      reasoning_tokens: 50,
      total_tokens: 29186,
    });

    const clamped = normalizeTokens({
      input: 100,
      cacheRead: 500,
      output: -20,
      mode: 'inclusive-input',
    });
    assert.equal(clamped.input_tokens, 0);
    assert.equal(clamped.output_tokens, 0);
    assert.equal(clamped.total_tokens, 500);
  });

  it('converts UTC timestamp to local date in Asia/Shanghai', () => {
    assert.equal(toLocalDate('2026-12-18T17:30:00Z', 'Asia/Shanghai'), '2026-12-19');
    assert.equal(toLocalDate('2026-12-18T02:00:00Z', 'Asia/Shanghai'), '2026-12-18');
  });

  it('produces deterministic short sha256 hash', () => {
    const h1 = sha256Short('conv-123');
    const h2 = sha256Short('conv-123');
    assert.equal(h1, h2);
    assert.equal(h1.length, 16);
  });
});

describe('config & pricing', () => {
  it('loads default config with expanded Windows paths and calculates pricing accurately', () => {
    const cfg = loadConfig();
    assert.equal(cfg.server.host, '127.0.0.1');
    assert.equal(cfg.server.port, 4789);
    assert.equal(cfg.proxy.port, 4790);
    assert.ok(cfg.proxy.upstreams.deepseek);
    assert.ok(!cfg.collectors['claude-code'].projectsDir.includes('%USERPROFILE%'));

    const pricing = loadPricing();
    const cost = estimateCostUsd(
      'claude-sonnet-4-20260101',
      {
        input_tokens: 1_000_000,
        cache_read_tokens: 1_000_000,
        cache_write_tokens: 0,
        output_tokens: 1_000_000,
        reasoning_tokens: 0,
        total_tokens: 3_000_000,
      },
      pricing
    );
    assert.equal(cost, 18.3);

    const unknown = estimateCostUsd(
      'totally-unknown-model-xyz',
      {
        input_tokens: 1000,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        output_tokens: 500,
        reasoning_tokens: 0,
        total_tokens: 1500,
      },
      pricing
    );
    assert.equal(unknown, null);

    // Official GPT-6.2-sol short vs long context (>272K total input -> 2x input, 1.5x output)
    const solShort = estimateCostUsd(
      'gpt-6.2-sol',
      { input_tokens: 100_000, cache_read_tokens: 100_000, cache_write_tokens: 0, output_tokens: 100_000, reasoning_tokens: 0, total_tokens: 300_000 },
      pricing
    );
    assert.equal(solShort, 1.21); // 0.1*2 + 0.1*0.1 + 0.1*10 = 1.21

    const solLong = estimateCostUsd(
      'gpt-6.2-sol',
      { input_tokens: 100_000, cache_read_tokens: 200_000, cache_write_tokens: 0, output_tokens: 100_000, reasoning_tokens: 0, total_tokens: 400_000 },
      pricing
    );
    assert.equal(solLong, 1.94); // >272K: 0.1*4 + 0.2*0.2 + 0.1*15 = 1.94

    // Official DeepSeek-V4-pro peak (Wed 02:00 UTC) vs off-peak (Sat 02:00 UTC -> 50% discount)
    const dsPeak = estimateCostUsd(
      'deepseek-v4-pro',
      { input_tokens: 1_000_000, cache_read_tokens: 1_000_000, cache_write_tokens: 0, output_tokens: 1_000_000, reasoning_tokens: 0, total_tokens: 3_000_000 },
      pricing,
      '2026-12-16T02:00:00Z'
    );
    const dsOffPeak = estimateCostUsd(
      'deepseek-v4-pro',
      { input_tokens: 1_000_000, cache_read_tokens: 1_000_000, cache_write_tokens: 0, output_tokens: 1_000_000, reasoning_tokens: 0, total_tokens: 3_000_000 },
      pricing,
      '2026-12-19T02:00:00Z'
    );
    assert.equal(dsPeak, 5.324); // 1.32 + 0.044 + 3.96
    assert.equal(dsOffPeak, 2.662); // 50% off-peak
  });
});

describe('SQLite ledger & safe external DB copy', () => {
  it('migrates all 5 tables in WAL mode, upserts idempotently, supports manual CRUD and safe backup', () => {
    const dir = makeTmpDir();
    let ledger = null;
    try {
      const dbPath = path.join(dir, 'ledger.db');
      ledger = openLedgerDb(dbPath);
      const journalMode = ledger.db.prepare('PRAGMA journal_mode').get().journal_mode;
      assert.equal(journalMode.toLowerCase(), 'wal');

      const tables = ledger.db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((r) => r.name);
      for (const expected of [
        'usage_events',
        'file_checkpoints',
        'sync_runs',
        'import_batches',
        'agent_metadata',
      ]) {
        assert.ok(tables.includes(expected), `missing table ${expected}`);
      }

      // Idempotent upsert (first insert, then update with larger output_tokens)
      const r1 = ledger.upsertEvents([
        {
          event_key: 'claude:msg-1',
          occurred_at: '2026-12-18T08:00:00Z',
          local_date: '2026-12-18',
          agent: 'claude-code',
          agent_display_name: 'Claude Code',
          source: 'local-log',
          provider: 'anthropic',
          model: 'claude-sonnet-4',
          input_tokens: 1000,
          cache_read_tokens: 500,
          cache_write_tokens: 0,
          output_tokens: 100,
          reasoning_tokens: 0,
          total_tokens: 1600,
          estimated_cost_usd: 0.01,
        },
      ]);
      assert.equal(r1.inserted, 1);
      assert.equal(r1.tokensAdded, 1600);

      const r2 = ledger.upsertEvents([
        {
          event_key: 'claude:msg-1',
          occurred_at: '2026-12-18T08:00:01Z',
          local_date: '2026-12-18',
          agent: 'claude-code',
          agent_display_name: 'Claude Code',
          source: 'local-log',
          provider: 'anthropic',
          model: 'claude-sonnet-4',
          input_tokens: 1000,
          cache_read_tokens: 500,
          cache_write_tokens: 0,
          output_tokens: 300,
          reasoning_tokens: 0,
          total_tokens: 1800,
          estimated_cost_usd: 0.02,
        },
      ]);
      assert.equal(r2.inserted, 0);
      assert.equal(r2.updated, 1);
      assert.equal(r2.tokensAdded, 200);

      const totalRows = ledger.db.prepare('SELECT COUNT(*) as c FROM usage_events').get().c;
      assert.equal(totalRows, 1);

      // Cannot delete non-manual row via manual API
      const autoRow = ledger.db.prepare('SELECT id FROM usage_events').get();
      assert.equal(ledger.deleteManualEvent(autoRow.id), false);

      // Manual event CRUD
      const created = ledger.createManualEvent({
        occurred_at: '2026-12-18T09:00:00Z',
        local_date: '2026-12-18',
        agent: 'chatgpt-web',
        agent_display_name: 'ChatGPT Web',
        provider: 'openai',
        model: 'gpt-5',
        input_tokens: 5000,
        output_tokens: 2000,
        note: 'Manual web entry',
      });
      assert.equal(created.source, 'manual');
      assert.equal(created.total_tokens, 7000);

      const updated = ledger.updateManualEvent(created.id, {
        output_tokens: 3000,
        note: 'Updated note',
      });
      assert.equal(updated.output_tokens, 3000);
      assert.equal(updated.total_tokens, 8000);
      assert.equal(updated.note, 'Updated note');

      // Safe backup
      const backupPath = path.join(dir, 'backups', 'snap.db');
      ledger.safeBackupDb(backupPath);
      const bdb = new DatabaseSync(backupPath, { open: true, readOnly: true });
      assert.equal(bdb.prepare('SELECT COUNT(*) as c FROM usage_events').get().c, 2);
      bdb.close();

      assert.equal(ledger.deleteManualEvent(created.id), true);
      assert.equal(ledger.db.prepare('SELECT COUNT(*) as c FROM usage_events').get().c, 1);

      // Verify sync_runs auto-prunes beyond 500 rows
      for (let i = 0; i < 510; i++) {
        ledger.recordSyncRun({ collector: 'test', status: 'ok', files_scanned: 0, events_upserted: 0, tokens_added: 0 });
      }
      assert.ok(ledger.db.prepare('SELECT COUNT(*) as c FROM sync_runs').get().c <= 500);

      // Verify recalculateCosts updates unpriced rows with new pricing
      ledger.upsertEvents([
        {
          event_key: 'recalc:1',
          occurred_at: '2026-12-18T11:00:00Z',
          local_date: '2026-12-18',
          agent: 'custom-bot',
          agent_display_name: 'Custom Bot',
          source: 'api-proxy',
          provider: 'custom',
          model: 'future-model-x',
          input_tokens: 1_000_000,
          output_tokens: 500_000,
          total_tokens: 1_500_000,
          estimated_cost_usd: null,
        },
      ]);
      // Updating includeInExport on an api-proxy agent preserves inferred 'api-agent' category
      const meta = ledger.upsertAgentMeta('custom-bot', { includeInExport: false });
      assert.equal(meta.category, 'api-agent');

      const recalc = ledger.recalculateCosts({
        models: { 'future-model-x': { input: 2, cacheRead: 0.5, cacheWrite: 2, output: 8 } },
      });
      assert.ok(recalc.updated >= 1);
      const updatedRow = ledger.db.prepare("SELECT estimated_cost_usd FROM usage_events WHERE event_key = 'recalc:1'").get();
      assert.equal(updatedRow.estimated_cost_usd, 6);
    } finally {
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('withReadOnlySqliteCopy copies WAL+SHM sidecars, reads live WAL rows, and cleans temp dir on error', () => {
    const dir = makeTmpDir();
    try {
      const srcPath = path.join(dir, 'external.db');
      const writer = new DatabaseSync(srcPath);
      writer.exec('PRAGMA journal_mode = WAL; CREATE TABLE items (id INTEGER PRIMARY KEY, val TEXT);');
      writer.exec("INSERT INTO items (val) VALUES ('from-wal');");

      const rows = withReadOnlySqliteCopy(srcPath, (roDb) => {
        return roDb.prepare('SELECT val FROM items').all();
      });
      assert.deepEqual(rows.map((r) => r.val), ['from-wal']);

      // Verify cleanup even when callback throws
      let observedTempPath = null;
      assert.throws(() => {
        withReadOnlySqliteCopy(srcPath, (roDb, tempDir) => {
          observedTempPath = tempDir;
          assert.ok(fs.existsSync(tempDir));
          throw new Error('boom');
        });
      }, /boom/);
      assert.ok(observedTempPath && !fs.existsSync(observedTempPath));

      writer.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
