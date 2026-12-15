// Pterodactyl Node.js egg entry point. The panel starts node /home/container/index.js.
import {existsSync} from 'node:fs';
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
await import('./server.mjs');
