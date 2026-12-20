import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

import { openLedgerDb } from '../src/core/db.mjs';
import { estimateCostUsd, loadConfig, loadPricing } from '../src/core/config.mjs';
import { importRecords, parseImportPayload, rollbackImportBatch } from '../src/core/importer.mjs';
import { buildStatsSnapshot } from '../src/core/exporter.mjs';
import { claudeCodeCollector } from '../src/collectors/claude-code.mjs';
import { codexCollector } from '../src/collectors/codex.mjs';
import { antigravityCollector } from '../src/collectors/antigravity.mjs';
import { cursorCollector } from '../src/collectors/cursor.mjs';
import { deepseekHarnessCollector } from '../src/collectors/deepseek-harness.mjs';
import { runSync } from '../src/collectors/registry.mjs';

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'token-ledger-col-'));
}

describe('Local Agent Collectors & Sync Orchestrator', () => {
  it('Claude Code deduplicates streaming message.id chunks, ignores truncated corrupt trailing line, and respects file checkpoints', async () => {
    const dir = makeTmpDir();
    let ledger = null;
    try {
      const projectsDir = path.join(dir, 'claude-projects', 'proj-a');
      fs.mkdirSync(projectsDir, { recursive: true });
      const jsonlPath = path.join(projectsDir, 'session1.jsonl');

      const lines = [
        JSON.stringify({
          timestamp: '2026-12-18T08:00:00Z',
          sessionId: 'sess-1',
          message: {
            id: 'msg-dup-1',
            model: 'deepseek-v4-pro',
            usage: {
              input_tokens: 1000,
              cache_creation_input_tokens: 200,
              cache_read_input_tokens: 500,
              output_tokens: 100,
            },
          },
        }),
        JSON.stringify({
          timestamp: '2026-12-18T08:00:02Z',
          sessionId: 'sess-1',
          message: {
            id: 'msg-dup-1',
            model: 'deepseek-v4-pro',
            usage: {
              input_tokens: 1000,
              cache_creation_input_tokens: 200,
              cache_read_input_tokens: 500,
              output_tokens: 302,
            },
          },
        }),
        '{"timestamp":"2026-12-18T08:00:03Z","message":{"id":"trun', // mid-write truncated line
      ];
      fs.writeFileSync(jsonlPath, lines.join('\n'), 'utf8');

      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const config = loadConfig({
        collectors: { 'claude-code': { enabled: true, projectsDir: path.join(dir, 'claude-projects') } },
      });
      const pricing = loadPricing();

      const res1 = await claudeCodeCollector.collect({ db: ledger, config, pricing });
      assert.equal(res1.status, 'partial');
      assert.equal(res1.filesScanned, 1);
      assert.equal(res1.eventsUpserted, 1);
      assert.equal(res1.tokensAdded, 2002);

      const rows = ledger.db.prepare('SELECT * FROM usage_events').all();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].agent, 'claude-code');
      assert.equal(rows[0].output_tokens, 302);
      assert.equal(rows[0].total_tokens, 2002);

      // Second sync skips unchanged file
      const res2 = await claudeCodeCollector.collect({ db: ledger, config, pricing });
      assert.equal(res2.filesSkipped, 1);
      assert.equal(res2.tokensAdded, 0);
    } finally {
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Codex decompresses .jsonl.zst, enriches model from state_5.sqlite, computes monotonic deltas, and handles repeated/reset totals', async () => {
    const dir = makeTmpDir();
    let ledger = null;
    try {
      const codexDir = path.join(dir, '.codex');
      const sessDir = path.join(codexDir, 'sessions', '2026', '12', '18');
      fs.mkdirSync(sessDir, { recursive: true });

      const threadId = '019e6e95-803f-75a3-987e-24d7831950f2';
      const zstPath = path.join(sessDir, `rollout-2026-12-18T10-00-00-${threadId}.jsonl.zst`);

      // Build fixture state_5.sqlite
      const stateDb = new DatabaseSync(path.join(codexDir, 'state_5.sqlite'));
      stateDb.exec('CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT, model TEXT, model_provider TEXT, created_at INTEGER)');
      stateDb.prepare('INSERT INTO threads (id, rollout_path, model, model_provider, created_at) VALUES (?, ?, ?, ?, ?)').run(
        threadId,
        zstPath,
        'gpt-5-codex',
        'openai',
        1797588000
      );
      stateDb.close();

      const rolloutLines = [
        JSON.stringify({ timestamp: '2026-12-18T10:00:01Z', type: 'session_meta', payload: { id: threadId } }),
        // Event 1: 29186 total
        JSON.stringify({
          timestamp: '2026-12-18T10:01:00Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: {
                input_tokens: 28863,
                cached_input_tokens: 14976,
                cache_write_input_tokens: 0,
                output_tokens: 323,
                reasoning_output_tokens: 50,
                total_tokens: 29186,
              },
            },
          },
        }),
        // Event 2: exact duplicate total -> must be ignored
        JSON.stringify({
          timestamp: '2026-12-18T10:01:05Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: {
                input_tokens: 28863,
                cached_input_tokens: 14976,
                cache_write_input_tokens: 0,
                output_tokens: 323,
                reasoning_output_tokens: 50,
                total_tokens: 29186,
              },
            },
          },
        }),
        // Event 3: increases to 64546 (delta = 35360)
        JSON.stringify({
          timestamp: '2026-12-18T10:02:00Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: {
                input_tokens: 63993,
                cached_input_tokens: 43520,
                cache_write_input_tokens: 0,
                output_tokens: 553,
                reasoning_output_tokens: 80,
                total_tokens: 64546,
              },
            },
          },
        }),
        // Event 4: genuine counter reset (resumed/compacted Codex session starts new segment from 0 -> 110)
        JSON.stringify({
          timestamp: '2026-12-18T10:03:00Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: {
                input_tokens: 100,
                cached_input_tokens: 0,
                cache_write_input_tokens: 0,
                output_tokens: 10,
                reasoning_output_tokens: 0,
                total_tokens: 110,
              },
            },
          },
        }),
        // Event 5: subsequent turn in the reset segment climbs to 510 (delta = 400)
        JSON.stringify({
          timestamp: '2026-12-18T10:04:00Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: {
                input_tokens: 450,
                cached_input_tokens: 200,
                cache_write_input_tokens: 0,
                output_tokens: 60,
                reasoning_output_tokens: 0,
                total_tokens: 510,
              },
            },
          },
        }),
      ].join('\n');

      fs.writeFileSync(zstPath, zlib.zstdCompressSync(Buffer.from(rolloutLines, 'utf8')));

      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const config = loadConfig({ collectors: { codex: { enabled: true, codexDir } } });
      const pricing = loadPricing();

      const res = await codexCollector.collect({ db: ledger, config, pricing });
      assert.equal(res.status, 'ok');
      assert.equal(res.eventsUpserted, 4);
      assert.equal(res.tokensAdded, 29186 + 35360 + 110 + 400);

      const rows = ledger.db.prepare('SELECT * FROM usage_events ORDER BY occurred_at ASC').all();
      assert.equal(rows.length, 4);
      assert.equal(rows[0].model, 'gpt-5-codex');
      assert.equal(rows[0].input_tokens, 28863 - 14976);
      assert.equal(rows[0].cache_read_tokens, 14976);
      assert.equal(rows[0].output_tokens, 323);
      assert.equal(rows[0].reasoning_tokens, 50);
      assert.equal(rows[0].total_tokens, 29186);

      assert.equal(rows[1].total_tokens, 35360);
      assert.equal(rows[1].input_tokens, (63993 - 28863) - (43520 - 14976));
      assert.equal(rows[1].cache_read_tokens, 43520 - 14976);
      assert.equal(rows[1].output_tokens, 553 - 323);

      // Post-reset segment preserves all tokens without negatives or loss
      assert.equal(rows[2].total_tokens, 110);
      assert.equal(rows[2].input_tokens, 100);
      assert.equal(rows[2].output_tokens, 10);

      assert.equal(rows[3].total_tokens, 400);
      assert.equal(rows[3].input_tokens, 150);
      assert.equal(rows[3].cache_read_tokens, 200);
      assert.equal(rows[3].output_tokens, 50);
    } finally {
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Codex prevents forked session parent double-counting, avoids zero-breakdown state poisoning, and corrects legacy inflated rows on --force rescan without touching manual/import data', async () => {
    const dir = makeTmpDir();
    let ledger = null;
    try {
      const codexDir = path.join(dir, '.codex');
      const sessDir = path.join(codexDir, 'sessions', '2026', '12', '18');
      fs.mkdirSync(sessDir, { recursive: true });

      const parentId = '11111111-1111-4111-8111-111111111111';
      const childId = '22222222-2222-4222-8222-222222222222';
      const childSnapId = '33333333-3333-4333-8333-333333333333';
      const zeroBreakId = '44444444-4444-4444-8444-444444444444';

      // 1. Parent session accumulates 1,000,000 tokens
      const parentLines = [
        JSON.stringify({ timestamp: '2026-12-18T09:00:00Z', type: 'session_meta', payload: { id: parentId } }),
        JSON.stringify({ timestamp: '2026-12-18T09:00:01Z', type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }),
        JSON.stringify({
          timestamp: '2026-12-18T09:01:00Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { input_tokens: 990000, cached_input_tokens: 800000, output_tokens: 10000, reasoning_output_tokens: 2000, total_tokens: 1000000 },
              last_token_usage: { input_tokens: 990000, cached_input_tokens: 800000, output_tokens: 10000, reasoning_output_tokens: 2000, total_tokens: 1000000 },
            },
          },
        }),
      ].join('\n');
      fs.writeFileSync(path.join(sessDir, `rollout-2026-12-18T09-00-00-${parentId}.jsonl`), parentLines, 'utf8');

      // 2. Forked child session: starts with a zero-breakdown placeholder, then Turn 1 inheriting parent cumulative 1,000,000 + 5,200,
      //    a duplicate emission of Turn 1, Turn 2 (+6,300), and a genuine compaction reset (800).
      const childLines = [
        JSON.stringify({ timestamp: '2026-12-18T10:00:00Z', type: 'session_meta', payload: { id: childId, forked_from_id: parentId } }),
        JSON.stringify({ timestamp: '2026-12-18T10:00:01Z', type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }),
        // Zero-breakdown placeholder before first valid turn (must NOT set hasValidBaseline or poison prevCum)
        JSON.stringify({
          timestamp: '2026-12-18T10:00:02Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { input_tokens: 0, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 9999999 },
              last_token_usage: { input_tokens: 0, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 9999999 },
            },
          },
        }),
        // Child Turn 1: total_token_usage = parent(1,000,000) + turn1(5,200)
        JSON.stringify({
          timestamp: '2026-12-18T10:01:00Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { input_tokens: 995000, cached_input_tokens: 803000, cache_write_input_tokens: 0, output_tokens: 10200, reasoning_output_tokens: 2040, total_tokens: 1005200 },
              last_token_usage: { input_tokens: 5000, cached_input_tokens: 3000, cache_write_input_tokens: 0, output_tokens: 200, reasoning_output_tokens: 40, total_tokens: 5200 },
            },
          },
        }),
        // Exact duplicate of Turn 1 -> must be ignored
        JSON.stringify({
          timestamp: '2026-12-18T10:01:05Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { input_tokens: 995000, cached_input_tokens: 803000, cache_write_input_tokens: 0, output_tokens: 10200, reasoning_output_tokens: 2040, total_tokens: 1005200 },
              last_token_usage: { input_tokens: 5000, cached_input_tokens: 3000, cache_write_input_tokens: 0, output_tokens: 200, reasoning_output_tokens: 40, total_tokens: 5200 },
            },
          },
        }),
        // Child Turn 2: +6,300 (delta input=6000, cached=5000 => uncached=1000, output=300, reasoning=50)
        JSON.stringify({
          timestamp: '2026-12-18T10:02:00Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { input_tokens: 1001000, cached_input_tokens: 808000, cache_write_input_tokens: 0, output_tokens: 10500, reasoning_output_tokens: 2090, total_tokens: 1011500 },
              last_token_usage: { input_tokens: 6000, cached_input_tokens: 5000, cache_write_input_tokens: 0, output_tokens: 300, reasoning_output_tokens: 50, total_tokens: 6300 },
            },
          },
        }),
        // Genuine compaction reset in forked child: resets to 800
        JSON.stringify({
          timestamp: '2026-12-18T10:03:00Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { input_tokens: 700, cached_input_tokens: 200, cache_write_input_tokens: 0, output_tokens: 100, reasoning_output_tokens: 10, total_tokens: 800 },
              last_token_usage: { input_tokens: 700, cached_input_tokens: 200, cache_write_input_tokens: 0, output_tokens: 100, reasoning_output_tokens: 10, total_tokens: 800 },
            },
          },
        }),
      ].join('\n');
      fs.writeFileSync(
        path.join(sessDir, `rollout-2026-12-18T10-00-00-${childId}.jsonl.zst`),
        zlib.zstdCompressSync(Buffer.from(childLines, 'utf8'))
      );

      // 3. Forked child starting with a 0-new-token parent baseline snapshot, then Turn 1 (+4,000)
      const childSnapLines = [
        JSON.stringify({ timestamp: '2026-12-18T10:10:00Z', type: 'session_meta', payload: { id: childSnapId, forked_from_id: parentId } }),
        JSON.stringify({ timestamp: '2026-12-18T10:10:01Z', type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }),
        JSON.stringify({
          timestamp: '2026-12-18T10:10:02Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { input_tokens: 990000, cached_input_tokens: 800000, output_tokens: 10000, reasoning_output_tokens: 2000, total_tokens: 1000000 },
              last_token_usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 0 },
            },
          },
        }),
        JSON.stringify({
          timestamp: '2026-12-18T10:11:00Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { input_tokens: 993500, cached_input_tokens: 802500, output_tokens: 10500, reasoning_output_tokens: 2100, total_tokens: 1004000 },
              last_token_usage: { input_tokens: 3500, cached_input_tokens: 2500, output_tokens: 500, reasoning_output_tokens: 100, total_tokens: 4000 },
            },
          },
        }),
      ].join('\n');
      fs.writeFileSync(path.join(sessDir, `rollout-2026-12-18T10-10-00-${childSnapId}.jsonl`), childSnapLines, 'utf8');

      // 4. Normal session with leading AND mid-session zero-breakdown events (higher total_tokens than real events)
      const zeroBreakLines = [
        JSON.stringify({ timestamp: '2026-12-18T11:00:00Z', type: 'session_meta', payload: { id: zeroBreakId } }),
        JSON.stringify({ timestamp: '2026-12-18T11:00:01Z', type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }),
        // Leading zero-breakdown with total_tokens = 50000 (> real Turn 1 = 12500)
        JSON.stringify({
          timestamp: '2026-12-18T11:00:05Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { input_tokens: 0, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 50000 },
            },
          },
        }),
        // Real Turn 1: 12500 (must stay in s0, NOT false reset to s1!)
        JSON.stringify({
          timestamp: '2026-12-18T11:01:00Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { input_tokens: 12000, cached_input_tokens: 4000, output_tokens: 500, reasoning_output_tokens: 100, total_tokens: 12500 },
            },
          },
        }),
        // Mid-session zero-breakdown with total_tokens = 999999 (> Turn 2 = 25000)
        JSON.stringify({
          timestamp: '2026-12-18T11:01:30Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { input_tokens: 0, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 999999 },
            },
          },
        }),
        // Real Turn 2: 25000 (delta = 12500, must remain in s0!)
        JSON.stringify({
          timestamp: '2026-12-18T11:02:00Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { input_tokens: 24000, cached_input_tokens: 10000, output_tokens: 1000, reasoning_output_tokens: 200, total_tokens: 25000 },
            },
          },
        }),
      ].join('\n');
      fs.writeFileSync(path.join(sessDir, `rollout-2026-12-18T11-00-00-${zeroBreakId}.jsonl`), zeroBreakLines, 'utf8');

      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const config = loadConfig({ collectors: { codex: { enabled: true, codexDir } } });
      const pricing = loadPricing();

      // Pre-seed legacy inflated row for child Turn 1 (simulating DB before P0 fix)
      const childTurn1Key = `codex:${childId}:s0:1005200`;
      ledger.upsertEvents([
        {
          event_key: childTurn1Key,
          occurred_at: '2026-12-18T10:01:00Z',
          local_date: '2026-12-18',
          agent: 'codex',
          agent_display_name: 'OpenAI Codex',
          source: 'local-log',
          provider: 'openai',
          model: 'unknown',
          input_tokens: 192000,
          cache_read_tokens: 803000,
          cache_write_tokens: 0,
          output_tokens: 10200,
          reasoning_tokens: 2040,
          total_tokens: 1005200,
          estimated_cost_usd: 1.0816,
        },
      ]);

      // Also create a manual row and an import batch (replace-range on a different date) to verify they remain untouched
      const manualRow = ledger.createManualEvent({
        occurred_at: '2026-12-17T12:00:00Z',
        local_date: '2026-12-17',
        agent: 'codex',
        provider: 'openai',
        model: 'gpt-6.2-sol',
        input_tokens: 3000,
        output_tokens: 500,
        note: 'manual-keep',
      });
      const csvParsed = parseImportPayload('date,agent,model,input_tokens,output_tokens\n2026-12-16,codex,gpt-6.2-sol,7000,1000', 'csv');
      const impBatch = importRecords(ledger, csvParsed.records, {
        format: 'csv',
        strategy: 'replace-range',
        fileName: 'codex-old.csv',
        pricing,
      });
      assert.equal(impBatch.insertedCount, 1);

      // Step A: Non-force sync collects new files, does NOT lower pre-seeded inflated child Turn 1
      const resInc = await codexCollector.collect({ db: ledger, config, pricing, force: false });
      assert.equal(resInc.status, 'ok');
      assert.ok(resInc.diagnostics.some((d) => d.includes('zero-breakdown')));
      assert.equal(
        ledger.db.prepare('SELECT total_tokens FROM usage_events WHERE event_key = ?').get(childTurn1Key).total_tokens,
        1005200
      );

      // Step B: Force rescan lowers/fixes the legacy inflated child Turn 1 in place
      const resForce1 = await codexCollector.collect({ db: ledger, config, pricing, force: true });
      assert.equal(resForce1.status, 'ok');
      assert.equal(resForce1.eventsUpserted, 1); // Only the inflated child Turn 1 changed!
      assert.equal(resForce1.tokensAdded, 0);

      const fixedChild1 = ledger.db.prepare('SELECT * FROM usage_events WHERE event_key = ?').get(childTurn1Key);
      assert.equal(fixedChild1.total_tokens, 5200);
      assert.equal(fixedChild1.input_tokens, 2000);
      assert.equal(fixedChild1.cache_read_tokens, 3000);
      assert.equal(fixedChild1.output_tokens, 200);
      assert.equal(fixedChild1.reasoning_tokens, 40);
      assert.equal(fixedChild1.model, 'gpt-6.2-sol');
      const expectedShortCost = estimateCostUsd(
        'gpt-6.2-sol',
        { input_tokens: 2000, cache_read_tokens: 3000, cache_write_tokens: 0, output_tokens: 200 },
        pricing,
        '2026-12-18T10:01:00Z'
      );
      assert.equal(fixedChild1.estimated_cost_usd, expectedShortCost);

      // Verify child Turn 2 and reset segment
      const childTurn2 = ledger.db.prepare('SELECT * FROM usage_events WHERE event_key = ?').get(`codex:${childId}:s0:1011500`);
      assert.equal(childTurn2.total_tokens, 6300);
      assert.equal(childTurn2.input_tokens, 1000);
      assert.equal(childTurn2.cache_read_tokens, 5000);
      assert.equal(childTurn2.output_tokens, 300);

      const childReset = ledger.db.prepare('SELECT * FROM usage_events WHERE event_key = ?').get(`codex:${childId}:s1:800`);
      assert.equal(childReset.total_tokens, 800);

      // Verify forked-snapshot child recorded only 1 event (4,000 tokens), not 1,000,000
      const childSnapRows = ledger.db.prepare("SELECT * FROM usage_events WHERE event_key LIKE ?").all(`codex:${childSnapId}:%`);
      assert.equal(childSnapRows.length, 1);
      assert.equal(childSnapRows[0].total_tokens, 4000);
      assert.equal(childSnapRows[0].input_tokens, 1000);
      assert.equal(childSnapRows[0].cache_read_tokens, 2500);
      assert.equal(childSnapRows[0].output_tokens, 500);

      // Verify zero-breakdown session kept both real turns in s0 with clean deltas (no false s1 reset)
      const zbRows = ledger.db
        .prepare("SELECT event_key, total_tokens, input_tokens, cache_read_tokens, output_tokens FROM usage_events WHERE event_key LIKE ? ORDER BY occurred_at ASC")
        .all(`codex:${zeroBreakId}:%`);
      assert.equal(zbRows.length, 2);
      assert.equal(zbRows[0].event_key, `codex:${zeroBreakId}:s0:12500`);
      assert.equal(zbRows[0].total_tokens, 12500);
      assert.equal(zbRows[1].event_key, `codex:${zeroBreakId}:s0:25000`);
      assert.equal(zbRows[1].total_tokens, 12500);
      assert.equal(zbRows[1].input_tokens, 6000);
      assert.equal(zbRows[1].cache_read_tokens, 6000);
      assert.equal(zbRows[1].output_tokens, 500);

      // Step C: Repeated --force rescan is 100% idempotent (0 events upserted)
      const resForce2 = await codexCollector.collect({ db: ledger, config, pricing, force: true });
      assert.equal(resForce2.eventsUpserted, 0);
      assert.equal(resForce2.tokensAdded, 0);

      // Step D: Incremental rescan skips all unchanged files via checkpoints
      const resInc2 = await codexCollector.collect({ db: ledger, config, pricing, force: false });
      assert.equal(resInc2.filesScanned, 0);
      assert.equal(resInc2.filesSkipped, 4);
      assert.equal(resInc2.eventsUpserted, 0);

      // Step E: Manual and import rows are untouched after force rescans
      const manualAfter = ledger.db.prepare('SELECT * FROM usage_events WHERE id = ?').get(manualRow.id);
      assert.equal(manualAfter.total_tokens, 3500);
      assert.equal(manualAfter.note, 'manual-keep');
      const importAfter = ledger.db.prepare("SELECT * FROM usage_events WHERE import_batch_id = ?").all(impBatch.batchId);
      assert.equal(importAfter.length, 1);
      assert.equal(importAfter[0].total_tokens, 8000);

      // Step F: If an import batch supersedes local-log rows on 2026-12-18, a force rescan preserves superseded_by_batch_id
      const supBatch = importRecords(
        ledger,
        parseImportPayload('date,agent,model,input_tokens,output_tokens\n2026-12-18,codex,gpt-6.2-sol,50000,5000', 'csv').records,
        { format: 'csv', strategy: 'replace-range', fileName: 'override-18.csv', pricing }
      );
      assert.ok(supBatch.supersededCount > 0);
      // Re-corrupt child Turn 1 while superseded, then force rescan
      ledger.db.prepare('UPDATE usage_events SET total_tokens = 999999 WHERE event_key = ?').run(childTurn1Key);
      const resForceSup = await codexCollector.collect({ db: ledger, config, pricing, force: true });
      assert.equal(resForceSup.eventsUpserted, 1);
      const supRow = ledger.db.prepare('SELECT total_tokens, superseded_by_batch_id FROM usage_events WHERE event_key = ?').get(childTurn1Key);
      assert.equal(supRow.total_tokens, 5200);
      assert.equal(supRow.superseded_by_batch_id, supBatch.batchId);

      // Active snapshot still reflects the import override for 2026-12-18 (55,000 + manual 3,500 + import16 8,000 = 66,500)
      const snapWhileOverridden = buildStatsSnapshot(ledger, config);
      assert.equal(snapWhileOverridden.summary.totalTokens, 55000 + 3500 + 8000);

      // Rollback restores the corrected local-log rows (1,000,000 + 5,200 + 6,300 + 800 + 4,000 + 12,500 + 12,500 + 3,500 + 8,000)
      rollbackImportBatch(ledger, supBatch.batchId);
      const snapRestored = buildStatsSnapshot(ledger, config);
      assert.equal(snapRestored.summary.totalTokens, 1000000 + 5200 + 6300 + 800 + 4000 + 12500 + 12500 + 3500 + 8000);

      // Step G: Codex pre-scans turn_context when token_count precedes turn_context and state_5.sqlite lacks model
      const earlyTcId = '55555555-5555-4555-8555-555555555555';
      const earlyLines = [
        JSON.stringify({ timestamp: '2026-12-18T12:00:00Z', type: 'session_meta', payload: { id: earlyTcId } }),
        JSON.stringify({
          timestamp: '2026-12-18T12:00:05Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: { input_tokens: 2000, cached_input_tokens: 500, output_tokens: 300, total_tokens: 2300 },
            },
          },
        }),
        JSON.stringify({ timestamp: '2026-12-18T12:00:10Z', type: 'turn_context', payload: { model: 'gpt-6.3-astra' } }),
      ].join('\n');
      fs.writeFileSync(path.join(sessDir, `rollout-2026-12-18T12-00-00-${earlyTcId}.jsonl`), earlyLines, 'utf8');
      await codexCollector.collect({ db: ledger, config, pricing, force: false });
      const earlyRow = ledger.db.prepare('SELECT model FROM usage_events WHERE event_key = ?').get(`codex:${earlyTcId}:s0:2300`);
      assert.equal(earlyRow.model, 'gpt-6.3-astra');
    } finally {
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Antigravity parses transcript.jsonl disjoint fields and skips truncated corrupt trailing lines', async () => {
    const dir = makeTmpDir();
    let ledger = null;
    try {
      const convId = 'ae46b9d9-b829-4aa6-8527-11a1b181bec8';
      const logDir = path.join(dir, 'brain', convId, '.system_generated', 'logs');
      fs.mkdirSync(logDir, { recursive: true });
      const transcriptPath = path.join(logDir, 'transcript.jsonl');

      const lines = [
        JSON.stringify({
          step_index: 1,
          created_at: '2026-12-13T11:51:32Z',
          model: 'gemini-4-hydrogen-tiered-high',
          input_tokens: 2432,
          cache_read_tokens: 5410,
          output_tokens: 1348,
        }),
        JSON.stringify({
          step_index: 2,
          created_at: '2026-12-13T11:52:00Z',
          type: 'CHECKPOINT',
          source: 'SYSTEM',
          input_tokens: 300,
          cache_read_tokens: 700,
          output_tokens: 100,
        }),
        '{"step_index":3,"input_tokens":', // corrupt line
      ];
      fs.writeFileSync(transcriptPath, lines.join('\n'), 'utf8');

      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const config = loadConfig({ collectors: { antigravity: { enabled: true, brainDir: path.join(dir, 'brain') } } });
      const pricing = loadPricing();

      const res = await antigravityCollector.collect({ db: ledger, config, pricing });
      assert.equal(res.status, 'partial');
      assert.equal(res.eventsUpserted, 2);
      assert.equal(res.tokensAdded, 9190 + 1100);

      const rows = ledger.db.prepare('SELECT * FROM usage_events ORDER BY event_key ASC').all();
      assert.equal(rows[0].event_key, `antigravity:${convId}:1`);
      assert.equal(rows[0].agent, 'antigravity');
      assert.equal(rows[0].provider, 'google');
      assert.equal(rows[0].total_tokens, 9190);

      // Missing model on CHECKPOINT must map to provider='unknown', model='unknown', cost=null (NOT provider='google')
      assert.equal(rows[1].event_key, `antigravity:${convId}:2`);
      assert.equal(rows[1].model, 'unknown');
      assert.equal(rows[1].provider, 'unknown');
      assert.equal(rows[1].estimated_cost_usd, null);
    } finally {
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Cursor safely copies WAL state.vscdb, extracts non-zero bubbleId rows, and reports zero-token diagnostics', async () => {
    const dir = makeTmpDir();
    let ledger = null;
    let cursorDb = null;
    try {
      const vscdbPath = path.join(dir, 'state.vscdb');
      cursorDb = new DatabaseSync(vscdbPath);
      cursorDb.exec('PRAGMA journal_mode = WAL; CREATE TABLE cursorDiskKV (key TEXT PRIMARY KEY, value TEXT);');
      cursorDb.prepare('INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)').run(
        'bubbleId:conv1:b1',
        JSON.stringify({
          tokenCount: { inputTokens: 1200, outputTokens: 350 },
          modelInfo: { modelName: 'claude-sonnet-4' },
          createdAt: '2026-12-10T10:00:00Z',
        })
      );
      cursorDb.prepare('INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)').run(
        'bubbleId:conv1:b2',
        JSON.stringify({
          tokenCount: { inputTokens: 0, outputTokens: 0 },
          modelInfo: { modelName: 'default' },
          createdAt: '2026-12-10T10:05:00Z',
        })
      );

      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const config = loadConfig({ collectors: { cursor: { enabled: true, stateDbPath: vscdbPath } } });
      const pricing = loadPricing();

      const res = await cursorCollector.collect({ db: ledger, config, pricing });
      assert.equal(res.status, 'ok');
      assert.equal(res.eventsUpserted, 1);
      assert.equal(res.tokensAdded, 1550);
      assert.ok(res.diagnostics.some((d) => d.includes('1')));

      const row = ledger.db.prepare('SELECT * FROM usage_events').get();
      assert.equal(row.event_key, 'cursor:bubbleId:conv1:b1');
      assert.equal(row.total_tokens, 1550);

      // Verify zero-token-only Cursor DB keeps persistent diagnostic even when skipped by checkpoint
      ledger.db.exec("DELETE FROM usage_events WHERE agent = 'cursor'");
      const resSkipped = await cursorCollector.collect({ db: ledger, config, pricing, force: false });
      assert.equal(resSkipped.filesSkipped, 1);
      assert.ok(resSkipped.diagnostics.some((d) => d.includes('0 non-zero local tokens')));
    } finally {
      if (cursorDb) cursorDb.close();
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('DeepSeek Harness decompresses concatenated multi-frame .jsonl.zstd, tracks model switches, and skips unchanged files via checkpoint', async () => {
    const dir = makeTmpDir();
    let ledger = null;
    try {
      const dshDir = path.join(dir, '.dsh');
      const sessDir = path.join(dshDir, 'sessions', 'workspace-1', 'session-abc123');
      fs.mkdirSync(sessDir, { recursive: true });
      const zstdPath = path.join(sessDir, 'session.v4.jsonl.zstd');

      // Concatenate 3 separate zstd frames (mirroring DeepSeek Harness append-only v4 format)
      const frame1 = zlib.zstdCompressSync(
        Buffer.from(
          JSON.stringify({ type: 'session', version: 4, id: 'session-abc123', createdAt: 1797166278739 }) + '\n',
          'utf8'
        )
      );
      const frame2 = zlib.zstdCompressSync(
        Buffer.from(
          [
            JSON.stringify({
              type: 'request/header',
              seq: 10,
              time: 1797166317007,
              data: { header: { config: { provider: 'bailian', model: 'qwen4-max' } } },
            }),
            JSON.stringify({
              type: 'assistant/message',
              seq: 25,
              time: 1797166331543,
              data: {
                turn: 1,
                step: 1,
                usage: { inputTokens: 1525, cacheReadTokens: 24064, outputTokens: 290, totalTokens: 25879 },
              },
            }),
          ].join('\n') + '\n',
          'utf8'
        )
      );
      const frame3 = zlib.zstdCompressSync(
        Buffer.from(
          [
            JSON.stringify({
              type: 'request/header',
              seq: 40,
              time: 1797166400000,
              data: { header: { config: { provider: 'bailian', model: 'deepseek-v4.1-flash-1214' } } },
            }),
            JSON.stringify({
              type: 'assistant/message',
              seq: 55,
              time: 1797166410000,
              data: {
                turn: 2,
                step: 1,
                usage: { inputTokens: 1000, cacheReadTokens: 5000, cacheWriteTokens: 200, outputTokens: 300 },
              },
            }),
            '{"type":"assistant/message","broken":', // malformed trailing line
          ].join('\n') + '\n',
          'utf8'
        )
      );

      fs.writeFileSync(zstdPath, Buffer.concat([frame1, frame2, frame3]));

      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const config = loadConfig({ collectors: { 'deepseek-harness': { enabled: true, dshDir } } });
      const pricing = loadPricing();

      const res1 = await deepseekHarnessCollector.collect({ db: ledger, config, pricing });
      assert.equal(res1.status, 'partial');
      assert.equal(res1.filesScanned, 1);
      assert.equal(res1.eventsUpserted, 2);
      assert.equal(res1.tokensAdded, 25879 + 6500);

      const rows = ledger.db.prepare('SELECT * FROM usage_events ORDER BY occurred_at ASC').all();
      assert.equal(rows.length, 2);
      assert.equal(rows[0].agent, 'deepseek-harness');
      assert.equal(rows[0].model, 'qwen4-max');
      assert.equal(rows[0].provider, 'bailian');
      assert.equal(rows[0].input_tokens, 1525);
      assert.equal(rows[0].cache_read_tokens, 24064);
      assert.equal(rows[0].output_tokens, 290);
      assert.equal(rows[0].total_tokens, 25879);
      assert.equal(rows[0].event_key, 'dsh:session-abc123:25');

      assert.equal(rows[1].model, 'deepseek-v4.1-flash-1214');
      assert.equal(rows[1].cache_write_tokens, 200);
      assert.equal(rows[1].total_tokens, 6500);

      // Repeat sync skips unchanged file via checkpoint
      const res2 = await deepseekHarnessCollector.collect({ db: ledger, config, pricing });
      assert.equal(res2.filesSkipped, 1);
      assert.equal(res2.tokensAdded, 0);
    } finally {
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runSync isolates failing collectors while completing healthy collectors and logging sync_runs', async () => {
    const dir = makeTmpDir();
    let ledger = null;
    try {
      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const config = loadConfig();
      const pricing = loadPricing();

      const failingCollector = {
        id: 'broken-one',
        displayName: 'Broken',
        async collect() {
          throw new Error('simulated failure');
        },
      };
      const healthyCollector = {
        id: 'healthy-one',
        displayName: 'Healthy',
        async collect({ db }) {
          const r = db.upsertEvents([
            {
              event_key: 'healthy:1',
              occurred_at: '2026-12-18T10:00:00Z',
              local_date: '2026-12-18',
              agent: 'healthy-one',
              agent_display_name: 'Healthy',
              source: 'local-log',
              provider: 'custom',
              model: 'test-model',
              input_tokens: 100,
              output_tokens: 50,
              total_tokens: 150,
            },
          ]);
          return {
            collector: 'healthy-one',
            status: 'ok',
            filesScanned: 1,
            filesSkipped: 0,
            eventsUpserted: r.inserted + r.updated,
            tokensAdded: r.tokensAdded,
            diagnostics: [],
          };
        },
      };

      const summary = await runSync({
        db: ledger,
        config,
        pricing,
        collectors: [failingCollector, healthyCollector],
      });

      assert.equal(summary.results.length, 2);
      assert.equal(summary.results[0].status, 'error');
      assert.match(summary.results[0].errorMessage, /simulated failure/);
      assert.equal(summary.results[1].status, 'ok');
      assert.equal(summary.totalTokensAdded, 150);

      const runs = ledger.listSyncRuns(10);
      assert.equal(runs.length, 2);

      // Verify single-writer lock skips concurrent sync cleanly and recovers stale lock
      const lockPath = `${ledger.dbPath}.sync.lock`;
      fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), 'utf8');
      const lockedRes = await runSync({ db: ledger, config, pricing, collectors: [healthyCollector] });
      assert.equal(lockedRes.skippedDueToLock, true);
      fs.unlinkSync(lockPath);
    } finally {
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

it('Codex deduplicates archived copies, resumes cumulative state, and falls back after rewrite', async () => {
  const dir = makeTmpDir();
  const db = openLedgerDb(path.join(dir, 'test.db'));
  try {
    const config = loadConfig({ collectors: { codex: { codexDir: dir } } });
    const run = (force = false) => codexCollector.collect({ db, config, pricing: loadPricing(), force });
    const head = JSON.stringify({ type: 'session_meta', payload: { id: 'one' } }) + '\n';
    const usage = input_tokens => JSON.stringify({
      timestamp: '2026-12-18T08:00:00Z', type: 'event_msg',
      payload: { type: 'token_count', info: { total_token_usage: { input_tokens } } },
    }) + '\n';
    const live = path.join(dir, 'sessions', 'test.jsonl');
    const archive = path.join(dir, 'archived_sessions', 'test.jsonl.zst');
    assert.equal((await run()).status, 'ok');
    fs.mkdirSync(path.dirname(live));
    fs.mkdirSync(path.dirname(archive));
    fs.writeFileSync(live, head + usage(100));
    fs.writeFileSync(archive, zlib.zstdCompressSync(Buffer.from(head + usage(100))));
    assert.equal((await run()).tokensAdded, 100);
    fs.appendFileSync(live, usage(150) + usage(10));
    const second = await run();
    assert.equal(second.incrementalFiles, 1);
    assert.equal(second.tokensAdded, 60);
    assert.equal((await run(true)).tokensAdded, 0);
    fs.writeFileSync(live, head + '\n' + usage(100) + usage(150) + usage(10) + usage(35));
    const third = await run();
    assert.equal(third.incrementalFiles, 0);
    assert.equal(third.tokensAdded, 25);
    assert.equal(db.db.prepare('SELECT SUM(total_tokens) AS n FROM usage_events').get().n, 185);
    fs.unlinkSync(live);
    fs.unlinkSync(archive);
    assert.equal((await run()).status, 'partial');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it('append keeps original fallback line numbers and retries unfinished Antigravity logs', async () => {
  const dir = makeTmpDir();
  const db = openLedgerDb(path.join(dir, 'test.db'));
  try {
    const config = loadConfig({ collectors: { antigravity: { brainDir: dir } } });
    const run = () => antigravityCollector.collect({ db, config, pricing: loadPricing() });
    const file = path.join(dir, 'conv', '.system_generated', 'logs', 'transcript.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"input_tokens":100}\n\n');
    assert.equal((await run()).tokensAdded, 100);
    fs.appendFileSync(file, '{"input_tokens":10}\n{"input_tokens":');
    const res = await run();
    assert.equal(res.status, 'partial');
    assert.equal(res.incrementalFiles, 1);
    assert.equal(res.tokensAdded, 10);
    fs.appendFileSync(file, '5}\n');
    assert.equal((await run()).tokensAdded, 5);
    assert.equal(db.db.prepare('SELECT SUM(total_tokens) AS n FROM usage_events').get().n, 115);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
