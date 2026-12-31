/**
 * 连到正在跑的对局服务器，开一间新房间，用两个客户端互相验证指令。
 * 不进入你已经打开的房间。
 *
 *   npm run verify
 *   WS_URL=ws://127.0.0.1:2567 npm run verify
 */
import WebSocket from 'ws';

const url = process.env.WS_URL ?? 'ws://127.0.0.1:2567';
const ticketUrl = url.replace(/^ws/, 'http') + '/ticket';

function fail(message) {
  console.error('失败:', message);
  process.exit(1);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const client = { ws, latest: null };
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.t === 'welcome' || msg.t === 'snapshot') client.latest = msg.snapshot ?? msg.t;
      if (msg.t === 'welcome') client.welcome = msg;
      if (msg.t === 'snapshot') client.latest = msg.snapshot;
      client.last = msg;
    });
    ws.once('open', () => resolve(client));
    ws.once('error', () => reject(new Error(`连不上 ${url}。先在另一个终端运行 npm run dev`)));
  });
}

function send(client, payload) {
  client.ws.send(JSON.stringify(payload));
}

async function joinWithTicket(client, roomCode) {
  const response = await fetch(ticketUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  if (!response.ok) fail(`领取进房凭证失败 ${response.status}`);
  const body = await response.json();
  send(client, { t: 'join', roomCode, ticket: body.ticket });
}

async function until(client, pred, ms, label) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (client.latest && pred(client.latest)) return client.latest;
    await sleep(50);
  }
  fail(label);
}

function units(snap, faction) {
  return snap.entities.filter((entity) => entity.kind === 'unit' && entity.faction === faction);
}

const room = `V${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
const alpha = await connect();
const beta = await connect();
await joinWithTicket(alpha, room);
await until(alpha, () => alpha.welcome, 4000, '甲方没有进入房间');
await joinWithTicket(beta, room);
await until(beta, () => beta.welcome, 4000, '乙方没有进入房间');

if (alpha.welcome.seat === beta.welcome.seat) fail('两边坐到了同一个座位');
const blue = alpha.welcome.seat === 'player' ? alpha : beta;
const red = blue === alpha ? beta : alpha;

const started = await until(blue, (snap) => snap.phase === 'playing', 4000, '对局没有开始');
await until(red, (snap) => snap.phase === 'playing' && snap.tick === started.tick || snap.tick > 0, 4000, '红方没有收到对局');

const blueUnits = units(blue.latest, 'player');
if (blueUnits.length === 0) fail('蓝方没有单位');
const goal = { x: -50, z: 45 };
const origin = new Map(blueUnits.map((unit) => [unit.id, { x: unit.x, z: unit.z }]));
send(blue, {
  t: 'command',
  seq: 1,
  command: {
    type: 'move',
    slots: blueUnits.map((unit) => ({ id: unit.id, x: goal.x, z: goal.z })),
  },
});
await sleep(200);
if (blue.last?.t === 'ack' && blue.last.ok === false) fail(blue.last.reason ?? '移动被拒绝');

const moved = await until(red, (snap) => units(snap, 'player').some((unit) => {
  const from = origin.get(unit.id);
  if (!from) return false;
  const before = Math.hypot(from.x - goal.x, from.z - goal.z);
  const after = Math.hypot(unit.x - goal.x, unit.z - goal.z);
  return before - after > 1.5;
}), 8000, '红方没有看到蓝方单位按指令移动');

const beforeInfantry = red.latest.entities.filter((entity) => entity.defId === 'enemy_infantry').length;
send(red, { t: 'command', seq: 1, command: { type: 'produce', kind: 'infantry' } });
await sleep(200);
if (red.last?.t === 'ack' && red.last.ok === false) fail(red.last.reason ?? '生产被拒绝');
await until(
  blue,
  (snap) => snap.entities.filter((entity) => entity.defId === 'enemy_infantry').length > beforeInfantry,
  4000,
  '蓝方没有看到红方生产的步兵',
);

const report = {
  room,
  seats: { blue: blue.welcome.seat, red: red.welcome.seat },
  moveSeenAtTick: moved.tick,
  blueUnits: blueUnits.length,
  enemyInfantrySeenByBlue: blue.latest.entities.filter((entity) => entity.defId === 'enemy_infantry').length,
};
console.log(JSON.stringify(report, null, 2));
console.log('通过: 两个客户端能进同一局，移动和生产都会出现在对方的快照里。');
alpha.ws.close();
beta.ws.close();
