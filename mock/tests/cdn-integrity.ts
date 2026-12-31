import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { startCdnServer } from '../cdn-server.ts';
import {
  CDN_DIR,
  HTTP_NOT_FOUND,
  HTTP_OK,
  HTTP_PARTIAL,
  HTTP_UNAVAILABLE,
  RANGE_PROBE_END,
  TEST_CDN_PORT,
} from '../constants.ts';
import { sha256Buffer } from '../hash.ts';
import { fail, ROOT } from './helpers.ts';

interface Manifest {
  files: Record<string, { sha256: string; size: number }>;
}

async function verifyManifest(base: string): Promise<Manifest> {
  const response = await fetch(`${base}/version.json`);
  if (response.status !== HTTP_OK) fail(`version.json 状态 ${response.status}`);
  const manifest = await response.json() as Manifest;
  for (const [rel, meta] of Object.entries(manifest.files)) {
    const fileRes = await fetch(`${base}/${rel}`);
    if (fileRes.status !== HTTP_OK) fail(`${rel} 状态 ${fileRes.status}`);
    const buf = Buffer.from(await fileRes.arrayBuffer());
    if (buf.length !== meta.size) fail(`${rel} 大小不符`);
    if (sha256Buffer(buf) !== meta.sha256) fail(`${rel} 哈希不符`);
  }
  return manifest;
}

export async function runCdnIntegrity(): Promise<void> {
  const root = path.join(ROOT, CDN_DIR);
  const cdn = await startCdnServer({
    port: TEST_CDN_PORT,
    root,
    faults: { block: [], status: {}, delayMs: {}, rangeAbort: [], corrupt: [] },
  });
  const base = `http://127.0.0.1:${TEST_CDN_PORT}`;
  try {
    const version = await fetch(`${base}/version.json`);
    if (!version.ok) fail('加载器应先拿到 version.json');
    await verifyManifest(base);

    const sample = 'assets/config/units.json';
    const ranged = await fetch(`${base}/${sample}`, { headers: { Range: `bytes=0-${RANGE_PROBE_END}` } });
    if (ranged.status !== HTTP_PARTIAL) fail(`Range 应返回 206，实际 ${ranged.status}`);
    const slice = Buffer.from(await ranged.arrayBuffer());
    if (slice.length !== RANGE_PROBE_END + 1) fail('Range 切片长度不对');

    cdn.setFaults({
      block: [`/${sample}`],
      status: { [`/${sample}`]: HTTP_UNAVAILABLE },
      delayMs: {},
      rangeAbort: [],
      corrupt: [],
    });
    const blocked = await fetch(`${base}/${sample}`);
    if (blocked.status !== HTTP_UNAVAILABLE) fail('拦截的配置表应返回 503');

    cdn.setFaults({ block: [], status: {}, delayMs: {}, rangeAbort: [], corrupt: [] });
    const unitsPath = path.join(root, sample);
    const original = readFileSync(unitsPath);
    original[0] = original[0] ^ 0xff;
    writeFileSync(unitsPath, original);
    let caught = false;
    try {
      await verifyManifest(base);
    } catch {
      caught = true;
    }
    original[0] = original[0] ^ 0xff;
    writeFileSync(unitsPath, original);
    if (!caught) fail('损坏配置表应被哈希校验拦截');

    const manifestPath = path.join(root, 'version.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;
    const ghost = 'assets/config/missing.json';
    manifest.files[ghost] = { sha256: '00', size: 1 };
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const missing = await fetch(`${base}/${ghost}`);
    if (missing.status !== HTTP_NOT_FOUND) fail('清单有、文件没有时应 404');
    delete manifest.files[ghost];
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

    console.log('通过: CDN 清单、Range、503 与哈希校验');
  } finally {
    await cdn.close();
  }
}
