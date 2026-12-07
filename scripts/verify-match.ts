/**
 * 连到正在跑的对局服务器，开一间新房间，检查群组移动和生产会出现在对方快照里。
 *
 *   npm run verify
 *   WS_URL=ws://127.0.0.1:2567 npm run verify
 */
import WebSocket, { type RawData } from 'ws';
import { decodePacket, type ServerMessage, type Snapshot } from '@fw/sim';

const url = process.env.WS_URL ?? 'ws://127.0.0.1:2567';

function fail(message: string): never {
  console.error('失败:', message);
  process.exit(1);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class Client {
  ws: WebSocket;
  snap: Snapshot | null = null;
  baseline: Snapshot | null = null;
  welcome: Extract<ServerMessage, { t: 'welcome' }> | null = null;
  last: ServerMessage | null = null;

  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data, isBinary) => this.onData(data, isBinary));
  }

  private onData(data: RawData, isBinary: boolean): void {
    if (isBinary) {
      const bytes = Buffer.isBuffer(data)
        ? new Uint8Array(data)
        : data instanceof ArrayBuffer
          ? new Uint8Array(data)
          : new Uint8Array(Buffer.concat(data));
      const decoded = decodePacket(bytes, this.baseline);
      if (!decoded) {
        this.baseline = null;
        this.ws.send(JSON.stringify({ t: 'baseline', tick: -1 }));
        return;
      }
      this.baseline = decoded.snapshot;
      this.snap = decoded.snapshot;
      this.ws.send(JSON.stringify({ t: 'baseline', tick: decoded.snapshot.tick }));
      return;
    }
    const message = JSON.parse(data.toString()) as ServerMessage;
    this.last = message;
    if (message.t === 'welcome') {
      this.welcome = message;
      this.baseline = message.snapshot;
      this.snap = message.snapshot;
      this.ws.send(JSON.stringify({ t: 'baseline', tick: message.snapshot.tick }));
    }
  }
}

function connect(): Promise<Client> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const client = new Client(ws);
    ws.once('open', () => resolve(client));
    ws.once('error', () => reject(new Error(`连不上 ${url}。先在另一个终端运行 npm run dev`)));
  });
}

async function until(client: Client, pred: (snap: Snapshot) => boolean, ms: number, label: string): Promise<Snapshot> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (client.snap && pred(client.snap)) return client.snap;
    await sleep(50);
  }
  fail(label);
}

function units(snap: Snapshot, faction: string) {
  return snap.entities.filter((entity) => entity.kind === 'unit' && entity.faction === faction);
}

const room = `V${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
const alpha = await connect();
const beta = await connect();
alpha.ws.send(JSON.stringify({ t: 'join', roomCode: room }));
await until(alpha, () => alpha.welcome != null, 4000, '甲方没有进入房间');
beta.ws.send(JSON.stringify({ t: 'join', roomCode: room }));
await until(beta, () => beta.welcome != null, 4000, '乙方没有进入房间');

if (alpha.welcome!.seat === beta.welcome!.seat) fail('两边坐到了同一个座位');
const blue = alpha.welcome!.seat === 'player' ? alpha : beta;
const red = blue === alpha ? beta : alpha;

await until(blue, (snap) => snap.phase === 'playing', 4000, '对局没有开始');
await until(red, (snap) => snap.phase === 'playing', 4000, '红方没有收到对局');

const blueUnits = units(blue.snap!, 'player');
if (blueUnits.length === 0) fail('蓝方没有单位');
const goal = { x: -50, z: 45 };
const origin = new Map(blueUnits.map((unit) => [unit.id, { x: unit.x, z: unit.z }]));
blue.ws.send(JSON.stringify({
  t: 'command',
  seq: 1,
  clientTick: blue.snap!.tick,
  command: {
    type: 'move',
    unitIds: blueUnits.map((unit) => unit.id),
    x: goal.x,
    z: goal.z,
  },
}));
await sleep(400);
if (blue.last?.t === 'nack') fail(blue.last.reason);

const moved = await until(red, (snap) => units(snap, 'player').some((unit) => {
  const from = origin.get(unit.id);
  if (!from) return false;
  const before = Math.hypot(from.x - goal.x, from.z - goal.z);
  const after = Math.hypot(unit.x - goal.x, unit.z - goal.z);
  return before - after > 1.5;
}), 8000, '红方没有看到蓝方单位按指令移动');

const beforeInfantry = red.snap!.entities.filter((entity) => entity.defId === 'enemy_infantry').length;
red.ws.send(JSON.stringify({
  t: 'command',
  seq: 1,
  clientTick: red.snap!.tick,
  command: { type: 'produce', kind: 'infantry' },
}));
await sleep(400);
if (red.last?.t === 'nack') fail(red.last.reason);
await until(
  blue,
  (snap) => snap.entities.filter((entity) => entity.defId === 'enemy_infantry').length > beforeInfantry,
  4000,
  '蓝方没有看到红方生产的步兵',
);

console.log(JSON.stringify({
  room,
  seats: { blue: blue.welcome!.seat, red: red.welcome!.seat },
  moveSeenAtTick: moved.tick,
  blueUnits: blueUnits.length,
  enemyInfantrySeenByBlue: blue.snap!.entities.filter((entity) => entity.defId === 'enemy_infantry').length,
}, null, 2));
console.log('通过: 两个客户端能进同一局，群组移动和生产都会出现在对方的快照里。');
alpha.ws.close();
beta.ws.close();
