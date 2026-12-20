import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { toLocalDate } from './normalize.mjs';

export function verifyDatabase(file) {
  const copy = new DatabaseSync(file, { readOnly: true });
  try {
    if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') {
      throw new Error('Backup integrity check failed');
    }
    return copy.prepare('SELECT COUNT(*) AS records, SUM(total_tokens) AS tokens FROM usage_events').get();
  } finally {
    copy.close();
  }
}

export function dailyBackup(ledger, config, now = new Date()) {
  if (!ledger.dbPath || ledger.dbPath === ':memory:' || config.autoBackup === false) return;
  const dir = ledger.dbPath + '.backups';
  const date = toLocalDate(now, config.timezone);
  const day = new Date(date + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  const week = day.toISOString().slice(0, 10);
  fs.mkdirSync(dir, { recursive: true });
  const daily = path.join(dir, 'daily-' + date + '.db');
  const weekly = path.join(dir, 'weekly-' + week + '.db');
  if (fs.existsSync(daily) && fs.existsSync(weekly)) return;
  for (const target of [daily, weekly]) {
    if (fs.existsSync(target)) continue;
    const tmp = target + '.' + process.pid + '.tmp';
    try {
      if (target === daily) ledger.safeBackupDb(tmp);
      else fs.copyFileSync(daily, tmp);
      verifyDatabase(tmp);
      fs.renameSync(tmp, target);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  for (const [prefix, keep] of [['daily-', 7], ['weekly-', 4]]) {
    const files = fs.readdirSync(dir).filter(name => name.startsWith(prefix)
      && /^(daily|weekly)-\d{4}-\d{2}-\d{2}\.db$/.test(name)).sort().reverse();
    for (const name of files.slice(keep)) fs.unlinkSync(path.join(dir, name));
  }
}
