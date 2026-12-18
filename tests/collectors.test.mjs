import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

import { openLedgerDb } from '../src/core/db.mjs';
import { loadConfig, loadPricing } from '../src/core/config.mjs';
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
      assert.equal(res1.status, 'ok');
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
          type: 'user_message',
        }),
        '{"step_index":3,"input_tokens":', // corrupt line
      ];
      fs.writeFileSync(transcriptPath, lines.join('\n'), 'utf8');

      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const config = loadConfig({ collectors: { antigravity: { enabled: true, brainDir: path.join(dir, 'brain') } } });
      const pricing = loadPricing();

      const res = await antigravityCollector.collect({ db: ledger, config, pricing });
      assert.equal(res.status, 'ok');
      assert.equal(res.eventsUpserted, 1);
      assert.equal(res.tokensAdded, 9190);

      const row = ledger.db.prepare('SELECT * FROM usage_events').get();
      assert.equal(row.event_key, `antigravity:${convId}:1`);
      assert.equal(row.agent, 'antigravity');
      assert.equal(row.total_tokens, 9190);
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
      assert.equal(res1.status, 'ok');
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
    } finally {
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
