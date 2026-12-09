import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const node = process.execPath;
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const viteCli = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');

const server = spawn(node, [tsxCli, 'packages/server/src/index.ts'], { stdio: 'inherit' });
const client = spawn(node, [viteCli, '--host', '0.0.0.0'], { stdio: 'inherit' });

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
