import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHmac} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
const api='a'.repeat(64),admin='b'.repeat(64),secret='c'.repeat(64);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms=24000){const end=Date.now()+ms;while(Date.now()<end){const value=await fn();if(value)return value;await pause(200);}throw Error('Timed out waiting for webhook');}
async function start(db,url){
 const c=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url),env:{...process.env,GARDAPAY_SHOPEEPAY_API_ORIGIN:'',GARDAPAY_SHOPEEPAY_API_KEY:'',GARDAPAY_SHOPEEPAY_ACCESS_ID:'',GARDAPAY_SHOPEEPAY_ACCESS_SECRET:'',GARDAPAY_SHOPEEPAY_FIXTURE_ORIGIN:'',GARDAPAY_API_KEY:api,GARDAPAY_ADMIN_KEY:admin,HOST:'127.0.0.1',PORT:'0',DATABASE_PATH:db,PUBLIC_ORIGIN:'https://pay.example.com',GARDAPAY_WEBHOOK_URL:url,GARDAPAY_WEBHOOK_SECRET:secret},stdio:['ignore','pipe','pipe']});
 const base=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{c.kill();reject(Error('startup timeout'));},5000);c.stdout.on('data',d=>{const m=String(d).match(/127\.0\.0\.1:(\d+)/);if(m){clearTimeout(timer);resolve('http://127.0.0.1:'+m[1]);}});c.once('exit',code=>{clearTimeout(timer);reject(Error('server exited '+code));});});
 return {base,async stop(){if(c.exitCode!==null)return;c.kill('SIGTERM');await once(c,'exit');}};
}
test('signed outbox delivery retries across restart and acknowledges exactly one event',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'garda-hook-')),db=join(dir,'test.sqlite');
 let s,accept=false;const received=[];
 const receiver=createServer(async(req,res)=>{const parts=[];for await(const c of req)parts.push(c);const raw=Buffer.concat(parts);const ts=req.headers['x-gardapay-timestamp'];const sig=createHmac('sha256',Buffer.from(secret,'hex')).update(ts+'.').update(raw).digest('hex');received.push({event:JSON.parse(raw.toString()),valid:sig===req.headers['x-gardapay-signature']&&Math.abs(Date.now()/1000-Number(ts))<30});res.writeHead(accept?200:503,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:accept}));});
 receiver.listen(0,'127.0.0.1');await once(receiver,'listening');
 const dest='http://127.0.0.1:'+receiver.address().port+'/api/gardapay/webhook';
 try{
  s=await start(db,dest);
  let session='',sessionBase='';const call=async(path,k,method='GET',data)=>{if(k===admin&&path.startsWith('/v1/admin/')&&sessionBase!==s.base){const login=await fetch(s.base+'/v1/admin/login',{method:'POST',headers:{Origin:'https://pay.example.com','X-GardaPay-Admin':'1','Content-Type':'application/json'},body:JSON.stringify({key:admin})});assert.equal(login.status,200);session=login.headers.get('set-cookie').split(';')[0];sessionBase=s.base;}const r=await fetch(s.base+path,{method,headers:{...(k===admin&&path.startsWith('/v1/admin/')?{Cookie:session,Origin:'https://pay.example.com','X-GardaPay-Admin':'1'}:k?{'X-API-Key':k}:{}),...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});return {status:r.status,data:await r.json()};};
  const inv=(await call('/v1/invoices',api,'POST',{reference:'droply-test-12345678-1234-1234-1234-123456789abc',amount:20000})).data;
  assert.equal((await call('/v1/admin/webhooks',api)).status,401);
  const pay='/v1/admin/invoices/'+inv.id+'/simulate';
  assert.equal((await call(pay,admin,'POST')).status,200);
  await until(async()=>{const x=(await call('/v1/admin/webhooks',admin)).data.events[0];return x?.last_http===503;});
  await s.stop();accept=true;s=await start(db,dest);
  const delivered=await until(async()=>{const x=(await call('/v1/admin/webhooks',admin)).data.events[0];return x?.state==='delivered'?x:null;});
  assert.equal(delivered.attempts,2);assert.equal(received.length,2);assert.ok(received.every(x=>x.valid));assert.deepEqual(received[0].event,received[1].event);
  assert.equal(received[0].event.invoice_id,inv.id);assert.equal(received[0].event.amount,20000);
  assert.equal((await call(pay,admin,'POST')).status,200);
  assert.equal((await call('/v1/admin/webhooks',admin)).data.events.length,1);
  assert.equal((await call('/v1/admin/webhooks/'+delivered.id+'/retry',admin,'POST')).status,409);
 }finally{if(s)await s.stop();await new Promise(r=>receiver.close(r));await rm(dir,{recursive:true,force:true});}
});
