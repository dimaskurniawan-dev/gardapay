import {randomBytes,createHash} from 'node:crypto';
const digest=v=>createHash('sha256').update(v).digest('hex');
const cookieName='gardapay_admin';
const idleMs=30*60*1000,lifeMs=8*60*60*1000;
export function createSecurity(db,origin){
 db.exec(`CREATE TABLE IF NOT EXISTS security_audit(
 id INTEGER PRIMARY KEY, at INTEGER NOT NULL, action TEXT NOT NULL, target TEXT, outcome TEXT NOT NULL
 );`);
 const insert=db.prepare('INSERT INTO security_audit(at,action,target,outcome) VALUES(?,?,?,?)');
 const prune=db.prepare('DELETE FROM security_audit WHERE id <= (SELECT max(id)-10000 FROM security_audit)');
 const recent=db.prepare('SELECT id,at,action,target,outcome FROM security_audit ORDER BY id DESC LIMIT 100');
 const sessions=new Map(),limits=new Map();
 const caps={all:1800,login:10,public:600,merchant:300,create:60,admin:180,invalid:60};
 function audit(action,target=null,outcome='ok'){insert.run(Date.now(),action,target,outcome);prune.run();}
 function allow(group){const minute=Math.floor(Date.now()/60000);let b=limits.get(group);if(!b||b.minute!==minute){b={minute,count:0};limits.set(group,b);}b.count++;return b.count<=caps[group];}
 function sweep(now){for(const [k,s] of sessions)if(now>=s.expires||now>=s.last+idleMs)sessions.delete(k);}
 function token(req){const raw=req.headers.cookie||'';const v=raw.split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);return v&&/^[a-f0-9]{64}$/.test(v)?digest(v):null;}
 function cookie(value,age){return cookieName+'='+value+'; Path=/v1/admin; HttpOnly; SameSite=Strict; Max-Age='+age+(origin.protocol==='https:'?'; Secure':'');}
 function issue(res){const now=Date.now();sweep(now);while(sessions.size>=32)sessions.delete(sessions.keys().next().value);const raw=randomBytes(32).toString('hex');sessions.set(digest(raw),{expires:now+lifeMs,last:now});res.setHeader('Set-Cookie',cookie(raw,lifeMs/1000));}
 function authenticated(req){const now=Date.now();sweep(now);const k=token(req),s=k?sessions.get(k):null;if(!s)return false;s.last=now;return true;}
 function revoke(req,res){const k=token(req);if(k)sessions.delete(k);res.setHeader('Set-Cookie',cookie('',0));}
 function revokeOthers(req){const k=token(req);for(const id of sessions.keys())if(id!==k)sessions.delete(id);}
 function sameOrigin(req){return req.headers.origin===origin.origin&&req.headers['x-gardapay-admin']==='1';}
 return {audit,allow,issue,authenticated,revoke,revokeOthers,sameOrigin,overview:()=>recent.all(),sessionCount:()=>{sweep(Date.now());return sessions.size;}};
}
