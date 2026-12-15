import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
const key='a'.repeat(64),admin='b'.repeat(64);
async function start(path){const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url),env:{...process.env,GARDAPAY_SHOPEEPAY_API_ORIGIN:'',GARDAPAY_SHOPEEPAY_API_KEY:'',GARDAPAY_SHOPEEPAY_ACCESS_ID:'',GARDAPAY_SHOPEEPAY_ACCESS_SECRET:'',GARDAPAY_SHOPEEPAY_FIXTURE_ORIGIN:'',GARDAPAY_API_KEY:key,GARDAPAY_ADMIN_KEY:admin,HOST:'127.0.0.1',PORT:'0',DATABASE_PATH:path,PUBLIC_ORIGIN:'https://pay.example.com',GARDAPAY_WEBHOOK_URL:'',GARDAPAY_WEBHOOK_SECRET:''},stdio:['ignore','pipe','pipe']});const base=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{child.kill();reject(Error('startup timeout'));},5000);child.stdout.on('data',d=>{const m=String(d).match(/127\.0\.0\.1:(\d+)/);if(m){clearTimeout(timer);resolve('http://127.0.0.1:'+m[1]);}});child.once('exit',code=>{clearTimeout(timer);reject(Error('server exited '+code));});});return {base,async stop(){if(child.exitCode!==null)return;child.kill('SIGTERM');await once(child,'exit');}};}
test('auth, invoice idempotency, simulation, expiry, aggregate and persistence',async()=>{const dir=await mkdtemp(join(tmpdir(),'gardapay-')),path=join(dir,'test.sqlite');let s=await start(path);try{
let session='',sessionBase='';const call=async(p,k,method='GET',body)=>{if(k===admin&&p.startsWith('/v1/admin/')&&sessionBase!==s.base){const login=await fetch(s.base+'/v1/admin/login',{method:'POST',headers:{Origin:'https://pay.example.com','X-GardaPay-Admin':'1','Content-Type':'application/json'},body:JSON.stringify({key:admin})});assert.equal(login.status,200);session=login.headers.get('set-cookie').split(';')[0];sessionBase=s.base;}const r=await fetch(s.base+p,{method,headers:{...(k===admin&&p.startsWith('/v1/admin/')?{Cookie:session,Origin:'https://pay.example.com','X-GardaPay-Admin':'1'}:k?{'X-API-Key':k}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};};
assert.equal((await call('/health')).data.service,'gardapay');
assert.equal((await call('/v1/invoices',null,'POST',{reference:'a',amount:20000})).status,401);
assert.equal((await call('/v1/invoices',admin,'POST',{reference:'a',amount:20000})).status,401);
assert.equal((await call('/v1/invoices',key,'POST',{reference:'a',amount:0})).status,400);
const first=await call('/v1/invoices',key,'POST',{reference:'a',amount:20000});assert.equal(first.status,201);const id=first.data.id;assert.equal(first.data.status,'pending');assert.equal(first.data.checkout_url,'https://pay.example.com/checkout/'+id);
const dup=await call('/v1/invoices',key,'POST',{reference:'a',amount:20000});assert.equal(dup.status,200);assert.equal(dup.data.id,id);assert.equal((await call('/v1/invoices',key,'POST',{reference:'a',amount:20001})).status,409);
const pub=await call('/public/invoices/'+id);assert.equal(pub.data.reference,undefined);assert.equal(pub.data.transaction,undefined);assert.equal((await call('/v1/admin/invoices',key)).status,401);
const url='/v1/admin/invoices/'+id+'/simulate';assert.equal((await call(url,key,'POST')).status,403);const paid=await call(url,admin,'POST');assert.equal(paid.data.status,'paid');const again=await call(url,admin,'POST');assert.equal(again.data.transaction.transactionId,paid.data.transaction.transactionId);
assert.equal((await call('/v1/invoices/'+id,key)).data.status,'paid');assert.equal((await call('/public/invoices/'+id)).data.transaction,undefined);
const exp=await call('/v1/invoices',key,'POST',{reference:'b',amount:20000});const db=new DatabaseSync(path);db.prepare('UPDATE invoices SET expires_at=? WHERE id=?').run(Date.now()-1000,exp.data.id);db.close();
assert.equal((await call('/v1/admin/invoices/'+exp.data.id+'/simulate',admin,'POST')).status,409);assert.equal((await call('/v1/invoices/'+exp.data.id,key)).data.status,'expired');
const summary=(await call('/v1/admin/invoices',admin)).data.summary;assert.equal(summary.invoices,2);assert.equal(summary.paid,1);assert.equal(summary.paid_amount,20000);assert.equal(summary.expired,1);
await s.stop();s=await start(path);assert.equal((await call('/v1/invoices/'+id,key)).data.transaction.transactionId,paid.data.transaction.transactionId);for(const p of ['/','/admin','/docs','/checkout/'+id,'/app.js','/style.css'])assert.equal((await fetch(s.base+p)).status,200);
}finally{await s.stop();await rm(dir,{recursive:true,force:true});}});
