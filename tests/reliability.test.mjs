import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {openLedgerDb} from '../src/core/db.mjs';
import {parseImportPayload, importRecords, rollbackImportBatch} from '../src/core/importer.mjs';
import {buildStatsSnapshot} from '../src/core/exporter.mjs';
import {dailyBackup, verifyDatabase} from '../src/core/backup.mjs';
import {annotate,privateInsights} from '../src/core/private-insights.mjs';
import {runSync} from '../src/collectors/registry.mjs';
import {spawnSync} from 'node:child_process';

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ledger-v2-'));
  const ledger = openLedgerDb(path.join(dir,'test.db'));
  t.after(()=>{ledger.close();fs.rmSync(dir,{recursive:true,force:true})});
  return ledger;
}
const date='2026-02-01';
const total=db=>buildStatsSnapshot(db,{}).summary.totalTokens;
const records=inputTokens=>parseImportPayload(JSON.stringify({daily:[{date,agent:'test',inputTokens,modelsUsed:['m']}]})).records;
const replace={strategy:'replace-range'};
const event={agent:'test',agent_display_name:'Test',local_date:date,occurred_at:date+'T08:00:00Z',
  input_tokens:100,model:'unknown',session_hash:'1234567890abcdef'};

test('replacement preserves versions, rejects partial conflicts and enforces rollback order',t=>{
  const db=setup(t);
  const a=importRecords(db,records(100),replace);
  const b=importRecords(db,records(120),replace);
  assert.equal(total(db),120);
  assert.throws(()=>importRecords(db,[...records(10),...records(11)],replace));
  assert.equal(total(db),120);
  assert.throws(()=>importRecords(db,[...records(10),...records(0)],replace));
  assert.equal(total(db),120);
  assert.throws(()=>rollbackImportBatch(db,a.batchId));
  rollbackImportBatch(db,b.batchId);
  assert.equal(total(db),100);
  rollbackImportBatch(db,a.batchId);
  assert.equal(total(db),0);
});
test('both API sources follow same overlap rules and restore on rollback',t=>{
  const db=setup(t);
  db.upsertEvents(['api-ingest','api-proxy'].map(source=>({...event,event_key:source,source})));
  assert.equal(importRecords(db,records(30)).skippedCount,1);
  const batch=importRecords(db,records(30),replace);
  assert.equal(total(db),30);
  rollbackImportBatch(db,batch.batchId);
  assert.equal(total(db),200);
});
test('verified daily and weekly rotation leaves manual backups alone',t=>{
  const db=setup(t);
  importRecords(db,records(100));
  for(let i=0;i<39;i++) dailyBackup(db,{},new Date(Date.UTC(2026,0,i+1)));
  const dir=db.dbPath+'.backups';
  fs.writeFileSync(path.join(dir,'manual.db'),'preserve');
  dailyBackup(db,{},new Date(Date.UTC(2026,2,1)));
  assert.equal(fs.readFileSync(path.join(dir,'manual.db'),'utf8'),'preserve');
  const files=fs.readdirSync(dir).filter(f=>f!=='manual.db');
  for(const prefix of ['daily','weekly']) assert.equal(files.filter(n=>n.startsWith(prefix)).length,prefix==='daily'?7:4);
  for(const file of files) assert.equal(verifyDatabase(path.join(dir,file)).tokens,100);
});
test('private project and model labels do not mutate usage or export',t=>{
  const db=setup(t);
  db.upsertEvents(['one','two'].map(agent=>({...event,agent,session_hash:agent==='one'?event.session_hash:'fedcba0987654321',event_key:agent,source:'local-log'})));
  const original=db.db.prepare('select * from usage_events').all();
  const data=privateInsights(db,{},{});
  for(const s of data.sessions) annotate(db,{key:s.key,value:'private-name'});
  annotate(db,{key:data.unknown[0].key,value:'private-model'});
  const updated=privateInsights(db,{},{models:{'private-model':{input:1}}});
  assert.equal(updated.unknown[0].cost,0.0001);
  assert.ok(updated.sessions.every(s=>s.label==='private-name'));
  assert.ok(!JSON.stringify(buildStatsSnapshot(db,{})).includes('private-'));
  assert.deepEqual(db.db.prepare('select * from usage_events').all(),original);
});
test('partial and failed sync keep prior snapshot and do not create successful backups',async t=>{
  const db=setup(t);
  const collectors=[{id:'bad',collect(){throw Error('unavailable')}},{id:'good',collect(){return {status:'ok'}}}];
  assert.equal((await runSync({db,config:{},collectors})).status,'partial');
  assert.equal((await runSync({db,config:{},collectors,only:['bad']})).status,'error');
  const out=db.dbPath+'.json';
  fs.writeFileSync(out,'previous');
  const run=spawnSync(process.execPath,['bin/token-ledger.mjs','sync','--only','missing','--out',out],
    {env:{...process.env,TOKEN_LEDGER_DB:db.dbPath}});
  assert.equal(run.status,2);
  assert.equal(fs.readFileSync(out,'utf8'),'previous');
  assert.ok(!fs.existsSync(db.dbPath+'.backups'));
});
