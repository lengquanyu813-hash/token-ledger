#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { getCustomPricingPath, loadConfig, loadPricing } from '../src/core/config.mjs';
import { openLedgerDb } from '../src/core/db.mjs';
import { runSync } from '../src/collectors/registry.mjs';
import { buildStatsSnapshot, writeStatsSnapshot } from '../src/core/exporter.mjs';
import { parseImportPayload, importRecords, rollbackImportBatch } from '../src/core/importer.mjs';
import { createLocalServer } from '../src/server/app.mjs';
import { createProxyServer } from '../src/server/proxy.mjs';

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function printHelp() {
  console.log(`Token Ledger CLI

Usage:
  token-ledger sync [--force] [--only claude-code,codex] [--out <stats.json>]
  token-ledger serve [--port 4789] [--with-proxy]
  token-ledger proxy [--port 4790]
  token-ledger export [--out <stats.json>]
  token-ledger import <file> [--format auto|csv|json|ccusage] [--strategy skip-overlap|replace-range]
  token-ledger rollback <batchId>
  token-ledger backup [--out <backup.db>]
  token-ledger recalc-costs [--out <stats.json>]
  token-ledger status
`);
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
    printHelp();
    return;
  }

  const { values, positionals } = parseArgs({
    args: args.slice(1),
    allowPositionals: true,
    options: {
      force: { type: 'boolean', default: false },
      only: { type: 'string' },
      out: { type: 'string' },
      port: { type: 'string' },
      format: { type: 'string', default: 'auto' },
      strategy: { type: 'string', default: 'skip-overlap' },
      'with-proxy': { type: 'boolean', default: false },
    },
  });

  const config = loadConfig();
  const pricing = loadPricing(undefined, getCustomPricingPath(config.dbPath));
  const ledger = openLedgerDb(config.dbPath);

  try {
    if (cmd === 'recalc-costs') {
      const r = ledger.recalculateCosts(pricing);
      const exp = writeStatsSnapshot(ledger, config, values.out || config.exportPath);
      console.log(`Recalculated costs: scanned=${r.totalScanned}, updated=${r.updated}; exported -> ${exp.outPath}`);
      ledger.close();
      return;
    }
    if (cmd === 'sync') {
      const only = values.only ? values.only.split(',').map((s) => s.trim()).filter(Boolean) : null;
      const summary = await runSync({ db: ledger, config, pricing, only, force: values.force });
      if (summary.status !== 'ok') {
        console.error('Sync incomplete, snapshot unchanged:', summary.status,
          summary.results.filter(r => r.status !== 'ok').map(r => r.collector).join(', '));
        process.exitCode = 2;
        ledger.close();
        return;
      }
      const exp = writeStatsSnapshot(ledger, config, values.out || config.exportPath);
      console.log(`Synced at ${summary.syncedAt}`);
      for (const r of summary.results) {
        const extra = r.errorMessage ? ` ERROR: ${r.errorMessage}` : '';
        console.log(
          `  - ${r.collector}: status=${r.status}, scanned=${r.filesScanned}, skipped=${r.filesSkipped}, upserted=${r.eventsUpserted}, +tokens=${fmtNum(r.tokensAdded)}${extra}`
        );
      }
      console.log(`Total added: +${fmtNum(summary.totalTokensAdded)} tokens`);
      console.log(`Exported snapshot: ${exp.outPath} (grand total: ${fmtNum(exp.snapshot.summary.totalTokens)} tokens)`);
      ledger.close();
      return;
    }

    if (cmd === 'export') {
      const exp = writeStatsSnapshot(ledger, config, values.out || config.exportPath);
      console.log(`Exported ${fmtNum(exp.snapshot.summary.totalTokens)} tokens across ${exp.snapshot.agents.length} agent(s) -> ${exp.outPath}`);
      ledger.close();
      return;
    }

    if (cmd === 'import') {
      const filePath = positionals[0];
      if (!filePath) {
        console.error('Usage: token-ledger import <file> [--format auto|csv|json|ccusage] [--strategy skip-overlap|replace-range]');
        process.exitCode = 1;
        ledger.close();
        return;
      }
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = parseImportPayload(raw, values.format);
      const res = importRecords(ledger, parsed.records, {
        format: parsed.format,
        strategy: values.strategy,
        fileName: path.basename(filePath),
        pricing,
        timezone: config.timezone,
      });
      console.log(
        `Imported batch ${res.batchId} (${res.format}, ${res.strategy}): inserted=${res.insertedCount}, skipped=${res.skippedCount}, superseded=${res.supersededCount}, +tokens=${fmtNum(res.tokensAdded)}`
      );
      ledger.close();
      return;
    }

    if (cmd === 'rollback') {
      const batchId = positionals[0];
      if (!batchId) {
        console.error('Usage: token-ledger rollback <batchId>');
        process.exitCode = 1;
        ledger.close();
        return;
      }
      const rb = rollbackImportBatch(ledger, batchId);
      console.log(`Rolled back ${rb.batchId}: deleted=${rb.deletedCount}, restored=${rb.restoredCount}`);
      ledger.close();
      return;
    }

    if (cmd === 'backup') {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const dest = values.out || path.join(path.dirname(config.dbPath), 'backups', `token-ledger-${stamp}.db`);
      const outPath = ledger.safeBackupDb(dest);
      console.log(`Backup written safely to: ${outPath}`);
      ledger.close();
      return;
    }

    if (cmd === 'status') {
      const snap = buildStatsSnapshot(ledger, config, { includeHidden: true });
      console.log(`Token Ledger Status (${config.dbPath})`);
      console.log(`Grand Total: ${fmtNum(snap.summary.totalTokens)} tokens (${fmtNum(snap.summary.totalEvents)} events, ${snap.summary.activeDays} active days)`);
      console.log(
        `  Input: ${fmtNum(snap.summary.inputTokens)} | Cache Read: ${fmtNum(snap.summary.cacheReadTokens)} | Cache Write: ${fmtNum(snap.summary.cacheWriteTokens)} | Output: ${fmtNum(snap.summary.outputTokens)} | Reasoning: ${fmtNum(snap.summary.reasoningTokens)}`
      );
      if (snap.agents.length > 0) {
        console.log('\nBy Agent:');
        for (const a of snap.agents) {
          const pct = snap.summary.totalTokens > 0 ? ((a.totalTokens / snap.summary.totalTokens) * 100).toFixed(1) : '0.0';
          console.log(`  - ${a.name} (${a.id}): ${fmtNum(a.totalTokens)} tokens (${pct}%) [${a.events} events]`);
        }
      } else {
        console.log('\nNo events recorded yet. Run `npm run sync` to collect local agent logs.');
      }
      ledger.close();
      return;
    }

    if (cmd === 'serve') {
      const srv = createLocalServer({ db: ledger, config, pricing });
      const port = values.port ? Number(values.port) : config.server.port;
      const addr = await srv.start(port);
      console.log(`Token Ledger UI & API running at http://${addr.host}:${addr.port}`);

      let proxy = null;
      if (values['with-proxy']) {
        proxy = createProxyServer({ db: ledger, config, pricing });
        const pAddr = await proxy.start(config.proxy.port);
        console.log(`Token Ledger API Proxy running at http://${pAddr.host}:${pAddr.port}`);
      }

      const shutdown = async () => {
        if (proxy) await proxy.stop();
        await srv.stop();
        ledger.close();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
      return;
    }

    if (cmd === 'proxy') {
      const proxy = createProxyServer({ db: ledger, config, pricing });
      const port = values.port ? Number(values.port) : config.proxy.port;
      const addr = await proxy.start(port);
      console.log(`Token Ledger API Proxy running at http://${addr.host}:${addr.port}`);
      const shutdown = async () => {
        await proxy.stop();
        ledger.close();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
      return;
    }

    console.error(`Unknown command: ${cmd}`);
    printHelp();
    process.exitCode = 1;
    ledger.close();
  } catch (err) {
    console.error(err?.message || err);
    process.exitCode = 1;
    try { ledger.close(); } catch {}
  }
}

main();
