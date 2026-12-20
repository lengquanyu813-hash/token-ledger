import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger test publish-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cwd = path.join(dir, 'repo');
  const remote = path.join(dir, 'remote.git');
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('GIT_'))),
    GIT_CONFIG_GLOBAL: path.join(dir,'empty.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file',
  };
  const run = (cmd, args, extra = {}) => spawnSync(cmd, args, {
    cwd, env: { ...env, ...extra }, encoding: 'utf8', windowsHide: true,
  });
  const git = (...args) => {
    const r = run('git',args);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const write = (file, data) => fs.writeFileSync(path.join(cwd,file), data);
  for (const part of ['bin','scripts','public-data']) fs.mkdirSync(path.join(cwd,part), { recursive:true });
  for (const file of ['publish-snapshot.mjs','run-sync.ps1']) {
    fs.copyFileSync(path.join(import.meta.dirname,'../scripts',file),path.join(cwd,'scripts',file));
  }
  write('.gitignore','data/\n');
  write('bin/token-ledger.mjs', [
    "import fs from 'node:fs';",
    "if (process.argv[2] === 'sync') process.exit(Number(process.env.FAIL_SYNC || 0));",
    "if (process.env.FAIL_EXPORT) process.exit(3);",
    "fs.writeFileSync(process.argv.at(-1), JSON.stringify({schemaVersion:1, generatedAt:new Date().toISOString(),",
    "summary:{totalTokens:Number(process.env.COUNT)}, agents:[], models:process.env.PRIVATE ? [{model:process.env.PRIVATE}] : [], daily:[], dailyByAgentModel:[]}));",
  ].join('\n'));
  write('public-data/stats.json',JSON.stringify({schemaVersion:1,generatedAt:new Date().toISOString(),
    summary:{totalTokens:0},agents:[],models:[{model:'known'}],daily:[],dailyByAgentModel:[]}));
  git('init','-b','main');
  git('init','--bare','-b','main',remote);
  git('config','user.name','Test');
  git('config','user.email','test@example.invalid');
  git('add','.');
  git('commit','-m','initial');
  git('remote','add','origin',remote);
  git('push','origin','main');
  const upstream = () => git('--git-dir',remote,'rev-parse','refs/heads/main');
  return { run, cwd, git, write, upstream };
}

test('publisher isolates the snapshot and never pushes local edits, branch changes or only a timestamp', t => {
  const { run, git, write, upstream } = fixture(t);
  const publish = (expected, extra = {}) => {
    const r = run(process.execPath, ['scripts/publish-snapshot.mjs'], { COUNT:'123', ...extra });
    assert.equal(r.status, expected, r.stderr + r.stdout);
  };
  const initial = upstream();
  publish(1, { PRIVATE:'private-name' });
  assert.equal(upstream(),initial);
  publish(0);
  assert.match(git('log','-1','--format=%ae %ce'), /@users\.noreply\.github\.com .*@users\.noreply\.github\.com$/);
  const snapshot = upstream();
  assert.notEqual(snapshot, initial);
  assert.equal(git('rev-parse','HEAD'), snapshot);
  assert.equal(git('diff','--name-only',initial,snapshot),'public-data/stats.json');
  assert.equal(git('status','--porcelain'),'');
  publish(10);
  publish(1, { FAIL_EXPORT:'1' });
  git('switch','-c','other');
  publish(10, { COUNT:'456' });
  git('switch','main');
  write('local.txt','not for publishing');
  git('add','local.txt');
  publish(10, { COUNT:'456' });
  assert.equal(git('diff','--cached','--name-only'),'local.txt');
  git('commit','-m','local only');
  publish(10, { COUNT:'456' });
  assert.equal(upstream(),snapshot);
});

test('PowerShell runner blocks partial sync and propagates export failure before cooldown', {
  skip: process.platform !== 'win32',
}, t => {
  const { run, cwd, upstream } = fixture(t);
  const trigger = extra => run('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
    '-File','scripts/run-sync.ps1','-GitPublish'], {COUNT:'200', ...extra});
  const last = path.join(cwd,'data','last-git-publish.txt');
  const initial = upstream();
  assert.equal(trigger({ FAIL_SYNC:'2' }).status,2);
  assert.equal(trigger({ FAIL_EXPORT:'1' }).status,1);
  assert.equal(fs.existsSync(last),false);
  assert.equal(upstream(),initial);
  const result = trigger({});
  assert.equal(result.status,0,result.stderr);
  assert.equal(fs.existsSync(last),true);
  assert.notEqual(upstream(),initial);
});
