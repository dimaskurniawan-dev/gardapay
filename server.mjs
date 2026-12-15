import {createServer} from 'node:http';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {createSecurity} from './security.mjs';
import {createWebhookEngine} from './webhooks.mjs';
import {fixtureConfig,runContractCheck} from './providers/shopeepay.mjs';
import {externalConfig,checkExternalConnection} from './providers/shopeepay-connection.mjs';
const fixtureOrigin=fixtureConfig();
const external=externalConfig();
let externalBusy=false,externalResult=null,externalLast=0;
let providerBusy=false,providerResult=null,providerLast=0;

const {GARDAPAY_API_KEY:apiKey,GARDAPAY_ADMIN_KEY:adminKey}=process.env;
if(![apiKey,adminKey].every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x))||apiKey===adminKey)throw Error('Configure two distinct 64-character hex keys');
const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||3001);
const origin=new URL(process.env.PUBLIC_ORIGIN||'http://localhost:3001');
if(origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash||!(origin.protocol==='https:'||origin.protocol==='http:'&&['localhost','127.0.0.1'].includes(origin.hostname)))throw Error('PUBLIC_ORIGIN must be an HTTPS origin or localhost');
process.umask(0o077);
const path=process.env.DATABASE_PATH||'./data/gateway.sqlite';
mkdirSync(dirname(path),{recursive:true,mode:0o700});
const db=new DatabaseSync(path);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS invoices(id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, amount INTEGER NOT NULL CHECK(amount BETWEEN 1000 AND 100000000), created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, transaction_id TEXT UNIQUE, paid_at INTEGER, CHECK((transaction_id IS NULL)=(paid_at IS NULL)), CHECK(paid_at IS NULL OR paid_at BETWEEN created_at AND expires_at));`);
const security=createSecurity(db,origin);
const hooks=createWebhookEngine(db,apiKey,adminKey);
const get=db.prepare('SELECT * FROM invoices WHERE id=?');
const byRef=db.prepare('SELECT * FROM invoices WHERE reference=?');
const insert=db.prepare('INSERT INTO invoices(id,reference,amount,created_at,expires_at) VALUES(?,?,?,?,?)');
const pay=db.prepare('UPDATE invoices SET transaction_id=?,paid_at=? WHERE id=? AND transaction_id IS NULL AND expires_at>=?');
const recent=db.prepare('SELECT * FROM invoices ORDER BY created_at DESC,id DESC LIMIT 100');
const stats=db.prepare('SELECT count(*) AS invoices,coalesce(sum(CASE WHEN transaction_id IS NOT NULL THEN amount ELSE 0 END),0) AS paid_amount,coalesce(sum(CASE WHEN transaction_id IS NULL AND expires_at>=? THEN 1 ELSE 0 END),0) AS pending,coalesce(sum(CASE WHEN transaction_id IS NULL AND expires_at<? THEN 1 ELSE 0 END),0) AS expired,coalesce(sum(CASE WHEN transaction_id IS NOT NULL THEN 1 ELSE 0 END),0) AS paid FROM invoices');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function equal(value,secret){return typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)&&timingSafeEqual(Buffer.from(value,'hex'),Buffer.from(secret,'hex'));}
function view(row,privateView=false){return {id:row.id,...(privateView?{reference:row.reference}:{}),amount:row.amount,currency:'IDR',mode:'test',status:row.transaction_id?'paid':Date.now()>row.expires_at?'expired':'pending',created_at:new Date(row.created_at).toISOString(),expires_at:new Date(row.expires_at).toISOString(),checkout_url:origin.origin+'/checkout/'+row.id,...(privateView&&row.transaction_id?{transaction:{transactionId:row.transaction_id,amount:row.amount,status:'success',time:new Date(row.paid_at).toISOString(),issuer:'SIMULATION'}}:{})};}
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}
async function body(req){if(!req.headers['content-type']?.startsWith('application/json'))throw Object.assign(Error('JSON required'),{status:415});let n=0,parts=[];for await(const chunk of req){n+=chunk.length;if(n>4096)throw Object.assign(Error('Body too large'),{status:413});parts.push(chunk);}try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw Object.assign(Error('Invalid JSON'),{status:400});}}
function tx(fn){db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(e){db.exec('ROLLBACK');throw e;}}
const staticFiles=new Map([['/app.js',['application/javascript; charset=utf-8',readFileSync(new URL('./public/app.js',import.meta.url))]],['/style.css',['text/css; charset=utf-8',readFileSync(new URL('./public/style.css',import.meta.url))]]]);
const html=readFileSync(new URL('./public/index.html',import.meta.url));
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Robots-Tag','noindex, nofollow');res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
 try{
  const url=new URL(req.url,'http://localhost'),p=url.pathname,method=req.method;
  const limited=()=>{res.setHeader('Retry-After','60');return json(res,429,{error:'Rate limit exceeded'});};
  if(!security.allow('all'))return limited();
  if(method==='GET'&&p==='/health')return json(res,200,{ok:true,service:'gardapay',mode:'test'});
  if(method==='GET'&&staticFiles.has(p)){const [type,data]=staticFiles.get(p);res.writeHead(200,{'Content-Type':type});return res.end(data);}
  if(method==='GET'&&(p==='/'||p==='/admin'||p==='/docs'||p.startsWith('/checkout/')&&uuid.test(p.slice(10)))){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(html);}
  if(method==='GET'&&p.startsWith('/public/invoices/')){if(!security.allow('public'))return limited();const id=p.slice(17),row=uuid.test(id)?get.get(id):null;return row?json(res,200,view(row)):json(res,404,{error:'Not found'});}
  const admin=p.startsWith('/v1/admin/');
  if(!p.startsWith('/v1/'))return json(res,404,{error:'Not found'});
  if(admin){
   if(method==='POST'&&!security.sameOrigin(req))return json(res,403,{error:'Origin or admin header rejected'});
   if(method==='POST'&&p==='/v1/admin/login'){
    if(!security.allow('login'))return limited();
    const v=await body(req);
    if(!equal(v?.key,adminKey)){security.audit('admin.login',null,'denied');return json(res,401,{error:'Unauthorized'});}
    security.revoke(req,res);security.issue(res);security.audit('admin.login');return json(res,200,{ok:true});
   }
   if(!security.authenticated(req)){if(!security.allow('invalid'))return limited();return json(res,401,{error:'Unauthorized'});}
   if(!security.allow('admin'))return limited();
   if(method==='POST'&&p==='/v1/admin/logout'){security.revoke(req,res);security.audit('admin.logout');return json(res,200,{ok:true});}
   if(method==='POST'&&p==='/v1/admin/sessions/revoke-others'){security.revokeOthers(req);security.audit('admin.revoke_others');return json(res,200,{ok:true});}
   if(method==='GET'&&p==='/v1/admin/security')return json(res,200,{sessions:security.sessionCount(),events:security.overview()});
  }else{
   if(!equal(req.headers['x-api-key'],apiKey)){if(!security.allow('invalid'))return limited();return json(res,401,{error:'Unauthorized'});}
   if(!security.allow('merchant'))return limited();
  }
  if(method==='POST'&&p==='/v1/invoices'){
   if(!security.allow('create'))return limited();
   const v=await body(req);
   if(!v||typeof v.reference!=='string'||!/^[A-Za-z0-9_.:-]{1,100}$/.test(v.reference)||!Number.isSafeInteger(v.amount)||v.amount<1000||v.amount>100000000)return json(res,400,{error:'Invalid reference or amount'});
   const result=tx(()=>{const row=byRef.get(v.reference);if(row)return row.amount===v.amount?{status:200,row}:{status:409};const id=randomUUID(),now=Date.now();insert.run(id,v.reference,v.amount,now,now+900000);security.audit('invoice.create',id);return {status:201,row:get.get(id)};});
   return result.row?json(res,result.status,view(result.row,true)):json(res,409,{error:'Reference already exists with different amount'});
  }
  if(method==='GET'&&p.startsWith('/v1/invoices/')){const id=p.slice(13),row=uuid.test(id)?get.get(id):null;return row?json(res,200,view(row,true)):json(res,404,{error:'Not found'});}
  if(method==='GET'&&p==='/v1/admin/invoices'){const now=Date.now();return json(res,200,{summary:stats.get(now,now),invoices:recent.all().map(x=>view(x,true))});}
  if(method==='GET'&&p==='/v1/admin/provider/connection')return json(res,200,{configured:!!external,busy:externalBusy,result:externalResult});
  if(method==='POST'&&p==='/v1/admin/provider/connection'){
   if(!external)return json(res,503,{error:'External service not configured'});
   if(externalBusy||Date.now()-externalLast<15000)return json(res,429,{error:'Diagnostic cooldown'});
   externalBusy=true;externalLast=Date.now();
   try{externalResult=await checkExternalConnection(external);security.audit('provider.connection',null,externalResult.token==='valid'?'ok':'denied');return json(res,200,externalResult);}
   catch{externalResult={source:'external-gateway',error:'Gateway unreachable or invalid response',checkedAt:new Date().toISOString(),settlement:false};security.audit('provider.connection',null,'failed');return json(res,502,externalResult);}
   finally{externalBusy=false;}
  }
  if(method==='GET'&&p==='/v1/admin/provider')return json(res,200,{configured:!!fixtureOrigin,mode:'test',busy:providerBusy,result:providerResult});
  if(method==='POST'&&p==='/v1/admin/provider/test'){
   if(!fixtureOrigin)return json(res,503,{error:'Configure local fixture'});
   if(providerBusy||Date.now()-providerLast<5000)return json(res,429,{error:'Diagnostic busy or cooldown'});
   providerBusy=true;providerLast=Date.now();
   try{providerResult=await runContractCheck(fixtureOrigin);security.audit('provider.test');return json(res,200,providerResult);}
   catch{security.audit('provider.test',null,'failed');providerResult={mode:'test',source:'local-fixture',error:'Fixture unavailable or contract mismatch',checkedAt:new Date().toISOString(),settlement:false};return json(res,502,providerResult);}
   finally{providerBusy=false;}
  }
  if(method==='GET'&&p==='/v1/admin/webhooks')return json(res,200,hooks.overview());
  const parts=p.split('/');
  if(method==='POST'&&parts.length===6&&parts[1]==='v1'&&parts[2]==='admin'&&parts[3]==='webhooks'&&uuid.test(parts[4])&&parts[5]==='retry'){const ok=tx(()=>{const changed=hooks.retry(parts[4]);if(changed)security.audit('webhook.retry',parts[4]);return changed;});return ok?json(res,200,{ok:true}):json(res,409,{error:'Event not eligible for retry'});}
  if(method==='POST'&&parts.length===6&&parts[1]==='v1'&&parts[2]==='admin'&&parts[3]==='invoices'&&uuid.test(parts[4])&&parts[5]==='simulate'){
   const result=tx(()=>{const row=get.get(parts[4]);if(!row)return {status:404};if(row.transaction_id){hooks.enqueue(row);return {status:200,row};}const now=Date.now();if(now>row.expires_at)return {status:409};pay.run('SIM-'+randomUUID(),now,row.id,now);const paid=get.get(row.id);hooks.enqueue(paid);security.audit('invoice.simulate',paid.id);return {status:200,row:paid};});
   return result.row?json(res,200,view(result.row,true)):json(res,result.status,{error:result.status===404?'Not found':'Invoice expired'});
  }
  return json(res,404,{error:'Not found'});
 }catch(e){if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:'Internal error'});else res.end();}
});
server.requestTimeout=15000;server.headersTimeout=10000;server.maxHeadersCount=40;server.keepAliveTimeout=5000;
server.listen(port,host,()=>{console.log('GardaPay TEST MODE listening on '+host+':'+server.address().port);hooks.start();});
let closing=false;
for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>{if(closing)return;closing=true;const stopped=hooks.stop();server.close(async()=>{await stopped;db.close();process.exit(0);});});
