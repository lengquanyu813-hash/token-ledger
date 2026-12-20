import fs from 'node:fs';
import path from 'node:path';
import { sha256Short } from './normalize.mjs';
import { withReadOnlySqliteCopy } from './db.mjs';
import { estimateCostUsd } from './config.mjs';

// Labels are local annotations. Neither usage_events nor the public exporter reads them.
function readLabels(ledger) {
  const file = ledger.dbPath + '.labels.json';
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

export function annotate(ledger, {key, value}) {
  if (!/^(project-[a-f0-9]{16}|model-\d+)$/.test(key) || typeof value !== 'string' || value.length > 80)
    throw new Error('无效的本地标签');
  const labels = readLabels(ledger);
  if (value.trim()) labels[key] = value.trim();
  else delete labels[key];
  const dest = ledger.dbPath + '.labels.json';
  const tmp = dest + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(labels), 'utf8');
    fs.renameSync(tmp, dest);
  } finally {
    fs.rmSync(tmp, {force:true});
  }
}

function projectNames(ledger, config) {
  const names = new Map();
  const codex = config.collectors?.codex?.codexDir;
  const state = codex && path.join(codex, 'state_5.sqlite');
  if (state && fs.existsSync(state)) {
    try {
      withReadOnlySqliteCopy(state, db => {
        for (const row of db.prepare('SELECT id,cwd FROM threads WHERE cwd IS NOT NULL').all())
          names.set(sha256Short('codex:' + row.id), path.win32.basename(row.cwd));
      });
    } catch { /* Missing thread metadata leaves sessions unassigned. */ }
  }
  const files = ledger.db.prepare("SELECT file_path FROM file_checkpoints WHERE collector = 'claude-code'").all();
  for (const {file_path:file} of files) {
    const id = path.basename(file, '.jsonl');
    if (!/^[\da-f-]{36}$/i.test(id)) continue;
    let fd;
    try {
      fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(32768);
      const size = fs.readSync(fd, buf, 0, buf.length, 0);
      for (const line of buf.toString('utf8', 0, size).split('\n')) {
        if (!line.includes('"cwd"')) continue;
        const row = JSON.parse(line);
        if (row.cwd && row.sessionId === id) {
          names.set(sha256Short('claude:' + id), path.win32.basename(row.cwd));
          break;
        }
      }
    } catch { /* Archived or incomplete log. */ }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  }
  return names;
}

export function privateInsights(ledger, config, pricing) {
  const names = projectNames(ledger, config);
  const labels = readLabels(ledger);
  const sessions = ledger.db.prepare(`
    SELECT agent, session_hash AS hash, max(local_date) AS date, count(*) AS events,
      sum(total_tokens) AS tokens, sum(output_tokens) AS output
    FROM usage_events WHERE superseded_by_batch_id IS NULL
    GROUP BY agent, session_hash ORDER BY tokens DESC
  `).all().map(({hash, ...row}) => ({
    ...row, key: hash ? 'project-' + hash : '', auto: names.get(hash) || '',
    label: hash ? labels['project-' + hash] || '' : ''
  }));
  const unknown = ledger.db.prepare(`SELECT id,agent,local_date,provider,total_tokens,input_tokens,
    cache_read_tokens,cache_write_tokens,output_tokens,occurred_at FROM usage_events
    WHERE superseded_by_batch_id IS NULL AND model='unknown' ORDER BY id DESC`).all().map(row => {
      const key = 'model-' + row.id;
      const label = labels[key] || '';
      return {key, label, agent:row.agent, date:row.local_date, tokens:row.total_tokens,
        cost: estimateCostUsd(label, row, pricing, row.occurred_at,
          {provider: row.provider === 'unknown' ? undefined : row.provider})};
    });
  const health = ledger.db.prepare("SELECT collector, MAX(finished_at) AS lastOk FROM sync_runs WHERE status='ok' GROUP BY collector").all();
  // Imported day totals have synthetic timestamps. Exclude them from hourly habits.
  const hours = Array(24).fill(0);
  const clock = new Intl.DateTimeFormat('en-GB', {hour:'2-digit',hourCycle:'h23',timeZone:config.timezone || 'Asia/Shanghai'});
  for (const row of ledger.db.prepare(`SELECT occurred_at,total_tokens FROM usage_events
      WHERE superseded_by_batch_id IS NULL AND source IN ('local-log','api-proxy','api-ingest')`).iterate()) {
    const time = Date.parse(row.occurred_at);
    if (Number.isFinite(time)) hours[Number(clock.format(time))] += row.total_tokens;
  }
  return {sessions, unknown, health, hours};
}
