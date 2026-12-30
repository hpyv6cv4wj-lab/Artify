import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const server = spawn(process.execPath, [join(root, 'server.mjs')], {
  cwd: root, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, PORT: process.env.PORT || '0' }
});
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
server.on('exit', code => { process.exitCode = code || 0; });
let opened = false;
server.stdout.on('data', chunk => {
  const output = String(chunk); process.stdout.write(output);
  const match = output.match(/http:\/\/localhost:(\d+)/);
  if (!opened && match) {
    opened = true; const url = 'http://localhost:' + match[1];
    console.log('Keep this window open while using Artify.');
    if (process.platform === 'win32') execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], error => {
      if (error) console.log('Open ' + url + ' in your browser.');
    });
    else console.log('Open ' + url);
  }
});
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => { server.kill(); process.exit(); });
