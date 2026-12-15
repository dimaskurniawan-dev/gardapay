import {createHmac,randomUUID} from 'node:crypto';
const maxAttempts=12;
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const droplyRef=new RegExp('^droply-test-'+uuid+'$');
export function createWebhookEngine(db,apiKey,adminKey){
 const raw=process.env.GARDAPAY_WEBHOOK_URL?.trim(),secret=process.env.GARDAPAY_WEBHOOK_SECRET?.trim();
 let url=null;
 if(raw||secret){
  if(!raw||!secret||! /^[a-f0-9]{64}$/.test(secret)||secret===apiKey||secret===adminKey)throw Error('Configure webhook URL and a distinct 64-character hex secret');
  url=new URL(raw);
  if(url.username||url.password||url.search||url.hash||url.pathname!=='/api/gardapay/webhook'||!(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname)))throw Error('Invalid webhook destination');
 }
 db.exec(`CREATE TABLE IF NOT EXISTS webhook_outbox(
 id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL UNIQUE REFERENCES invoices(id),
 payload TEXT NOT NULL, created_at INTEGER NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL,
 delivered_at INTEGER, last_http INTEGER, last_error TEXT
 ); CREATE INDEX IF NOT EXISTS webhook_due_idx ON webhook_outbox(delivered_at,next_attempt);`);
 const enqueueStmt=db.prepare('INSERT INTO webhook_outbox(id,invoice_id,payload,created_at,next_attempt) VALUES(?,?,?,?,?) ON CONFLICT(invoice_id) DO NOTHING');
 const due=db.prepare('SELECT * FROM webhook_outbox WHERE delivered_at IS NULL AND attempts<? AND next_attempt<=? ORDER BY next_attempt,id LIMIT 1');
 const attempt=db.prepare('UPDATE webhook_outbox SET attempts=attempts+1,next_attempt=? WHERE id=?');
 const finish=db.prepare('UPDATE webhook_outbox SET delivered_at=?,last_http=?,last_error=NULL WHERE id=?');
 const fail=db.prepare('UPDATE webhook_outbox SET last_http=?,last_error=?,next_attempt=? WHERE id=?');
 const list=db.prepare('SELECT id,invoice_id,created_at,attempts,next_attempt,delivered_at,last_http,last_error FROM webhook_outbox ORDER BY created_at DESC,id DESC LIMIT 100');
 const retryStmt=db.prepare('UPDATE webhook_outbox SET attempts=0,next_attempt=?,last_error=NULL WHERE id=? AND delivered_at IS NULL AND attempts>=?');
 let timer=null,running=null,stopped=false;
 // Called inside the same SQLite transaction as payment creation.
 function enqueue(row){
  if(!row.transaction_id||!droplyRef.test(row.reference))return;
  const id=randomUUID(),now=Date.now();
  const payload=JSON.stringify({id,type:'invoice.paid',mode:'test',invoice_id:row.id,reference:row.reference,amount:row.amount,transaction_id:row.transaction_id});
  enqueueStmt.run(id,row.id,payload,now,now);
 }
 async function deliver(){
  const event=due.get(maxAttempts,Date.now());if(!event)return;
  const n=event.attempts+1;
  const delay=Math.min(3600000,5000*2**(n-1));
  // Reserve attempt before network call so restart doesn't cause a tight retry loop.
  attempt.run(Date.now()+delay,event.id);
  let code=null;
  try{
   const ts=String(Math.floor(Date.now()/1000));
   const signature=createHmac('sha256',Buffer.from(secret,'hex')).update(ts+'.').update(event.payload).digest('hex');
   const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-GardaPay-Timestamp':ts,'X-GardaPay-Signature':signature},body:event.payload,redirect:'error',signal:AbortSignal.timeout(12000)});
   code=response.status;
   // Droply explicitly acknowledges a committed event; HTML success pages are not acknowledgements.
   let ack=false;
   if(response.ok){
    const reader=response.body?.getReader();let size=0;const chunks=[];
    if(reader){try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();break;}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}}
    if(size<=4096){try{ack=JSON.parse(Buffer.concat(chunks).toString('utf8')).ok===true;}catch{}}
   }else await response.body?.cancel();
   if(ack){finish.run(Date.now(),code,event.id);return;}
   fail.run(code,response.ok?'Invalid acknowledgement':'HTTP '+code,Date.now()+delay,event.id);
  }catch{fail.run(code,'Connection or response failure',Date.now()+delay,event.id);}
 }
 function tick(){
  if(stopped||!url||running)return;
  running=deliver().catch(()=>console.error('Webhook worker database error')).finally(()=>{running=null;});
 }
 function start(){if(url&&!timer){timer=setInterval(tick,2000);tick();}}
 async function stop(){stopped=true;if(timer)clearInterval(timer);if(running)await running;}
 function overview(){return {enabled:!!url,events:list.all().map(e=>({...e,state:e.delivered_at?'delivered':e.attempts>=maxAttempts?'failed':url?'queued':'disabled'}))};}
 function retry(id){if(!url)return false;return retryStmt.run(Date.now(),id,maxAttempts).changes===1;}
 return {enqueue,start,stop,overview,retry};
}
