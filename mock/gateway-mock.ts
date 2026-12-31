import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  HTTP_BAD_REQUEST,
  HTTP_OK,
  MOCK_COOLDOWN_MS,
  MOCK_PRODUCE_COST_AIRCRAFT,
  MOCK_PRODUCE_COST_INFANTRY,
  MOCK_PRODUCE_COST_TANK,
  MOCK_RECONNECT_MS,
  MOCK_SNAPSHOT_HZ,
  MOCK_SNAPSHOT_MS,
  MOCK_START_RESOURCES,
  MOCK_TICKET_TTL_MS,
  MOCK_TICK_HZ,
  MOCK_WS_PORT,
  WS_MAX_PAYLOAD,
} from './constants.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODE_FILE = path.join(ROOT, 'mock', 'config', 'gateway.json');

const COSTS = {
  infantry: MOCK_PRODUCE_COST_INFANTRY,
  tank: MOCK_PRODUCE_COST_TANK,
  aircraft: MOCK_PRODUCE_COST_AIRCRAFT,
} as const;

type Mode = 'ok' | 'insufficient' | 'invalid' | 'cooldown' | 'old_version' | 'duplicate';
type ProduceKind = keyof typeof COSTS;

interface MockUnit {
  id: number;
  defId: string;
  faction: 'player' | 'enemy';
  x: number;
  z: number;
}

interface SeatState {
  resources: number;
  nextId: number;
  units: MockUnit[];
  seenSeq: Set<number>;
  lastProduceAt: number;
}

function loadMode(): Mode {
  const raw = JSON.parse(readFileSync(MODE_FILE, 'utf8')) as { mode?: Mode };
  return raw.mode ?? 'ok';
}

function costsOf(kind: string): kind is ProduceKind {
  return kind === 'infantry' || kind === 'tank' || kind === 'aircraft';
}

function snapshotOf(state: SeatState, tick: number) {
  return {
    tick,
    tickHz: MOCK_TICK_HZ,
    phase: 'playing' as const,
    winner: null,
    resources: { player: state.resources, enemy: MOCK_START_RESOURCES },
    barracks: { player: true, enemy: true },
    entities: state.units.map((unit) => ({
      id: unit.id,
      kind: 'unit' as const,
      defId: unit.defId,
      faction: unit.faction,
      x: unit.x,
      y: 0,
      z: unit.z,
      yaw: 0,
      hp: 80,
      maxHp: 80,
      targetId: null,
    })),
    projectiles: [],
    events: [],
  };
}

function send(socket: WebSocket, message: unknown): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

export function startMockGateway(options?: { port?: number; mode?: Mode }): Promise<{
  port: number;
  setMode: (mode: Mode) => void;
  close: () => Promise<void>;
}> {
  const port = options?.port ?? Number(process.env.MOCK_WS_PORT ?? MOCK_WS_PORT);
  let mode: Mode = options?.mode ?? loadMode();
  const seats = new Map<WebSocket, SeatState>();
  let tick = 0;

  const httpServer = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.url === '/health') {
      res.writeHead(HTTP_OK, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, mode }));
      return;
    }
    if (req.url === '/ticket' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      let accountId = `mock-${Date.now()}`;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const body = raw ? JSON.parse(raw) as { accountId?: string } : {};
        if (body.accountId) accountId = body.accountId;
      } catch {
        res.writeHead(HTTP_BAD_REQUEST);
        res.end();
        return;
      }
      res.writeHead(HTTP_OK, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ticket: `mock-${accountId}`, accountId, expiresAt: Date.now() + MOCK_TICKET_TTL_MS }));
      return;
    }
    if (req.url === '/__mock/gateway' && req.method === 'GET') {
      res.writeHead(HTTP_OK, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ mode }));
      return;
    }
    if (req.url === '/__mock/gateway' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { mode?: Mode };
        if (body.mode) mode = body.mode;
        res.writeHead(HTTP_OK, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ mode }));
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
  wss.on('connection', (socket) => {
    const state: SeatState = {
      resources: MOCK_START_RESOURCES,
      nextId: 10,
      units: [
        { id: 1, defId: 'tank', faction: 'player', x: -28, z: 3 },
        { id: 2, defId: 'infantry', faction: 'player', x: -26, z: -2 },
      ],
      seenSeq: new Set(),
      lastProduceAt: 0,
    };
    seats.set(socket, state);

    socket.on('message', (data) => {
      const text = data.toString();
      if (text.length > WS_MAX_PAYLOAD) return;
      let message: { t?: string; seq?: number; command?: Record<string, unknown>; clientTime?: number; roomCode?: string; token?: string };
      try {
        message = JSON.parse(text) as typeof message;
      } catch {
        return;
      }

      if (message.t === 'join') {
        if (mode === 'old_version') {
          send(socket, { t: 'reject', reason: '版本过旧，请刷新客户端' });
          socket.close();
          return;
        }
        send(socket, {
          t: 'welcome',
          roomId: message.roomCode || 'MOCK',
          seat: 'player',
          token: 'mock-token',
          tickHz: MOCK_TICK_HZ,
          snapshotHz: MOCK_SNAPSHOT_HZ,
          reconnectMs: MOCK_RECONNECT_MS,
          snapshot: snapshotOf(state, tick),
        });
        return;
      }

      if (message.t === 'ping') {
        send(socket, { t: 'pong', clientTime: message.clientTime, serverNow: Date.now(), tick });
        return;
      }

      if (message.t !== 'command') return;
      const seq = Number(message.seq);
      if (mode === 'duplicate' || state.seenSeq.has(seq)) {
        send(socket, { t: 'ack', seq, ok: false, reason: '重复请求' });
        return;
      }
      state.seenSeq.add(seq);

      if (mode === 'invalid') {
        send(socket, { t: 'ack', seq, ok: false, reason: '道具 ID 非法' });
        return;
      }
      if (mode === 'insufficient') {
        send(socket, { t: 'ack', seq, ok: false, reason: '资源不足' });
        return;
      }
      if (mode === 'cooldown' && Date.now() - state.lastProduceAt < MOCK_COOLDOWN_MS) {
        send(socket, { t: 'ack', seq, ok: false, reason: '冷却中' });
        return;
      }

      const command = message.command ?? {};
      if (command.type === 'produce' && typeof command.kind === 'string' && costsOf(command.kind)) {
        const cost = COSTS[command.kind];
        if (state.resources < cost) {
          send(socket, { t: 'ack', seq, ok: false, reason: `资源不足（需要 ${cost}）` });
          return;
        }
        state.resources -= cost;
        state.lastProduceAt = Date.now();
        state.units.push({
          id: state.nextId++,
          defId: command.kind,
          faction: 'player',
          x: -33,
          z: 0,
        });
        send(socket, { t: 'ack', seq, ok: true });
        send(socket, { t: 'snapshot', snapshot: snapshotOf(state, tick) });
        return;
      }

      if (command.type === 'move' || command.type === 'attack') {
        send(socket, { t: 'ack', seq, ok: true });
        return;
      }

      send(socket, { t: 'ack', seq, ok: false, reason: '无法识别的指令' });
    });

    socket.on('close', () => seats.delete(socket));
  });

  const timer = setInterval(() => {
    tick += 1;
    for (const [socket, state] of seats) {
      send(socket, { t: 'snapshot', snapshot: snapshotOf(state, tick) });
    }
  }, MOCK_SNAPSHOT_MS);

  return new Promise((resolve, reject) => {
    httpServer.listen(port, '0.0.0.0', () => {
      console.log(`[mock-gateway] ws://0.0.0.0:${port} mode=${mode}`);
      resolve({
        port,
        setMode: (next) => { mode = next; },
        close: () => new Promise((done, fail) => {
          clearInterval(timer);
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
  await startMockGateway();
}
