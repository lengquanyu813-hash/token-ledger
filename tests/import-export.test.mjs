import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { openLedgerDb } from '../src/core/db.mjs';
import { loadConfig, loadPricing } from '../src/core/config.mjs';
import { buildStatsSnapshot, writeStatsSnapshot } from '../src/core/exporter.mjs';
import {
  parseImportPayload,
  importRecords,
  rollbackImportBatch,
  listImportBatches,
} from '../src/core/importer.mjs';

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'token-ledger-io-'));
}

describe('Privacy-safe exporter & overlap-safe importer', () => {
  it('buildStatsSnapshot strips private fields, honors include_in_export=0, and writeStatsSnapshot writes atomically', () => {
    const dir = makeTmpDir();
    let ledger = null;
    try {
      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const config = loadConfig();

      ledger.upsertAgentMeta('secret-agent', {
        displayName: 'Secret Internal Agent',
        category: 'api-agent',
        includeInExport: false,
      });
      ledger.upsertAgentMeta('codex', {
        displayName: 'OpenAI Codex',
        category: 'local-agent',
        includeInExport: true,
      });

      ledger.upsertEvents([
        {
          event_key: 'codex:1',
          occurred_at: '2026-12-18T08:00:00Z',
          local_date: '2026-12-18',
          agent: 'codex',
          agent_display_name: 'OpenAI Codex',
          source: 'local-log',
          provider: 'openai',
          model: 'gpt-5-codex',
          session_hash: 'abc123sessionhash',
          input_tokens: 1000,
          cache_read_tokens: 2000,
          cache_write_tokens: 0,
          output_tokens: 500,
          reasoning_tokens: 100,
          total_tokens: 3500,
          estimated_cost_usd: 0.05,
          note: 'secret client billing',
        },
        {
          event_key: 'secret:1',
          occurred_at: '2026-12-18T09:00:00Z',
          local_date: '2026-12-18',
          agent: 'secret-agent',
          agent_display_name: 'Secret Internal Agent',
          source: 'api-proxy',
          provider: 'custom',
          model: 'private-model',
          input_tokens: 99999,
          output_tokens: 1,
          total_tokens: 100000,
        },
      ]);

      const outPath = path.join(dir, 'nested', 'stats.json');
      const { snapshot } = writeStatsSnapshot(ledger, config, outPath);
      const rawJson = fs.readFileSync(outPath, 'utf8');

      assert.equal(snapshot.schemaVersion, 1);
      assert.equal(snapshot.summary.totalTokens, 3500);
      assert.equal(snapshot.agents.length, 1);
      assert.equal(snapshot.agents[0].id, 'codex');
      assert.equal(snapshot.daily.length, 1);
      assert.equal(snapshot.dailyByAgentModel.length, 1);
      assert.equal(rawJson.includes('secret client billing'), false);
      assert.equal(rawJson.includes('abc123sessionhash'), false);
      assert.equal(rawJson.includes('secret-agent'), false);
    } finally {
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('skip-overlap skips overlapping local-log dates when importing ccusage JSON', () => {
    const dir = makeTmpDir();
    let ledger = null;
    try {
      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const pricing = loadPricing();

      ledger.upsertEvents([
        {
          event_key: 'claude:existing-1',
          occurred_at: '2026-12-10T08:00:00Z',
          local_date: '2026-12-10',
          agent: 'claude-code',
          agent_display_name: 'Claude Code',
          source: 'local-log',
          provider: 'anthropic',
          model: 'claude-sonnet-4',
          input_tokens: 1000,
          output_tokens: 200,
          total_tokens: 1200,
        },
      ]);

      const ccusagePayload = JSON.stringify({
        daily: [
          {
            date: '2026-12-10',
            modelBreakdowns: [
              {
                modelName: 'claude-sonnet-4',
                inputTokens: 1000,
                outputTokens: 200,
                cacheCreationTokens: 0,
                cacheReadTokens: 0,
              },
            ],
          },
          {
            date: '2026-12-11',
            modelBreakdowns: [
              {
                modelName: 'claude-sonnet-4',
                inputTokens: 3000,
                outputTokens: 500,
                cacheCreationTokens: 100,
                cacheReadTokens: 400,
              },
            ],
          },
        ],
      });

      const parsed = parseImportPayload(ccusagePayload, 'auto');
      assert.equal(parsed.format, 'ccusage');
      assert.equal(parsed.records.length, 2);

      const res = importRecords(ledger, parsed.records, {
        format: parsed.format,
        strategy: 'skip-overlap',
        fileName: 'ccusage.json',
        pricing,
      });

      assert.equal(res.insertedCount, 1);
      assert.equal(res.skippedCount, 1);
      assert.equal(res.supersededCount, 0);

      const batches = listImportBatches(ledger);
      assert.equal(batches.length, 1);
      assert.equal(batches[0].inserted_count, 1);
      assert.equal(batches[0].skipped_count, 1);
    } finally {
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('replace-range supersedes local-log rows in range and rollbackImportBatch restores them cleanly', () => {
    const dir = makeTmpDir();
    let ledger = null;
    try {
      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const config = loadConfig();
      const pricing = loadPricing();

      ledger.upsertEvents([
        {
          event_key: 'cursor:bubbleId:1',
          occurred_at: '2026-11-15T10:00:00Z',
          local_date: '2026-11-15',
          agent: 'cursor',
          agent_display_name: 'Cursor',
          source: 'local-log',
          provider: 'cursor',
          model: 'claude-sonnet-4',
          input_tokens: 400,
          output_tokens: 100,
          total_tokens: 500,
        },
      ]);

      const csvText = [
        'date,agent,model,input_tokens,cache_read_tokens,cache_write_tokens,output_tokens',
        '2026-11-15,cursor,claude-sonnet-4,30000,15000,0,5000',
      ].join('\n');

      const parsed = parseImportPayload(csvText, 'csv');
      assert.equal(parsed.records.length, 1);

      const res = importRecords(ledger, parsed.records, {
        format: 'csv',
        strategy: 'replace-range',
        fileName: 'cursor-nov.csv',
        pricing,
      });
      assert.equal(res.insertedCount, 1);
      assert.equal(res.supersededCount, 1);

      const snapReplaced = buildStatsSnapshot(ledger, config);
      assert.equal(snapReplaced.summary.totalTokens, 50000);

      const rb = rollbackImportBatch(ledger, res.batchId);
      assert.equal(rb.deletedCount, 1);
      assert.equal(rb.restoredCount, 1);

      const snapRestored = buildStatsSnapshot(ledger, config);
      assert.equal(snapRestored.summary.totalTokens, 500);
    } finally {
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('preserves null estimatedCostUsd for unpriced agents/summary/daily and prevents CSV re-import double-counting', () => {
    const dir = makeTmpDir();
    let ledger = null;
    try {
      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const config = loadConfig();
      const pricing = loadPricing();

      const csvText = [
        'date,agent,model,input_tokens,output_tokens',
        '2026-12-15,antigravity,gemini-4-unpriced-xyz,1000,200',
        '2026-12-15,antigravity,gemini-4-unpriced-abc,500,100',
      ].join('\n');

      const parsed = parseImportPayload(csvText, 'csv');
      const r1 = importRecords(ledger, parsed.records, {
        format: 'csv',
        strategy: 'skip-overlap',
        fileName: 'run1.csv',
        pricing,
      });
      assert.equal(r1.insertedCount, 2);

      // Re-importing the exact same CSV must NOT double-count
      const r2 = importRecords(ledger, parsed.records, {
        format: 'csv',
        strategy: 'skip-overlap',
        fileName: 'run2.csv',
        pricing,
      });
      assert.equal(r2.insertedCount, 0);
      assert.equal(r2.skippedCount, 2);

      // Unpriced agent/summary/daily must stay null rather than $0.00
      const snap = buildStatsSnapshot(ledger, config);
      assert.equal(snap.summary.totalTokens, 1800);
      assert.equal(snap.summary.estimatedCostUsd, null);
      assert.equal(snap.agents[0].estimatedCostUsd, null);
      assert.equal(snap.daily[0].estimatedCostUsd, null);

      // replace-range supersedes prior imported rows too
      const csvUpdated = [
        'date,agent,model,input_tokens,output_tokens',
        '2026-12-15,antigravity,gemini-4-unpriced-xyz,4000,1000',
      ].join('\n');
      const r3 = importRecords(ledger, parseImportPayload(csvUpdated, 'csv').records, {
        format: 'csv',
        strategy: 'replace-range',
        fileName: 'run3.csv',
        pricing,
      });
      assert.equal(r3.insertedCount, 1);
      assert.equal(r3.supersededCount, 2);

      const snapReplaced = buildStatsSnapshot(ledger, config);
      assert.equal(snapReplaced.summary.totalTokens, 5000);
      assert.equal(snapReplaced.summary.unpricedTokens, 5000);
      assert.equal(snapReplaced.summary.unpricedEvents, 1);
    } finally {
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('supports inclusive-input import mode, avoids long-context surcharge on daily imports, and preserves multi-provider separation in dailyByAgentModel', () => {
    const dir = makeTmpDir();
    let ledger = null;
    try {
      ledger = openLedgerDb(path.join(dir, 'ledger.db'));
      const config = loadConfig();
      const pricing = loadPricing();

      // Inclusive-input CSV (e.g. OpenAI billing export where input_tokens already includes cached tokens)
      // Daily sum = 400K input (>272K) must NOT trigger per-request long-context 2x multiplier
      const csvText = [
        'date,agent,provider,model,input_tokens,cache_read_tokens,output_tokens',
        '2026-12-14,my-import,openai,gpt-6.2-sol,400000,300000,10000',
      ].join('\n');
      const parsed = parseImportPayload(csvText, 'csv');
      const imp = importRecords(ledger, parsed.records, {
        format: 'csv',
        strategy: 'skip-overlap',
        mode: 'inclusive-input',
        pricing,
      });
      assert.equal(imp.insertedCount, 1);
      const row = ledger.db.prepare("SELECT * FROM usage_events WHERE agent = 'my-import'").get();
      assert.equal(row.input_tokens, 100000);
      assert.equal(row.cache_read_tokens, 300000);
      assert.equal(row.output_tokens, 10000);
      assert.equal(row.total_tokens, 410000);
      // Standard gpt-6.2-sol rate (NO 2x long-context): 0.1*2 + 0.3*0.1 + 0.01*10 = 0.2 + 0.03 + 0.1 = 0.33
      assert.equal(row.estimated_cost_usd, 0.33);

      // Multi-provider same (date, agent, model) stays separated in dailyByAgentModel + unpricedTokens tracked
      ledger.upsertEvents([
        {
          event_key: 'multi:1',
          occurred_at: '2026-12-18T10:00:00Z',
          local_date: '2026-12-18',
          agent: 'deepseek-harness',
          agent_display_name: 'DeepSeek Harness',
          source: 'local-log',
          provider: 'deepseek',
          model: 'deepseek-v4-flash',
          input_tokens: 1000,
          output_tokens: 200,
          total_tokens: 1200,
          estimated_cost_usd: 0.001,
        },
        {
          event_key: 'multi:2',
          occurred_at: '2026-12-18T10:05:00Z',
          local_date: '2026-12-18',
          agent: 'deepseek-harness',
          agent_display_name: 'DeepSeek Harness',
          source: 'local-log',
          provider: 'bailian',
          model: 'deepseek-v4-flash',
          input_tokens: 2000,
          output_tokens: 500,
          total_tokens: 2500,
          estimated_cost_usd: null,
        },
      ]);

      const snap = buildStatsSnapshot(ledger, config);
      const dshRows = snap.dailyByAgentModel.filter((x) => x.agent === 'deepseek-harness' && x.date === '2026-12-18');
      assert.equal(dshRows.length, 2);
      assert.deepEqual(dshRows.map((x) => x.provider).sort(), ['bailian', 'deepseek']);
      assert.equal(snap.summary.unpricedTokens, 2500);
      assert.equal(snap.summary.unpricedEvents, 1);

      // skip-overlap also guards against existing api-proxy rows on the same (agent, local_date)
      ledger.upsertEvents([
        {
          event_key: 'proxy:existing-1',
          occurred_at: '2026-12-15T10:00:00Z',
          local_date: '2026-12-15',
          agent: 'proxy-bot',
          agent_display_name: 'Proxy Bot',
          source: 'api-proxy',
          provider: 'openai',
          model: 'gpt-6.2-sol',
          input_tokens: 1000,
          output_tokens: 200,
          total_tokens: 1200,
        },
      ]);
      const proxyImp = importRecords(
        ledger,
        parseImportPayload('date,agent,model,input_tokens,output_tokens\n2026-12-15,proxy-bot,gpt-6.2-sol,1000,200', 'csv').records,
        { format: 'csv', strategy: 'skip-overlap', pricing }
      );
      assert.equal(proxyImp.insertedCount, 0);
      assert.equal(proxyImp.skippedCount, 1);
    } finally {
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
