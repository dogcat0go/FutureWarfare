/**
 * 两个机器人在单向 75ms±25ms（来回约 150ms±50ms）、2% 丢包下发群组移动。
 * 客户端解出来的状态应和服务器权威状态对齐。
 *
 *   npm run netsim
 */
process.env.FW_NO_LISTEN = '1';
process.env.NET_LATENCY_MS = '75';
process.env.NET_JITTER_MS = '25';
process.env.NET_LOSS = '0.02';
process.env.PORT = '2591';

import WebSocket, { type RawData } from 'ws';
import { SnapshotBuffer, peekPacket, type ClientCommand, type ServerMessage, type Snapshot } from '@fw/sim';

const { startServer, stopServer, manager } = await import('../packages/server/src/index.ts');

function fail(message: string): never {
  throw new Error(message);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function units(snap: Snapshot, faction: string) {
  return snap.entities.filter((entity) => entity.kind === 'unit' && entity.faction === faction);
}

class Bot {
  ws: WebSocket | null = null;
  snap: Snapshot | null = null;
  readonly buffer = new SnapshotBuffer();
  welcome: Extract<ServerMessage, { t: 'welcome' }> | null = null;
  ackTicks: { seq: number; tick: number }[] = [];
  nacks: { seq: number; tick: number; reason: string }[] = [];
  seq = 1;
  outbox: { seq: number; clientTick: number; command: ClientCommand }[] = [];
  bytes = 0;
  keyframes = 0;
  deltas = 0;
  rejected = 0;
  private firstByteAt = 0;
  private lastByteAt = 0;

  constructor(readonly label: string) {}

  connect(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.on('message', (data, isBinary) => this.onData(data, isBinary));
      ws.once('open', () => resolve());
      ws.once('error', () => reject(new Error(`${this.label} 连不上 ${url}`)));
    });
  }

  close(): void {
    this.ws?.close();
    this.ws = null;
  }

  command(command: ClientCommand): number {
    const seq = this.seq++;
    const item = { seq, clientTick: this.snap?.tick ?? 0, command };
    this.outbox.push(item);
    this.send({ t: 'command', seq, clientTick: item.clientTick, command });
    return seq;
  }

  send(payload: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(payload));
  }

  flush(): void {
    for (const item of this.outbox) {
      this.send({ t: 'command', seq: item.seq, clientTick: item.clientTick, command: item.command });
    }
  }

  bytesPerSec(): number {
    const span = this.lastByteAt - this.firstByteAt;
    if (this.bytes === 0 || span < 200) return 0;
    return Math.round(this.bytes / (span / 1000));
  }

  private onData(data: RawData, isBinary: boolean): void {
    if (isBinary) {
      const bytes = Buffer.isBuffer(data)
        ? new Uint8Array(data)
        : data instanceof ArrayBuffer
          ? new Uint8Array(data)
          : new Uint8Array(Buffer.concat(data));
      const now = Date.now();
      if (!this.firstByteAt) this.firstByteAt = now;
      this.lastByteAt = now;
      this.bytes += bytes.length;
      const head = peekPacket(bytes);
      if (head?.keyframe) this.keyframes += 1;
      else if (head) this.deltas += 1;
      const result = this.buffer.apply(bytes);
      if (result.status === 'missing-base') {
        this.rejected += 1;
        this.send({ t: 'baseline', tick: -1 });
        return;
      }
      if (result.status !== 'applied') return;
      this.snap = result.snapshot;
      this.send({ t: 'baseline', tick: result.snapshot.tick });
      return;
    }
    let message: ServerMessage;
    try {
      message = JSON.parse(data.toString()) as ServerMessage;
    } catch {
      return;
    }
    if (message.t === 'welcome') {
      this.welcome = message;
      this.buffer.reset(message.snapshot);
      this.snap = message.snapshot;
      this.send({ t: 'baseline', tick: message.snapshot.tick });
      this.flush();
      return;
    }
    if (message.t === 'ack') {
      this.ackTicks.push({ seq: message.seq, tick: message.tick });
      this.outbox = this.outbox.filter((item) => item.seq !== message.seq);
    }
    if (message.t === 'nack') {
      this.nacks.push({ seq: message.seq, tick: message.tick, reason: message.reason });
      this.outbox = this.outbox.filter((item) => item.seq !== message.seq);
    }
  }
}

async function waitFor(pred: () => boolean, ms: number, label: string, bots: Bot[]): Promise<void> {
  const start = Date.now();
  let flushed = 0;
  while (Date.now() - start < ms) {
    if (pred()) return;
    if (Date.now() - flushed > 400) {
      for (const bot of bots) bot.flush();
      flushed = Date.now();
    }
    await sleep(40);
  }
  fail(label);
}

function matched(server: Snapshot, client: Snapshot | null): boolean {
  if (!client || server.entities.length !== client.entities.length) return false;
  const byId = new Map(client.entities.map((entity) => [entity.id, entity]));
  for (const entity of server.entities) {
    const other = byId.get(entity.id);
    if (!other) return false;
    if (Math.abs(other.x - entity.x) > 0.6) return false;
    if (Math.abs(other.z - entity.z) > 0.6) return false;
    if (Math.abs(other.hp - entity.hp) > 1) return false;
  }
  return true;
}

function minGap(snap: Snapshot, faction: string): number {
  const group = units(snap, faction);
  let gap = Infinity;
  for (let i = 0; i < group.length; i++) {
    for (let j = i + 1; j < group.length; j++) {
      gap = Math.min(gap, Math.hypot(group[i].x - group[j].x, group[i].z - group[j].z));
    }
  }
  return gap;
}

async function healthy(): Promise<boolean> {
  try {
    const res = await fetch('http://127.0.0.1:2591/health');
    return res.ok;
  } catch {
    return false;
  }
}

const url = 'ws://127.0.0.1:2591';
const room = `N${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
const serverShots = new Set<number>();
let failed: unknown = null;

function sampleShots(): void {
  const snap = manager.get(room)?.sim.snapshot();
  if (!snap) return;
  for (const shot of [...snap.projectiles, ...snap.events]) serverShots.add(shot.id);
}

try {
  startServer(2591);
  const sampler = setInterval(sampleShots, 40);
  const opened = Date.now();
  while (!(await healthy())) {
    if (Date.now() - opened > 4000) fail('对局服务器没有起来');
    await sleep(40);
  }

  async function enter(bot: Bot, token?: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      if (!bot.ws || bot.ws.readyState !== WebSocket.OPEN) await bot.connect(url);
      bot.welcome = null;
      bot.send({ t: 'join', roomCode: room, token });
      const start = Date.now();
      while (!bot.welcome && Date.now() - start < 2000) await sleep(40);
      if (bot.welcome) return;
      bot.close();
      await sleep(80);
    }
    fail(`${bot.label} 没有进入房间`);
  }

  const alpha = new Bot('甲');
  const beta = new Bot('乙');
  await alpha.connect(url);
  await beta.connect(url);
  await enter(alpha);
  await enter(beta);
  if (alpha.welcome!.seat === beta.welcome!.seat) fail('两边坐到了同一个座位');
  const blue = alpha.welcome!.seat === 'player' ? alpha : beta;
  const red = blue === alpha ? beta : alpha;
  const bots = [blue, red];

  await waitFor(
    () => blue.snap?.phase === 'playing' && red.snap?.phase === 'playing',
    5000,
    '对局没有开始',
    bots,
  );

  for (const [bot, name] of [[blue, '蓝方'], [red, '红方']] as const) {
    for (let i = 0; i < 3; i++) {
      const seq = bot.command({ type: 'produce', kind: 'infantry' });
      await waitFor(
        () => bot.ackTicks.some((ack) => ack.seq === seq) || bot.nacks.some((nack) => nack.seq === seq),
        4000,
        `${name}生产没有回执`,
        bots,
      );
      const nack = bot.nacks.find((item) => item.seq === seq);
      if (nack) fail(`${name}生产被拒绝: ${nack.reason}`);
    }
  }
  await waitFor(
    () => units(blue.snap!, 'player').length >= 5 && units(red.snap!, 'enemy').length >= 5,
    5000,
    '生产出来的单位没有出现在快照里',
    bots,
  );

  const blueIds = units(blue.snap!, 'player').map((unit) => unit.id);
  const redIds = units(red.snap!, 'enemy').map((unit) => unit.id);
  const engageBlue = blue.command({ type: 'attackMove', unitIds: blueIds, x: 0, z: 0 });
  const engageRed = red.command({ type: 'attackMove', unitIds: redIds, x: 0, z: 0 });
  await waitFor(() => blue.ackTicks.some((ack) => ack.seq === engageBlue), 4000, '蓝方攻击移动没有确认', bots);
  await waitFor(() => red.ackTicks.some((ack) => ack.seq === engageRed), 4000, '红方攻击移动没有确认', bots);
  await waitFor(() => serverShots.size >= 4, 8000, '两边对射时没有产生弹道', bots);

  const bad = blue.command({ type: 'move', unitIds: redIds, x: 0, z: 0 });
  await waitFor(() => blue.nacks.some((nack) => nack.seq === bad), 4000, '指挥敌方单位应被拒绝', bots);

  const move = blue.command({ type: 'move', unitIds: blueIds, x: -52, z: -16 });
  await waitFor(() => blue.ackTicks.some((ack) => ack.seq === move), 4000, '蓝方移动没有确认', bots);
  const applied = blue.ackTicks.find((ack) => ack.seq === move)!.tick;
  const queued = blue.command({ type: 'move', unitIds: blueIds, x: -52, z: -30, queue: true });
  const redMove = red.command({ type: 'move', unitIds: redIds, x: 52, z: 18 });
  await waitFor(() => blue.ackTicks.some((ack) => ack.seq === queued), 4000, '蓝方排队移动没有确认', bots);
  await waitFor(() => red.ackTicks.some((ack) => ack.seq === redMove), 4000, '红方移动没有确认', bots);

  const dupUntil = Date.now() + 4000;
  while (blue.ackTicks.filter((ack) => ack.seq === move).length < 2 && Date.now() < dupUntil) {
    blue.send({
      t: 'command',
      seq: move,
      clientTick: blue.snap?.tick ?? 0,
      command: { type: 'move', unitIds: blueIds, x: -52, z: -16 },
    });
    await sleep(250);
  }
  const moveAcks = blue.ackTicks.filter((ack) => ack.seq === move);
  if (moveAcks.length < 2) fail('重发的序号没有再次确认');
  if (moveAcks.some((ack) => ack.tick !== applied)) fail('重复序号被再次执行了');

  const live = manager.get(room);
  if (!live) fail('房间不在服务器上');
  await waitFor(() => {
    const server = live.sim.snapshot();
    if (!units(server, 'player').every((unit) => unit.x < -36)) return false;
    if (!units(server, 'enemy').every((unit) => unit.x > 36)) return false;
    return matched(server, blue.snap) && matched(server, red.snap);
  }, 45000, '客户端状态没有和服务器对齐', bots).catch((err: Error) => {
    const server = live.sim.snapshot();
    const lines = [`serverTick=${server.tick} blue=${blue.snap?.tick ?? 'none'} red=${red.snap?.tick ?? 'none'}`];
    for (const id of live.sim.world.query('unit', 'orders', 'movement')) {
      const orders = live.sim.world.getComponent(id, 'orders')!;
      const movement = live.sim.world.getComponent(id, 'movement')!;
      const transform = live.sim.world.getComponent(id, 'transform')!;
      const unit = live.sim.world.getComponent(id, 'unit')!;
      const speed = Math.hypot(movement.velocity.x, movement.velocity.z);
      lines.push(`${unit.faction} ${unit.definitionId}#${id} ${orders.kind} q=${orders.queue.length} spd=${speed.toFixed(2)} at ${transform.position.x.toFixed(1)},${transform.position.z.toFixed(1)} hold=${orders.holdX?.toFixed(1) ?? '-'}`);
    }
    const gap = (client: Snapshot | null) => {
      if (!client) return 'no snap';
      let worst = 0;
      for (const entity of server.entities) {
        const other = client.entities.find((item) => item.id === entity.id);
        if (!other) return `missing ${entity.id}`;
        worst = Math.max(worst, Math.hypot(other.x - entity.x, other.z - entity.z));
      }
      return `worst ${worst.toFixed(2)} n=${client.entities.length}/${server.entities.length}`;
    };
    lines.push(`blue ${gap(blue.snap)}`);
    lines.push(`red ${gap(red.snap)}`);
    fail(`${err.message}\n${lines.join('\n')}`);
  });

  const serverSnap = live.sim.snapshot();
  const blueGap = minGap(serverSnap, 'player');
  const redGap = minGap(serverSnap, 'enemy');
  if (!(blueGap > 0.6 && redGap > 0.6)) fail(`单位叠在一起: 蓝 ${blueGap.toFixed(2)} 红 ${redGap.toFixed(2)}`);
  if (!units(serverSnap, 'player').every((unit) => unit.x < -36)) fail('蓝方没有按群组指令离开出发地');
  if (!units(serverSnap, 'enemy').every((unit) => unit.x > 36)) fail('红方没有按群组指令离开出发地');

  const idleBefore: { id: number; x: number; z: number }[] = [];
  for (const id of live.sim.world.query('unit', 'orders', 'movement', 'transform')) {
    const orders = live.sim.world.getComponent(id, 'orders')!;
    const movement = live.sim.world.getComponent(id, 'movement')!;
    const transform = live.sim.world.getComponent(id, 'transform')!;
    const speed = Math.hypot(movement.velocity.x, movement.velocity.z);
    if (orders.kind === 'idle' && speed < 0.35) {
      idleBefore.push({ id, x: transform.position.x, z: transform.position.z });
    }
  }
  blue.close();
  const again = new Bot('蓝方重连');
  await again.connect(url);
  await enter(again, blue.welcome!.token);
  await waitFor(
    () => matched(live.sim.snapshot(), again.snap),
    5000,
    '重连关键帧没有跟上服务器',
    [again, red],
  );
  const reconnectUntil = Date.now() + 4000;
  while (!again.ackTicks.some((ack) => ack.seq === move && ack.tick === applied) && Date.now() < reconnectUntil) {
    again.send({
      t: 'command',
      seq: move,
      clientTick: again.snap?.tick ?? 0,
      command: { type: 'move', unitIds: blueIds, x: -52, z: -16 },
    });
    await sleep(250);
  }
  if (!again.ackTicks.some((ack) => ack.seq === move && ack.tick === applied)) {
    fail('重连后的重复序号没有按原 tick 确认');
  }
  await sleep(1200);
  for (const unit of idleBefore) {
    const transform = live.sim.world.getComponent(unit.id, 'transform');
    const orders = live.sim.world.getComponent(unit.id, 'orders');
    if (!transform || !orders) continue;
    const drifted = Math.hypot(transform.position.x - unit.x, transform.position.z - unit.z);
    if (orders.kind === 'move' || drifted > 1.5) fail('重连后的重复移动被再次执行');
  }
  const after = live.sim.snapshot();

  sampleShots();
  const traffic = (bot: Bot) => {
    const missing = [...serverShots].filter((id) => !bot.buffer.shotIds.has(id)).length;
    return {
      bytesPerSec: bot.bytesPerSec(),
      bytes: bot.bytes,
      keyframes: bot.keyframes,
      deltas: bot.deltas,
      rejectedDeltas: bot.rejected,
      duplicateProjectiles: bot.buffer.duplicateDraws,
      missingProjectiles: missing,
    };
  };
  const blueTraffic = traffic(blue);
  const redTraffic = traffic(red);
  if (blue.rejected !== 0 || red.rejected !== 0) {
    fail(`增量被拒绝: 蓝 ${blue.rejected} 红 ${red.rejected}`);
  }
  if (blue.buffer.duplicateDraws !== 0 || red.buffer.duplicateDraws !== 0) {
    fail(`弹道画了两次: 蓝 ${blue.buffer.duplicateDraws} 红 ${red.buffer.duplicateDraws}`);
  }
  if (blueTraffic.missingProjectiles > 2 || redTraffic.missingProjectiles > 2) {
    fail(`弹道丢失过多: 蓝 ${blueTraffic.missingProjectiles} 红 ${redTraffic.missingProjectiles} / ${serverShots.size}`);
  }
  if (blue.deltas < blue.keyframes) fail('蓝方关键帧多于增量，确认帧没有跟上');

  console.log(JSON.stringify({
    room,
    oneWay: '75ms±25ms',
    rtt: '约 150ms±50ms',
    loss: 0.02,
    blueUnits: blueIds.length,
    redUnits: redIds.length,
    blueGap: Number(blueGap.toFixed(2)),
    redGap: Number(redGap.toFixed(2)),
    appliedTick: applied,
    serverTick: after.tick,
    serverShots: serverShots.size,
    blue: blueTraffic,
    red: redTraffic,
  }, null, 2));
  console.log('通过: 丢包和抖动下，两边的群组移动都能和服务器对齐。');
  clearInterval(sampler);
} catch (err) {
  failed = err;
  console.error(failed instanceof Error ? failed.message : failed);
} finally {
  await stopServer();
}

process.exit(failed ? 1 : 0);
