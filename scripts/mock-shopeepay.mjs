// Original, synthetic HTTP fixture. No real ShopeePay connection, token or QR payload.
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
const port=Number(process.env.GARDAPAY_FIXTURE_PORT||3002);
const cases=new Map();
const wib=ms=>new Date(ms+25200000).toISOString().slice(0,19).replace('T',' ');
const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-GardaPay-Fixture':'gardapay-contract-fixture-v1'});res.end(JSON.stringify(data));};
const server=createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://localhost').pathname;
  if(req.method==='GET'&&path==='/api/health')return json(res,200,{success:true,message:'Local synthetic fixture',timestamp:new Date().toISOString()});
  if(req.headers['x-api-key']!=='gardapay-fixture-only')return json(res,401,{success:false});
  if(req.method==='GET'&&path==='/token-status')return json(res,200,{success:true,data:{token_status:'valid',message:'Synthetic token status'}});
  if(req.method!=='POST'||!['/create-qris','/check-payment'].includes(path))return json(res,404,{success:false});
  let size=0;const chunks=[];for await(const c of req){size+=c.length;if(size>4096)return json(res,413,{success:false});chunks.push(c);}
  const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const {amount,startTime}=body;
  if(!Number.isSafeInteger(amount)||amount<1000||amount>100000000)return json(res,400,{success:false});
  const now=Date.now();
  for(const [key,item] of cases)if(item.expires<now)cases.delete(key);
  if(path==='/create-qris'){
   if(cases.size>=100&&!cases.has(amount))return json(res,429,{success:false});
   const id=randomUUID(),expires=Math.floor(now/1000)*1000+900000;
   cases.set(amount,{id,expires,checks:0});
   // No /qr image endpoint: the synthetic link cannot be paid.
   return json(res,200,{success:true,data:{qris_url:'http://127.0.0.1:'+server.address().port+'/qr/'+id,amount,expires_at:wib(expires),expires_in:'15 menit'}});
  }
  const item=cases.get(amount);
  if(!Number.isSafeInteger(startTime)||Math.abs(now-startTime*1000)>300000||!item)return json(res,400,{success:false});
  item.checks++;
  if(item.checks===1)return json(res,200,{success:true,paid:false});
  if(item.checks>2)return json(res,200,{success:true,paid:false});
  return json(res,200,{success:true,paid:true,transaction:{transactionId:'MOCK-'+item.id,amount,status:'success',time:wib(now),issuer:'SIMULATION'}});
 }catch{return json(res,400,{success:false});}
});
server.requestTimeout=5000;server.headersTimeout=5000;
server.listen(port,'127.0.0.1',()=>console.log('ShopeePay contract fixture on 127.0.0.1:'+server.address().port));
