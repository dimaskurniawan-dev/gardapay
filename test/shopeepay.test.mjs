import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {parseCreate,parseCheck,parseWib,runContractCheck} from '../providers/shopeepay.mjs';
const origin='http://127.0.0.1:3002',start=Date.parse('2026-12-15T07:00:00Z'),end=start+900000;
const good={success:true,data:{qris_url:origin+'/qr/mock-id',amount:20001,expires_at:'2026-12-15 14:15:00',expires_in:'15 menit'}};
const receipt={success:true,paid:true,transaction:{transactionId:'MOCK-test',amount:20001,status:'success',time:'2026-12-15 14:01:00',issuer:'SIMULATION'}};
test('contract parser rejects mismatched nominal, unsafe URL, malformed expiry and out-of-window receipt',()=>{
 assert.equal(parseCreate(good,20001,origin,start).expires,end);
 assert.throws(()=>parseCreate({...good,data:{...good.data,amount:20002}},20001,origin,start));
 assert.throws(()=>parseCreate({...good,data:{...good.data,qris_url:'https://elsewhere.example/qr/test'}},20001,origin,start));
 assert.throws(()=>parseWib('2026-02-30 14:00:00'));
 assert.throws(()=>parseCreate({...good,data:{...good.data,expires_at:'2026-12-15 14:30:00'}},20001,origin,start));
 assert.deepEqual(parseCheck({success:true,paid:false},20001,start,end,end),{paid:false});
 assert.equal(parseCheck(receipt,20001,start,end,end).transactionId,'MOCK-test');
 assert.throws(()=>parseCheck({...receipt,transaction:{...receipt.transaction,amount:20002}},20001,start,end,end));
 assert.throws(()=>parseCheck({...receipt,transaction:{...receipt.transaction,time:'2026-12-15 14:16:00'}},20001,start,end,end));
 assert.throws(()=>parseCheck({...receipt,transaction:{...receipt.transaction,time:'2026-12-15 13:59:59'}},20001,start,end,end));
 assert.throws(()=>parseCheck({...receipt,transaction:{...receipt.transaction,status:'pending'}},20001,start,end,end));
 assert.throws(()=>parseCheck({...receipt,transaction:{...receipt.transaction,transactionId:123}},20001,start,end,end));
 assert.throws(()=>parseCheck(receipt,20001,start,end,start));
});
test('HTTP fixture contract: health, token, create, pending, synthetic candidate without settlement',async()=>{
 const c=spawn(process.execPath,['scripts/mock-shopeepay.mjs'],{cwd:new URL('..',import.meta.url),env:{...process.env,GARDAPAY_FIXTURE_PORT:'0'},stdio:['ignore','pipe','pipe']});
 try{
  const base=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('fixture startup timeout')),5000);c.stdout.on('data',d=>{const m=String(d).match(/127\.0\.0\.1:(\d+)/);if(m){clearTimeout(timer);resolve('http://127.0.0.1:'+m[1]);}});c.once('exit',()=>{clearTimeout(timer);reject(Error('fixture exited'));});});
  const result=await runContractCheck(base);
  assert.equal(result.mode,'test');assert.equal(result.pending,'ok');assert.equal(result.candidate,'ok');assert.equal(result.settlement,false);assert.match(result.transactionId,/^MOCK-/);
 }finally{if(c.exitCode===null){c.kill();await once(c,'exit');}}
});
