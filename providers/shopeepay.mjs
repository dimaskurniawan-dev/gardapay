// Contract adapter for the documented third-party gateway. Sandbox diagnostics only.
const marker='gardapay-contract-fixture-v1';
const validAmount=n=>Number.isSafeInteger(n)&&n>=1000&&n<=100000000;
function invalid(){throw Error('Invalid gateway response');}
export function parseWib(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value))invalid();
 const ms=Date.parse(value.replace(' ','T')+'+07:00');
 if(!Number.isSafeInteger(ms)||new Date(ms+25200000).toISOString().slice(0,19).replace('T',' ')!==value)invalid();
 return ms;
}
export function parseCreate(v,amount,origin,started){
 if(v?.success!==true||v.data?.amount!==amount||typeof v.data.qris_url!=='string'||v.data.expires_in!=='15 menit')invalid();
 const url=new URL(v.data.qris_url);
 if(url.origin!==origin||url.username||url.password||url.search||url.hash||!/^\/qr\/[A-Za-z0-9_-]{1,100}$/.test(url.pathname))invalid();
 const expires=parseWib(v.data.expires_at);
 if(expires<started+895000||expires>started+915000)invalid();
 return {expires,amount}; // Never return a provider QR URL to a customer in this phase.
}
export function parseCheck(v,amount,start,expires,now=Date.now()){
 if(v?.success!==true||typeof v.paid!=='boolean')invalid();
 if(!v.paid){if(v.transaction!==undefined)invalid();return {paid:false};}
 const t=v.transaction;
 if(!t||typeof t.transactionId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(t.transactionId)||t.amount!==amount||t.status!=='success')invalid();
 const time=parseWib(t.time);
 if(time<start||time>expires||time>now)invalid();
 return {paid:true,transactionId:t.transactionId,amount,time}; // Candidate only; not invoice ownership proof.
}
export function fixtureConfig(){
 const value=process.env.GARDAPAY_SHOPEEPAY_FIXTURE_ORIGIN?.trim();
 if(!value)return null;
 const u=new URL(value);
 if(u.protocol!=='http:'||!['127.0.0.1','localhost'].includes(u.hostname)||u.username||u.password||u.pathname!=='/'||u.search||u.hash||!u.port)throw Error('Fixture must be a local HTTP origin');
 return u.origin;
}
async function request(origin,path,body){
 const r=await fetch(origin+path,{method:body?'POST':'GET',headers:{'X-API-Key':'gardapay-fixture-only',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(3000)});
 // Explicit mock marker prevents accidentally running checks against the real script.
 if(!r.ok||r.headers.get('x-gardapay-fixture')!==marker){await r.body?.cancel();throw Error('Fixture unavailable or not a fixture');}
 const reader=r.body?.getReader();if(!reader)invalid();let size=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8192){await reader.cancel();invalid();}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export async function runContractCheck(origin){
 const health=await request(origin,'/api/health');
 if(health?.success!==true)invalid();
 const token=await request(origin,'/token-status');
 if(token?.success!==true||token.data?.token_status!=='valid')invalid();
 const amount=20001,startTime=Math.floor(Date.now()/1000),started=startTime*1000;
 const created=parseCreate(await request(origin,'/create-qris',{amount}),amount,origin,started);
 const input={amount,startTime};
 const pending=parseCheck(await request(origin,'/check-payment',input),amount,started,created.expires);
 if(pending.paid)invalid();
 const candidate=parseCheck(await request(origin,'/check-payment',input),amount,started,created.expires);
 if(!candidate.paid)invalid();
 return {mode:'test',source:'local-fixture',health:'ok',token:'mock-valid',create:'ok',pending:'ok',candidate:'ok',amount,transactionId:candidate.transactionId,checkedAt:new Date().toISOString(),settlement:false};
}
