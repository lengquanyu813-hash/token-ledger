import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';

const root = path.dirname(import.meta.dirname);
const target = 'public-data/stats.json';
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' };
const skip = reason => {
  console.log('Skipped snapshot publish: ' + reason);
  return 10;
};

function execute(cmd, args, extra = {}) {
  const result = spawnSync(cmd, args, {
    cwd: root, windowsHide: true, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...extra,
  });
  // Never persist remote URLs, credentials, file paths or arbitrary Git output in sync.log.
  if (result.status !== 0) throw new Error(cmd === 'git' ? 'git ' + args[0] : 'export');
  return result.stdout.trim();
}

const git = (...args) => execute('git', args);
const cleanMain = () => git('branch', '--show-current') === 'main' &&
  !git('status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none');

function content(text) {
  const { generatedAt, ...data } = JSON.parse(text);
  if (typeof generatedAt !== 'string' || new Date(generatedAt).toISOString() !== generatedAt)
    throw new Error('invalid timestamp');
  if (data.schemaVersion !== 1 || !Number.isSafeInteger(data.summary?.totalTokens) ||
      !['agents', 'models', 'daily', 'dailyByAgentModel'].every(key => Array.isArray(data[key]))) {
    throw new Error('snapshot validation');
  }
  return data;
}

// Only numeric changes, calendar dates and previously public labels can be published unattended.
function checkPrivacy(data, previous) {
  const labels = new Set();
  const keys = new Set();
  function check(value, field, learn) {
    if (value === null || typeof value === 'number') return;
    if (Array.isArray(value)) {
      for (const item of value) check(item, field, learn);
    } else if (typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        const id = field + ':' + key;
        if (learn) keys.add(id);
        else if (!keys.has(id)) throw new Error('new public field requires review');
        check(item, key, learn);
      }
    } else if (typeof value === 'string') {
      if (['date','firstDate','lastDate'].includes(field) && /^\d{4}-\d{2}-\d{2}$/.test(value)) return;
      const id = field + ':' + value;
      if (learn) labels.add(id);
      else if (!labels.has(id)) throw new Error('new public label requires review');
    } else throw new Error('invalid public value');
  }
  check(previous, '', true);
  check(data, '', false);
}

function publish(tmp) {
  if (env.GIT_INDEX_FILE || env.GIT_DIR || env.GIT_WORK_TREE) return skip('custom Git context');
  if (!cleanMain()) return skip('requires a clean main checkout');
  const head = git('rev-parse', 'HEAD');
  const destination = git('remote', 'get-url', '--push', '--all', 'origin');
  if (!destination || destination.includes('\n') || destination !== git('remote', 'get-url', 'origin')) {
    return skip('ambiguous remote destination');
  }
  git('fetch', '--no-tags', 'origin', 'refs/heads/main:refs/remotes/origin/main');
  const base = git('rev-parse', 'refs/remotes/origin/main');
  if (git('rev-list', '--count', base + '..' + head) !== '0') return skip('unpublished local commits');
  const file = path.join(tmp, 'stats.json');
  execute(process.execPath, ['bin/token-ledger.mjs', 'export', '--out', file]);
  const input = fs.readFileSync(file);
  const data = content(input);
  if (!git('ls-tree', '--name-only', base, '--', target)) throw new Error('missing approved snapshot');
  const previous = content(git('show', base + ':' + target));
  checkPrivacy(data, previous);
  if (isDeepStrictEqual(data, previous)) return skip('unchanged statistics');

  // Base the commit on the fetched remote, using a disposable index, never the user's staging area.
  const indexGit = (...args) => execute('git', args, { env: { ...env, GIT_INDEX_FILE: path.join(tmp, 'index') } });
  indexGit('read-tree', base);
  const blob = execute('git', ['hash-object', '-w', '--stdin'], { input });
  indexGit('update-index', '--add', '--cacheinfo', '100644,' + blob + ',' + target);
  const tree = indexGit('write-tree');
  if (git('diff', '--no-renames', '--name-only', base, tree) !== target) throw new Error('unexpected changes');
  const identity = { ...env };
  for (const role of ['AUTHOR', 'COMMITTER']) {
    identity['GIT_' + role + '_NAME'] = 'Token Ledger';
    identity['GIT_' + role + '_EMAIL'] = 'token-ledger@users.noreply.github.com';
  }
  const commit = execute('git', ['commit-tree', tree, '-p', base, '-m', 'chore(data): update sanitized token stats snapshot'], {env:identity});
  if (!cleanMain() || git('rev-parse', 'HEAD') !== head) return skip('checkout changed during export');
  git('push', '--no-follow-tags', 'origin', commit + ':refs/heads/main');
  console.log('Published sanitized snapshot.');
  if (base === head && cleanMain() && git('rev-parse', 'HEAD') === head) {
    git('merge', '--ff-only', commit);
  }
  return 0;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'token-ledger-publish-'));
try {
  process.exitCode = publish(tmp);
} catch (err) {
  console.error('Snapshot publishing failed at ' + (err instanceof SyntaxError ? 'JSON parsing' : err instanceof RangeError ? 'timestamp' : err.message));
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
