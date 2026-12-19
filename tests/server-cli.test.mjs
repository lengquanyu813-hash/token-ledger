import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { openLedgerDb } from '../src/core/db.mjs';
import { loadConfig, loadPricing, PROJECT_ROOT } from '../src/core/config.mjs';
import { createLocalServer } from '../src/server/app.mjs';

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'token-ledger-srv-'));
}

describe('Local HTTP management server & CLI', () => {
  it('binds to 127.0.0.1 and handles health, events ingest, manual CRUD, import/rollback, agent meta, export, backup, and dashboard', async () => {
    const dir = makeTmpDir();
    let ledger = null;
    let srv = null;
    try {
      const dbPath = path.join(dir, 'ledger.db');
      const exportPath = path.join(dir, 'out', 'stats.json');
      const staticDir = path.join(dir, 'dist');
      const siblingDir = path.join(dir, 'dist-secret');
      fs.mkdirSync(staticDir, { recursive: true });
      fs.mkdirSync(siblingDir, { recursive: true });
      fs.writeFileSync(path.join(staticDir, 'index.html'), '<html>ok</html>', 'utf8');
      fs.writeFileSync(path.join(siblingDir, 'leak.txt'), 'secret', 'utf8');
      ledger = openLedgerDb(dbPath);
      const config = loadConfig({ dbPath, exportPath, server: { host: '127.0.0.1', port: 0 } });
      const pricing = loadPricing();

      srv = createLocalServer({ db: ledger, config, pricing, staticDir });
      const { host, port } = await srv.start(0);
      assert.equal(host, '127.0.0.1');
      const base = `http://${host}:${port}`;

      // Sibling prefix path-traversal must be rejected with 403
      const traversalRes = await fetch(`${base}/..%2Fdist-secret%2Fleak.txt`);
      assert.equal(traversalRes.status, 403);

      // Health
      const health = await (await fetch(`${base}/api/health`)).json();
      assert.equal(health.ok, true);
      assert.equal(health.mode, 'live');

      // Ingest event (single & validation, including whitespace-only agent rejection)
      const badEv = await fetch(`${base}/api/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-5' }), // missing agent & tokens
      });
      assert.equal(badEv.status, 400);

      const wsEv = await fetch(`${base}/api/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ agent: '   ', model: 'gpt-5', input_tokens: 100 }),
      });
      assert.equal(wsEv.status, 400);

      // Export outside project root must be rejected with 400
      const badExport = await fetch(`${base}/api/export`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ outPath: path.join(os.tmpdir(), 'outside-escape.json') }),
      });
      assert.equal(badExport.status, 400);

      // Pricing GET/PUT endpoints
      const pGet = await (await fetch(`${base}/api/pricing`)).json();
      assert.ok(pGet.models && typeof pGet.models === 'object');
      const pPut = await (
        await fetch(`${base}/api/pricing`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            models: { 'my-priced-model': { input: 1, cacheRead: 0.2, cacheWrite: 1, output: 4 } },
          }),
        })
      ).json();
      assert.equal(pPut.ok, true);

      const pRecalc = await (await fetch(`${base}/api/pricing/recalc`, { method: 'POST' })).json();
      assert.equal(pRecalc.ok, true);
      assert.equal(typeof pRecalc.recalc.totalScanned, 'number');

      const okEv = await (
        await fetch(`${base}/api/events`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            event_key: 'ingest:1',
            agent: 'custom-agent',
            model: 'gpt-5',
            occurred_at: '2026-12-18T10:00:00Z',
            input_tokens: 2000,
            output_tokens: 500,
          }),
        })
      ).json();
      assert.equal(okEv.inserted, 1);
      assert.equal(okEv.tokensAdded, 2500);

      // Manual CRUD
      const created = await (
        await fetch(`${base}/api/manual`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            agent: 'chatgpt-web',
            model: 'gpt-5',
            local_date: '2026-12-18',
            input_tokens: 1000,
            output_tokens: 400,
            note: 'web session',
          }),
        })
      ).json();
      assert.equal(created.total_tokens, 1400);

      const updated = await (
        await fetch(`${base}/api/manual/${created.id}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ output_tokens: 600 }),
        })
      ).json();
      assert.equal(updated.total_tokens, 1600);

      // Cannot delete non-manual row
      const autoId = ledger.db.prepare("SELECT id FROM usage_events WHERE event_key = 'ingest:1'").get().id;
      const delAuto = await fetch(`${base}/api/manual/${autoId}`, { method: 'DELETE' });
      assert.equal(delAuto.status, 404);

      const delManual = await fetch(`${base}/api/manual/${created.id}`, { method: 'DELETE' });
      assert.equal(delManual.status, 200);

      // Import + rollback
      const impRes = await (
        await fetch(`${base}/api/import`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            format: 'csv',
            strategy: 'skip-overlap',
            fileName: 'test.csv',
            content: 'date,agent,model,input_tokens,output_tokens\n2026-12-17,cursor,claude-sonnet-4,500,100',
          }),
        })
      ).json();
      assert.equal(impRes.insertedCount, 1);

      // Update agent metadata
      const metaRes = await (
        await fetch(`${base}/api/agents/custom-agent`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ displayName: 'My Custom Bot', includeInExport: true, category: 'api-agent' }),
        })
      ).json();
      assert.equal(metaRes.display_name, 'My Custom Bot');

      // Dashboard + export + backup
      const dash = await (await fetch(`${base}/api/dashboard`)).json();
      assert.equal(dash.stats.summary.totalTokens, 3100);
      assert.equal(dash.importBatches.length, 1);

      const expRes = await (await fetch(`${base}/api/export`, { method: 'POST' })).json();
      assert.ok(fs.existsSync(expRes.outPath));

      const bkpRes = await (await fetch(`${base}/api/backup`, { method: 'POST' })).json();
      assert.ok(fs.existsSync(bkpRes.backupPath));

      // Rollback batch
      const rbRes = await (
        await fetch(`${base}/api/import/${impRes.batchId}/rollback`, { method: 'POST' })
      ).json();
      assert.equal(rbRes.deletedCount, 1);
    } finally {
      if (srv) await srv.stop();
      if (ledger) ledger.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('CLI executes import, status, export, backup, and rollback cleanly', () => {
    const dir = makeTmpDir();
    try {
      const dbPath = path.join(dir, 'cli.db');
      const csvPath = path.join(dir, 'sample.csv');
      const outJson = path.join(dir, 'stats.json');
      const outBak = path.join(dir, 'bak.db');
      fs.writeFileSync(csvPath, 'date,agent,model,input_tokens,output_tokens\n2026-12-18,my-cli-bot,gpt-5,700,300\n', 'utf8');

      const env = { ...process.env, TOKEN_LEDGER_DB: dbPath };
      const cli = path.join(PROJECT_ROOT, 'bin', 'token-ledger.mjs');

      const impOut = execFileSync(process.execPath, [cli, 'import', csvPath, '--format', 'csv'], { env, encoding: 'utf8' });
      const batchMatch = impOut.match(/batch_[0-9_a-f]+/);
      assert.ok(batchMatch, `expected batch id in output: ${impOut}`);

      const statusOut = execFileSync(process.execPath, [cli, 'status'], { env, encoding: 'utf8' });
      assert.ok(statusOut.includes('my-cli-bot'));
      assert.ok(statusOut.includes('1,000') || statusOut.includes('1000'));

      execFileSync(process.execPath, [cli, 'export', '--out', outJson], { env, encoding: 'utf8' });
      const snap = JSON.parse(fs.readFileSync(outJson, 'utf8'));
      assert.equal(snap.summary.totalTokens, 1000);

      execFileSync(process.execPath, [cli, 'backup', '--out', outBak], { env, encoding: 'utf8' });
      assert.ok(fs.existsSync(outBak));

      execFileSync(process.execPath, [cli, 'rollback', batchMatch[0]], { env, encoding: 'utf8' });
      execFileSync(process.execPath, [cli, 'export', '--out', outJson], { env, encoding: 'utf8' });
      const snapAfter = JSON.parse(fs.readFileSync(outJson, 'utf8'));
      assert.equal(snapAfter.summary.totalTokens, 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
