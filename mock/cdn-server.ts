import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CDN_DIR,
  CDN_PORT,
  CLIENT_BASE,
  HTTP_BAD_REQUEST,
  HTTP_NOT_FOUND,
  HTTP_OK,
  HTTP_PARTIAL,
  HTTP_REDIRECT,
  HTTP_UNAVAILABLE,
  RANGE_ABORT_AFTER_BYTES,
  VERSION_FILE,
} from './constants.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_ROOT = path.join(ROOT, CDN_DIR);
const FAULT_FILE = path.join(ROOT, 'mock', 'config', 'cdn-faults.json');

export interface CdnFaults {
  block: string[];
  status: Record<string, number>;
  delayMs: Record<string, number>;
  rangeAbort: string[];
  corrupt: string[];
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

function emptyFaults(): CdnFaults {
  return { block: [], status: {}, delayMs: {}, rangeAbort: [], corrupt: [] };
}

export function loadFaults(file = FAULT_FILE): CdnFaults {
  if (!existsSync(file)) return emptyFaults();
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<CdnFaults>;
  return {
    block: raw.block ?? [],
    status: raw.status ?? {},
    delayMs: raw.delayMs ?? {},
    rangeAbort: raw.rangeAbort ?? [],
    corrupt: raw.corrupt ?? [],
  };
}

function mimeOf(filePath: string): string {
  return MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

function normalizeUrlPath(urlPath: string): string {
  const decoded = decodeURIComponent(urlPath.split('?')[0] ?? '/');
  if (decoded.includes('..')) return '';
  return decoded;
}

function matchRule(list: string[], urlPath: string): boolean {
  return list.some((rule) => urlPath === rule || urlPath.endsWith(rule));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendJson(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

function parseRange(header: string | undefined, size: number): { start: number; end: number } | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return null;
  return { start, end: Math.min(end, size - 1) };
}

export function startCdnServer(options?: {
  port?: number;
  root?: string;
  faults?: CdnFaults;
}): Promise<{ port: number; close: () => Promise<void>; setFaults: (next: CdnFaults) => void }> {
  const port = options?.port ?? Number(process.env.CDN_PORT ?? CDN_PORT);
  const root = options?.root ?? process.env.CDN_ROOT ?? DEFAULT_ROOT;
  let faults = options?.faults ?? loadFaults();

  const server = createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const urlPath = normalizeUrlPath(req.url ?? '/');
    if (!urlPath) {
      res.writeHead(HTTP_BAD_REQUEST);
      res.end();
      return;
    }

    if (urlPath === '/health') {
      sendJson(res, HTTP_OK, { ok: true, root });
      return;
    }

    if (urlPath === '/__mock/cdn' && method === 'GET') {
      sendJson(res, HTTP_OK, faults);
      return;
    }
    if (urlPath === '/__mock/cdn' && method === 'POST') {
      try {
        faults = { ...emptyFaults(), ...JSON.parse(await readBody(req)) as CdnFaults };
        sendJson(res, HTTP_OK, faults);
      } catch {
        sendJson(res, HTTP_BAD_REQUEST, { ok: false });
      }
      return;
    }

    if (urlPath === '/' || urlPath === '') {
      res.writeHead(HTTP_REDIRECT, { location: CLIENT_BASE });
      res.end();
      return;
    }

    const delayMs = faults.delayMs[urlPath] ?? 0;
    if (delayMs > 0) await delay(delayMs);

    if (matchRule(faults.block, urlPath) || faults.status[urlPath]) {
      const code = faults.status[urlPath] ?? HTTP_UNAVAILABLE;
      res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('unavailable');
      return;
    }

    let rel = urlPath.replace(/^\//, '');
    if (rel.endsWith('/')) rel += 'index.html';
    const filePath = path.join(root, rel);
    if (!filePath.startsWith(root) || !existsSync(filePath) || !statSync(filePath).isFile()) {
      res.writeHead(HTTP_NOT_FOUND);
      res.end('not found');
      return;
    }

    let body = readFileSync(filePath);
    if (matchRule(faults.corrupt, urlPath) && body.length > 0) {
      body = Buffer.from(body);
      body[0] = body[0] ^ 0xff;
    }

    const size = body.length;
    const range = parseRange(req.headers.range, size);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', rel === VERSION_FILE ? 'no-store' : 'no-cache');
    res.setHeader('Content-Type', mimeOf(filePath));

    if (range) {
      const slice = body.subarray(range.start, range.end + 1);
      res.writeHead(HTTP_PARTIAL, {
        'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
        'Content-Length': slice.length,
      });
      if (matchRule(faults.rangeAbort, urlPath)) {
        res.write(slice.subarray(0, Math.min(RANGE_ABORT_AFTER_BYTES, slice.length)));
        req.socket.destroy();
        return;
      }
      res.end(slice);
      return;
    }

    res.writeHead(HTTP_OK, { 'Content-Length': size });
    if (matchRule(faults.rangeAbort, urlPath)) {
      res.write(body.subarray(0, Math.min(RANGE_ABORT_AFTER_BYTES, size)));
      req.socket.destroy();
      return;
    }
    res.end(body);
  });

  return new Promise((resolve, reject) => {
    server.listen(port, '0.0.0.0', () => {
      console.log(`[cdn] http://127.0.0.1:${port}${CLIENT_BASE} root=${root}`);
      resolve({
        port,
        setFaults: (next) => { faults = next; },
        close: () => new Promise((done, fail) => server.close((err) => err ? fail(err) : done())),
      });
    });
    server.on('error', reject);
  });
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  await startCdnServer();
}
