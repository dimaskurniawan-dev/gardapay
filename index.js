// Pterodactyl Node.js egg entry point. The panel starts node /home/container/index.js.
import {existsSync,chmodSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const [major,minor]=process.versions.node.split('.').map(Number);
if(major<22||(major===22&&minor<13))throw Error('Node.js 22.13 or newer is required');
if(existsSync('.env'))process.loadEnvFile('.env');
const port=Number(process.env.SERVER_PORT||process.env.PORT||3001);
if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid server port');
// Keep the payment sandbox private until an authenticated HTTPS tunnel is configured.
process.env.HOST='127.0.0.1';
process.env.PORT=String(port);
process.env.PUBLIC_ORIGIN ||= 'http://127.0.0.1:'+port;
console.log('GardaPay platform: '+process.platform+'/'+process.arch);
const tunnel=process.env.GARDAPAY_TUNNEL_ENABLED==='true';
const token=process.env.GARDAPAY_TUNNEL_TOKEN?.trim();
delete process.env.GARDAPAY_TUNNEL_TOKEN;
if(tunnel){
 if(process.platform!=='linux'||!['x64','arm64'].includes(process.arch))throw Error('Unsupported cloudflared platform');
 if(!token||!/^eyJ[A-Za-z0-9_+/=-]+$/.test(token))throw Error('Configure GARDAPAY_TUNNEL_TOKEN privately');
 if(!process.env.PUBLIC_ORIGIN.startsWith('https://'))throw Error('Tunnel requires HTTPS PUBLIC_ORIGIN');
 const binary=resolve('cloudflared');
 if(!existsSync(binary))throw Error('Upload official cloudflared Linux binary as cloudflared');
 chmodSync(binary,0o700);
 await import('./server.mjs');
 // Give the connector only its own credential, not merchant/admin secrets.
 const child=spawn(binary,['tunnel','--no-autoupdate','run'],{env:{PATH:process.env.PATH||'/usr/bin:/bin',HOME:process.env.HOME||process.cwd(),TUNNEL_TOKEN:token},stdio:['ignore','ignore','ignore']});
 let stopping=false;
 child.once('spawn',()=>console.log('Cloudflare connector started; check tunnel status in Cloudflare dashboard.'));
 child.once('error',()=>{console.error('Cloudflare connector failed to start; check binary architecture and hosting permissions.');if(!stopping)process.kill(process.pid,'SIGTERM');});
 child.once('exit',(code)=>{if(!stopping){console.error('Cloudflare connector exited: '+code);process.kill(process.pid,'SIGTERM');}});
 for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{stopping=true;child.kill('SIGTERM');});
}else await import('./server.mjs');
