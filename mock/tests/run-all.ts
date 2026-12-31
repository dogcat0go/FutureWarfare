import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { ROOT } from './helpers.ts';
import { runCdnIntegrity } from './cdn-integrity.ts';
import { runRngCheck } from './rng-check.ts';
import { runTamperReplay } from './tamper-replay.ts';
import { runReconnect } from './reconnect.ts';
import { runProtocolAbuse } from './protocol-abuse.ts';

const pack = spawnSync(process.execPath, [
  path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
  'mock/pack.ts',
], { cwd: ROOT, stdio: 'inherit' });
if (pack.status !== 0) process.exit(pack.status ?? 1);

await runCdnIntegrity();
await runRngCheck();
await runTamperReplay();
await runReconnect();
await runProtocolAbuse();
console.log('全部 Mock 测试通过');
