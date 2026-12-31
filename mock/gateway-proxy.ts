import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  GAME_WS_PORT,
  HTTP_BAD_REQUEST,
  HTTP_OK,
  PROXY_WS_PORT,
  WS_MAX_PAYLOAD,
} from './constants.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RULE_FILE = path.join(ROOT, 'mock', 'config', 'proxy.json');

export interface ProxyRules {
  delayMs: number;
  dropNext: number;
  disconnectAfter: string;
  mutate: Record<string, unknown> | null;
}

function loadRules(): ProxyRules {
  const raw = JSON.parse(readFileSync(RULE_FILE, 'utf8')) as Partial<ProxyRules>;
  return {
    delayMs: raw.delayMs ?? 0,
    dropNext: raw.dropNext ?? 0,
    disconnectAfter: raw.disconnectAfter ?? '',
    mutate: raw.mutate ?? null,
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function startGatewayProxy(options?: {
  port?: number;
  upstream?: string;
  rules?: ProxyRules;
}): Promise<{
  port: number;
  setRules: (next: ProxyRules) => void;
  close: () => Promise<void>;
}> {
  const port = options?.port ?? Number(process.env.PROXY_WS_PORT ?? PROXY_WS_PORT);
  const upstreamUrl = options?.upstream
    ?? process.env.UPSTREAM_WS
    ?? `ws://127.0.0.1:${process.env.GAME_WS_PORT ?? GAME_WS_PORT}`;
  let rules = options?.rules ?? loadRules();

  const upstreamHttp = upstreamUrl.replace(/^ws/, 'http');
  const httpServer = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.url === '/ticket' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      try {
        const upstream = await fetch(`${upstreamHttp}/ticket`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: Buffer.concat(chunks).toString('utf8') || '{}',
        });
        const text = await upstream.text();
        res.writeHead(upstream.status, { 'content-type': 'application/json' });
        res.end(text);
      } catch {
        res.writeHead(HTTP_BAD_REQUEST);
        res.end();
      }
      return;
    }
    if (req.url === '/health') {
      res.writeHead(HTTP_OK, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, upstream: upstreamUrl, rules }));
      return;
    }
    if (req.url === '/__mock/proxy' && req.method === 'GET') {
      res.writeHead(HTTP_OK, { 'content-type': 'application/json' });
      res.end(JSON.stringify(rules));
      return;
    }
    if (req.url === '/__mock/proxy' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      try {
        rules = { ...loadRules(), ...JSON.parse(Buffer.concat(chunks).toString('utf8')) as ProxyRules };
        res.writeHead(HTTP_OK, { 'content-type': 'application/json' });
        res.end(JSON.stringify(rules));
      } catch {
        res.writeHead(HTTP_BAD_REQUEST);
        res.end();
      }
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({ server: httpServer });
  wss.on('connection', (client) => {
    const upstream = new WebSocket(upstreamUrl);
    const pending: string[] = [];

    const flushClient = (text: string) => {
      if (client.readyState === WebSocket.OPEN) client.send(text);
    };

    upstream.on('open', () => {
      for (const text of pending) upstream.send(text);
      pending.length = 0;
    });
    upstream.on('message', (data) => flushClient(data.toString()));
    upstream.on('close', () => {
      if (client.readyState === WebSocket.OPEN) client.close();
    });
    upstream.on('error', () => {
      if (client.readyState === WebSocket.OPEN) client.close();
    });

    client.on('message', async (data) => {
      const text = data.toString();
      if (text.length > WS_MAX_PAYLOAD) return;
      let outbound = text;
      try {
        const parsed = JSON.parse(text) as { t?: string; command?: Record<string, unknown> };
        if (rules.mutate && parsed.t === 'command' && parsed.command) {
          parsed.command = { ...parsed.command, ...rules.mutate };
          outbound = JSON.stringify(parsed);
        }
        if (parsed.t === 'command' && rules.dropNext > 0) {
          rules.dropNext -= 1;
          return;
        }
        if (rules.delayMs > 0 && parsed.t === 'command') await delay(rules.delayMs);
        if (rules.disconnectAfter && parsed.t === 'command') {
          const kind = String(parsed.command?.type ?? '');
          if (!rules.disconnectAfter || kind === rules.disconnectAfter) {
            if (upstream.readyState === WebSocket.OPEN) upstream.send(outbound);
            client.close();
            upstream.close();
            return;
          }
        }
      } catch {
        // 非 JSON 原样转发，交给上游决定
      }
      if (upstream.readyState === WebSocket.OPEN) upstream.send(outbound);
      else pending.push(outbound);
    });

    client.on('close', () => upstream.close());
    client.on('error', () => upstream.close());
  });

  return new Promise((resolve, reject) => {
    httpServer.listen(port, '0.0.0.0', () => {
      console.log(`[proxy] ws://0.0.0.0:${port} -> ${upstreamUrl}`);
      resolve({
        port,
        setRules: (next) => { rules = next; },
        close: () => new Promise((done, fail) => {
          wss.close();
          httpServer.close((err) => err ? fail(err) : done());
        }),
      });
    });
    httpServer.on('error', reject);
  });
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  await startGatewayProxy();
}
