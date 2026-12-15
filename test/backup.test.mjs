import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('backup captures committed WAL data and verifies integrity',()=>{
 const dir=mkdtempSync(join(tmpdir(),'garda-backup-')),path=join(dir,'gateway.sqlite');
 const db=new DatabaseSync(path);
 try{
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE example(value TEXT); INSERT INTO example VALUES ('committed');");
  const r=spawnSync(process.execPath,['scripts/backup.mjs'],{cwd:new URL('..',import.meta.url),env:{...process.env,DATABASE_PATH:path},encoding:'utf8',timeout:15000});
  assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/Verified SQLite backup/);
  const files=readdirSync(join(dir,'backups'));assert.equal(files.length,1);
  const copy=new DatabaseSync(join(dir,'backups',files[0]),{readOnly:true});
  try{assert.equal(copy.prepare('SELECT value FROM example').get().value,'committed');assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check,'ok');}finally{copy.close();}
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
