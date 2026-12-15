import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,existsSync,statSync,unlinkSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
process.umask(0o077);
const source=resolve(process.env.DATABASE_PATH||'./data/gateway.sqlite');
if(!existsSync(source)||!statSync(source).isFile())throw Error('Database not found');
const folder=join(dirname(source),'backups');mkdirSync(folder,{recursive:true,mode:0o700});
const dest=join(folder,'gardapay-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8)+'.sqlite');
const db=new DatabaseSync(source,{readOnly:true});let verified=false;
try{
 db.exec('PRAGMA busy_timeout=5000');
 db.prepare('VACUUM INTO ?').run(dest);
 const check=new DatabaseSync(dest,{readOnly:true});
 try{if(check.prepare('PRAGMA integrity_check').all().some(r=>r.integrity_check!=='ok'))throw Error('Backup integrity check failed');verified=true;}finally{check.close();}
 console.log('Verified SQLite backup: '+dest);
}catch(e){if(!verified&&existsSync(dest))unlinkSync(dest);throw e;}finally{db.close();}
