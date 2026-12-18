import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, PROJECT_ROOT } from '../src/core/config.mjs';
import { openLedgerDb } from '../src/core/db.mjs';
import { writeStatsSnapshot } from '../src/core/exporter.mjs';

const config = loadConfig();
const viteBin = path.join(PROJECT_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

execFileSync(process.execPath, [viteBin, 'build', '--config', 'web/vite.config.ts'], {
  cwd: PROJECT_ROOT,
  stdio: 'inherit',
  env: { ...process.env, VITE_STATIC_MODE: 'true' },
});

const outStaticStats = path.join(PROJECT_ROOT, 'dist-static', 'stats.json');
if (fs.existsSync(config.dbPath)) {
  const ledger = openLedgerDb(config.dbPath);
  try {
    writeStatsSnapshot(ledger, config, config.exportPath);
    fs.copyFileSync(config.exportPath, outStaticStats);
  } finally {
    ledger.close();
  }
} else if (fs.existsSync(config.exportPath)) {
  fs.copyFileSync(config.exportPath, outStaticStats);
} else {
  const ledger = openLedgerDb(config.dbPath);
  try {
    writeStatsSnapshot(ledger, config, outStaticStats);
  } finally {
    ledger.close();
  }
}

console.log(`Static personal-website bundle ready at: ${path.join(PROJECT_ROOT, 'dist-static')}`);
