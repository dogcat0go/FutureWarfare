import { spawn } from 'node:child_process';

const server = spawn('npx', ['tsx', 'packages/server/src/index.ts'], { stdio: 'inherit' });
const client = spawn('npx', ['vite', '--host', '0.0.0.0'], { stdio: 'inherit' });

function stop() {
  server.kill('SIGTERM');
  client.kill('SIGTERM');
}

process.on('SIGINT', () => { stop(); process.exit(0); });
process.on('SIGTERM', () => { stop(); process.exit(0); });
server.on('exit', (code) => {
  if (code) {
    client.kill('SIGTERM');
    process.exit(code);
  }
});
