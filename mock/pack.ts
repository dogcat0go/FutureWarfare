import { spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BUILDING_DEFINITIONS,
  INITIAL_RESOURCES,
  MAX_UNITS_PER_FACTION,
  PRODUCTION_COSTS,
  PROJECTILE_PROFILES,
  RESOURCE_INCOME_PER_SEC,
  UNIT_DEFINITIONS,
} from '../packages/sim/src/index.ts';
import { CLIENT_BASE, CDN_DIR, VERSION_FILE } from './constants.ts';
import { sha256File } from './hash.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, CDN_DIR);
const DIST = path.join(ROOT, 'dist');

function walk(dir: string, prefix = ''): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full, rel));
    else files.push(rel);
  }
  return files;
}

function copyDir(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true });
}

async function writeManifest(): Promise<void> {
  const files: Record<string, { sha256: string; size: number }> = {};
  for (const rel of walk(OUT).filter((name) => name !== VERSION_FILE).sort()) {
    const full = path.join(OUT, rel);
    files[rel] = { sha256: await sha256File(full), size: statSync(full).size };
  }
  const manifest = {
    version: '0.1.0',
    generatedAt: new Date().toISOString(),
    clientBase: CLIENT_BASE,
    files,
  };
  writeFileSync(path.join(OUT, VERSION_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
}

function writeConfigs(): void {
  const configDir = path.join(OUT, 'assets', 'config');
  mkdirSync(configDir, { recursive: true });
  writeFileSync(path.join(configDir, 'units.json'), `${JSON.stringify(UNIT_DEFINITIONS, null, 2)}\n`);
  writeFileSync(path.join(configDir, 'buildings.json'), `${JSON.stringify(BUILDING_DEFINITIONS, null, 2)}\n`);
  writeFileSync(path.join(configDir, 'projectiles.json'), `${JSON.stringify(PROJECTILE_PROFILES, null, 2)}\n`);
  writeFileSync(path.join(configDir, 'production.json'), `${JSON.stringify({
    costs: PRODUCTION_COSTS,
    initialResources: INITIAL_RESOURCES,
    incomePerSec: RESOURCE_INCOME_PER_SEC,
    maxUnits: MAX_UNITS_PER_FACTION,
  }, null, 2)}\n`);
}

function copyModels(): void {
  const src = path.join(ROOT, 'public', 'models');
  if (!existsSync(src)) return;
  copyDir(src, path.join(OUT, 'models'));
  copyDir(src, path.join(OUT, 'assets', 'models'));
}

async function pack(): Promise<void> {
  const viteCli = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const built = spawnSync(process.execPath, [viteCli, 'build', '--base', CLIENT_BASE], {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_WS_URL: process.env.VITE_WS_URL ?? 'ws://127.0.0.1:2568',
    },
  });
  if (built.status !== 0) process.exit(built.status ?? 1);
  if (!existsSync(path.join(DIST, 'index.html'))) {
    console.error('客户端构建产物缺少 index.html');
    process.exit(1);
  }

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(path.join(OUT, 'client'), { recursive: true });
  writeFileSync(path.join(OUT, 'client', 'index.html'), readFileSync(path.join(DIST, 'index.html')));
  const distAssets = path.join(DIST, 'assets');
  if (existsSync(distAssets)) copyDir(distAssets, path.join(OUT, 'client', 'assets'));
  const distModels = path.join(DIST, 'models');
  if (existsSync(distModels)) copyDir(distModels, path.join(OUT, 'models'));

  writeConfigs();
  copyModels();
  await writeManifest();
  console.log(`[pack] CDN 目录已写入 ${OUT}`);
}

await pack();
