// Actual external gateway connectivity. No simulation, QR generation or settlement.
export function externalConfig(env=process.env){
 const raw=env.GARDAPAY_SHOPEEPAY_API_ORIGIN?.trim(),key=env.GARDAPAY_SHOPEEPAY_API_KEY?.trim();
 const id=env.GARDAPAY_SHOPEEPAY_ACCESS_ID?.trim(),secret=env.GARDAPAY_SHOPEEPAY_ACCESS_SECRET?.trim();
 if(!raw&&!key&&!id&&!secret)return null;
 if(!raw||!key||key.length<16||key.length>256||/[^\x21-\x7e]/.test(key)||key===env.GARDAPAY_API_KEY||key===env.GARDAPAY_ADMIN_KEY||key===env.GARDAPAY_WEBHOOK_SECRET)throw Error('Configure a distinct external gateway API key');
 const u=new URL(raw);
 if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash||u.origin===env.PUBLIC_ORIGIN)throw Error('External gateway requires a separate HTTPS origin');
 if(!id||!secret||! /^[A-Za-z0-9._-]{1,256}$/.test(id)||! /^[A-Za-z0-9._-]{1,256}$/.test(secret))throw Error('Configure external Cloudflare Access service credentials');
 return {origin:u.origin,key,id,secret};
}
async function get(config,path){
 const r=await fetch(config.origin+path,{headers:{'X-API-Key':config.key,'CF-Access-Client-Id':config.id,'CF-Access-Client-Secret':config.secret,Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});
 if(!r.ok||!r.headers.get('content-type')?.toLowerCase().includes('application/json')){await r.body?.cancel();throw Error('External gateway unavailable');}
 const reader=r.body?.getReader();if(!reader)throw Error('Invalid gateway response');
 let size=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8192){await reader.cancel();throw Error('Response too large');}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export function parseExternalStatus(health,token){
 if(health?.success!==true||typeof token?.success!=='boolean')throw Error('Invalid gateway response');
 if(token.success===true&&token.data?.token_status==='valid')return 'valid';
 if(token.success===false||token.data?.token_status==='invalid'||token.data?.token_status==='expired')return 'not-valid';
 throw Error('Unknown gateway token status');
}
export async function checkExternalConnection(config){
 const health=await get(config,'/api/health');
 const token=await get(config,'/token-status');
 return {source:'external-gateway',health:'ok',token:parseExternalStatus(health,token),checkedAt:new Date().toISOString(),settlement:false};
}
