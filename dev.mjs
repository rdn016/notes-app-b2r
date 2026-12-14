import { spawn } from 'node:child_process';

const procs = [
  spawn(process.execPath, ['--conditions', 'react-server', 'server.js'], { stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' }),
];

const shutdown = () => {
  for (const p of procs) p.kill();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
for (const p of procs) {
  p.on('exit', (code) => {
    if (code) shutdown();
  });
}
