import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { HEALTH_POLL_MS, SERVER_READY_TIMEOUT_MS } from '../constants.ts';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function fail(message: string): never {
  throw new Error(message);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitHttp(url: string, timeoutMs = SERVER_READY_TIMEOUT_MS): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // 进程还没起来
    }
    await sleep(HEALTH_POLL_MS);
  }
  fail(`等待 ${url} 超时`);
}

export function spawnTsx(script: string, env: Record<string, string> = {}): ChildProcess {
  const tsxCli = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  return spawn(process.execPath, [tsxCli, script], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: 'inherit',
  });
}

export interface TestClient {
  ws: WebSocket;
  welcome: Record<string, unknown> | null;
  latest: Record<string, unknown> | null;
  last: Record<string, unknown> | null;
  acks: Array<Record<string, unknown>>;
  reject: Record<string, unknown> | null;
  closed: boolean;
}

export function httpOf(wsUrl: string): string {
  return wsUrl.replace(/^ws/, 'http');
}

export async function issueTicket(
  wsUrl: string,
  accountId?: string,
): Promise<{ ticket: string; accountId: string; expiresAt: number }> {
  const response = await fetch(`${httpOf(wsUrl)}/ticket`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(accountId ? { accountId } : {}),
  });
  if (!response.ok) fail(`领取进房凭证失败 ${response.status}`);
  return response.json() as Promise<{ ticket: string; accountId: string; expiresAt: number }>;
}

export function connectWs(url: string): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const client: TestClient = {
      ws, welcome: null, latest: null, last: null, acks: [], reject: null, closed: false,
    };
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as Record<string, unknown>;
      client.last = msg;
      if (msg.t === 'welcome') {
        client.welcome = msg;
        client.latest = msg.snapshot as Record<string, unknown>;
      }
      if (msg.t === 'snapshot') client.latest = msg.snapshot as Record<string, unknown>;
      if (msg.t === 'ack') client.acks.push(msg);
      if (msg.t === 'reject') client.reject = msg;
    });
    ws.on('close', () => { client.closed = true; });
    ws.once('open', () => resolve(client));
    ws.once('error', () => reject(new Error(`连不上 ${url}`)));
  });
}

export async function joinWithTicket(
  client: TestClient,
  wsUrl: string,
  roomCode?: string,
  accountId?: string,
): Promise<void> {
  const issued = await issueTicket(wsUrl, accountId);
  send(client, { t: 'join', roomCode, ticket: issued.ticket });
}

export function send(client: TestClient, payload: unknown): void {
  client.ws.send(JSON.stringify(payload));
}

export async function until<T>(
  pred: () => T | null | undefined | false,
  ms: number,
  label: string,
): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const value = pred();
    if (value) return value;
    await sleep(40);
  }
  fail(label);
}

export async function postJson(url: string, body: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) fail(`POST ${url} 失败 ${response.status}`);
  return response.json();
}
