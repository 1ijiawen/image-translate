import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';

const serverProc = spawn(process.execPath, ['server/index.js'], {
  stdio: 'inherit',
  env: process.env,
});

const viteCmd = isWin ? 'npx.cmd' : 'npx';
const viteProc = spawn(viteCmd, ['vite'], {
  stdio: 'inherit',
  shell: isWin,
  env: process.env,
});

function shutdown() {
  serverProc.kill();
  viteProc.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

serverProc.on('exit', (code) => {
  if (code !== 0 && code !== null) {
    viteProc.kill();
    process.exit(code);
  }
});

viteProc.on('exit', (code) => {
  if (code !== 0 && code !== null) {
    serverProc.kill();
    process.exit(code);
  }
});
