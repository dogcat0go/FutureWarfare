import { createServer } from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import {
  CommandLog,
  Faction,
  Simulation,
  encodeDelta,
  encodeKeyframe,
  parseCommand,
  readClientTick,
  readSeq,
  type ClientMessage,
  type ServerMessage,
  type Snapshot,
} from '@fw/sim';
import { planAi, type AiDifficulty } from './ai';

const PORT = Number(process.env.PORT ?? 2567);
const TICK_HZ = Number(process.env.TICK_HZ ?? 20);
const SNAPSHOT_HZ = Number(process.env.SNAPSHOT_HZ ?? 10);
const RECONNECT_MS = Number(process.env.RECONNECT_MS ?? 20_000);
const ROOM_TTL_MS = Number(process.env.ROOM_TTL_MS ?? 10 * 60_000);

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function netDelay(): number {
  const base = Number(process.env.NET_LATENCY_MS ?? 0);
  const jitter = Number(process.env.NET_JITTER_MS ?? 0);
  if (!(base > 0) && !(jitter > 0)) return 0;
  const swing = (Math.random() * 2 - 1) * (Number.isFinite(jitter) ? jitter : 0);
  return Math.max(0, (Number.isFinite(base) ? base : 0) + swing);
}

function netDrop(): boolean {
  const loss = Number(process.env.NET_LOSS ?? 0);
  return loss > 0 && Math.random() < loss;
}

function ship(socket: WebSocket, payload: string | Uint8Array): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  if (netDrop()) return;
  const body = typeof payload === 'string' ? payload : Buffer.from(payload);
  const delay = netDelay();
  const send = (): void => {
    if (socket.readyState === WebSocket.OPEN) socket.send(body);
  };
  if (delay <= 0) send();
  else setTimeout(send, delay);
}

interface Seat {
  faction: Faction;
  seat: 'player' | 'enemy';
  token: string;
  socket: WebSocket | null;
  disconnectedAt: number | null;
  abandon: boolean;
  ackedTick: number;
  wantKeyframe: boolean;
  log: CommandLog;
  nextSeq: number;
  held: Map<number, { clientTick: number; raw: unknown; at: number }>;
  bot: boolean;
  difficulty: AiDifficulty | null;
  aiNext: number;
}

/**
 * 一个房间一份模拟。进程里只有房间表，没有跨房间的对局状态，
 * 之后可以把房间号粘到不同机器上。
 */
class Room {
  readonly sim: Simulation;
  readonly createdAt = Date.now();
  player: Seat | null = null;
  enemy: Seat | null = null;
  endedAt: number | null = null;
  private timer: NodeJS.Timeout | null = null;
  private nextAt = 0;
  private pulse = 0;
  private snapSerial = 0;
  private readonly tickMs: number;
  private readonly snapshotEvery: number;
  private history = new Map<number, Snapshot>();
  private historyOrder: number[] = [];
  private summarized = false;
  tickMsTotal = 0;
  tickSamples = 0;

  constructor(
    readonly id: string,
    seed: number,
  ) {
    this.sim = new Simulation(seed, TICK_HZ);
    this.sim.setupMatch();
    this.tickMs = 1000 / TICK_HZ;
    this.snapshotEvery = Math.max(1, Math.round(TICK_HZ / SNAPSHOT_HZ));
    this.nextAt = Date.now() + this.tickMs;
    this.timer = setTimeout(this.loop, this.tickMs);
  }

  private loop = (): void => {
    const now = Date.now();
    let steps = 0;
    while (now >= this.nextAt && steps < 5) {
      if (this.sim.phase === 'playing') {
        try {
          const t0 = performance.now();
          this.sim.step();
          this.tickMsTotal += performance.now() - t0;
          this.tickSamples += 1;
        } catch (err) {
          console.error(`[room ${this.id}] tick failed`, err);
        }
        this.maybeAi(now);
      }
      if (this.sim.phase === 'finished' && this.endedAt == null) {
        this.endedAt = Date.now();
        this.sendSummary();
      }
      this.pulse += 1;
      if (this.pulse % this.snapshotEvery === 0) this.broadcastSnapshot();
      this.expireSeats();
      this.nextAt += this.tickMs;
      steps += 1;
    }
    if (Date.now() - this.nextAt > 1000) this.nextAt = Date.now() + this.tickMs;
    this.timer = setTimeout(this.loop, Math.max(0, this.nextAt - Date.now()));
  };

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const seat of [this.player, this.enemy]) {
      seat?.socket?.close(1000, 'room closed');
    }
  }

  empty(): boolean {
    return !this.player?.socket && !this.enemy?.socket && !this.player && !this.enemy;
  }

  addSeat(which: 'player' | 'enemy', socket: WebSocket): Seat {
    const seat: Seat = {
      faction: which === 'player' ? Faction.Player : Faction.Enemy,
      seat: which,
      token: randomBytes(16).toString('hex'),
      socket,
      disconnectedAt: null,
      abandon: false,
      ackedTick: -1,
      wantKeyframe: true,
      log: new CommandLog(),
      nextSeq: 1,
      held: new Map(),
      bot: false,
      difficulty: null,
      aiNext: 0,
    };
    if (which === 'player') this.player = seat;
    else this.enemy = seat;
    this.attach(seat, socket, false);
    this.maybeStart();
    return seat;
  }

  addBot(difficulty: AiDifficulty): Seat {
    const seat: Seat = {
      faction: Faction.Enemy,
      seat: 'enemy',
      token: '',
      socket: null,
      disconnectedAt: null,
      abandon: false,
      ackedTick: -1,
      wantKeyframe: false,
      log: new CommandLog(),
      nextSeq: 1,
      held: new Map(),
      bot: true,
      difficulty,
      aiNext: 0,
    };
    this.enemy = seat;
    this.maybeStart();
    return seat;
  }

  fillAi(socket: WebSocket, difficulty: AiDifficulty): void {
    const seat = this.seatBySocket(socket);
    if (!seat || seat.seat !== 'player' || this.sim.phase !== 'waiting') return;
    if (this.enemy?.socket || this.enemy?.bot) return;
    this.addBot(difficulty);
  }

  seatByToken(token: string): Seat | null {
    if (this.player?.token === token && !this.player.abandon) return this.player;
    if (this.enemy?.token === token && !this.enemy.abandon) return this.enemy;
    return null;
  }

  seatBySocket(socket: WebSocket): Seat | null {
    if (this.player?.socket === socket) return this.player;
    if (this.enemy?.socket === socket) return this.enemy;
    return null;
  }

  bind(seat: Seat, socket: WebSocket): void {
    const rejoined = seat.disconnectedAt != null;
    this.attach(seat, socket, rejoined);
    this.maybeStart();
  }

  private attach(seat: Seat, socket: WebSocket, rejoined: boolean): void {
    if (seat.socket && seat.socket !== socket) seat.socket.close(4000, 'replaced');
    seat.socket = socket;
    seat.disconnectedAt = null;
    seat.abandon = false;
    seat.wantKeyframe = true;
    const snapshot = this.sim.snapshot();
    this.remember(snapshot);
    this.send(socket, {
      t: 'welcome',
      roomId: this.id,
      seat: seat.seat,
      token: seat.token,
      tickHz: TICK_HZ,
      snapshotHz: SNAPSHOT_HZ,
      reconnectMs: RECONNECT_MS,
      snapshot,
    });
    if (this.sim.phase === 'finished') this.sendSummary();
    if (rejoined) this.say('对手已重连');
    else if (this.sim.phase === 'waiting') this.sayTo(socket, '已进入房间，等待对手');
    else if (this.enemy?.bot) this.sayTo(socket, `电脑对手（${this.enemy.difficulty === 'easy' ? '简单' : '普通'}）已就位`);
  }

  onClose(socket: WebSocket): void {
    const seat = this.seatBySocket(socket);
    if (!seat) return;
    seat.socket = null;
    if (this.sim.phase === 'waiting') {
      if (seat.seat === 'player') this.player = null;
      else this.enemy = null;
      this.say('有玩家离开了等待中的房间');
      return;
    }
    seat.disconnectedAt = Date.now();
    this.say(`对手断开连接，${Math.round(RECONNECT_MS / 1000)} 秒内可重连`);
  }

  onCommand(socket: WebSocket, seqRaw: unknown, clientTickRaw: unknown, raw: unknown): void {
    const seat = this.seatBySocket(socket);
    if (!seat) return;
    const seq = readSeq(seqRaw);
    const clientTick = readClientTick(clientTickRaw);
    if (seq == null) {
      this.send(socket, { t: 'nack', seq: 0, tick: this.sim.tick, clientTick, reason: '无法识别的指令' });
      return;
    }
    const prior = seat.log.recall(seq);
    if (prior) {
      this.reply(socket, seq, prior.tick, prior.clientTick, prior.ok, prior.reason);
      return;
    }
    if (seq < seat.nextSeq) {
      this.send(socket, { t: 'nack', seq, tick: this.sim.tick, clientTick, reason: '指令已过期' });
      return;
    }
    if (seq !== seat.nextSeq) {
      if (!seat.held.has(seq)) seat.held.set(seq, { clientTick, raw, at: Date.now() });
      setTimeout(() => {
        if (seat.socket) this.drainCommands(seat, seat.socket);
      }, 520);
      this.drainCommands(seat, socket);
      return;
    }
    this.applyCommand(seat, socket, seq, clientTick, raw);
    seat.nextSeq += 1;
    this.drainCommands(seat, socket);
  }

  /** 抖动可能把后发的序号先送到。先按 seq 排好，缺号超过 0.5 秒就跳过。 */
  private drainCommands(seat: Seat, socket: WebSocket): void {
    const now = Date.now();
    while (seat.held.size > 0) {
      const ready = seat.held.get(seat.nextSeq);
      if (ready) {
        seat.held.delete(seat.nextSeq);
        this.applyCommand(seat, socket, seat.nextSeq, ready.clientTick, ready.raw);
        seat.nextSeq += 1;
        continue;
      }
      let smallest = Infinity;
      for (const key of seat.held.keys()) smallest = Math.min(smallest, key);
      const waiting = seat.held.get(smallest);
      if (!waiting || now - waiting.at < 500) return;
      seat.nextSeq = smallest;
    }
  }

  private applyCommand(seat: Seat, socket: WebSocket | null, seq: number, clientTick: number, raw: unknown): void {
    const prior = seat.log.recall(seq);
    if (prior) {
      this.reply(socket, seq, prior.tick, prior.clientTick, prior.ok, prior.reason);
      return;
    }
    const now = Date.now();
    if (!seat.log.allow(now)) {
      const result = { ok: false, reason: '指令过于频繁' };
      seat.log.note(seq, this.sim.tick, clientTick, result, now);
      this.reply(socket, seq, this.sim.tick, clientTick, false, result.reason);
      return;
    }
    const command = parseCommand(raw);
    if (!command) {
      const result = { ok: false, reason: '无法识别的指令' };
      seat.log.note(seq, this.sim.tick, clientTick, result, now);
      this.reply(socket, seq, this.sim.tick, clientTick, false, result.reason);
      return;
    }
    const result = this.sim.submit(seat.faction, command);
    seat.log.note(seq, this.sim.tick, clientTick, result, now);
    this.reply(socket, seq, this.sim.tick, clientTick, result.ok, result.reason);
  }

  onBaseline(socket: WebSocket, tick: unknown): void {
    const seat = this.seatBySocket(socket);
    if (!seat || typeof tick !== 'number' || !Number.isInteger(tick)) return;
    if (tick < 0 || !this.history.has(tick)) {
      seat.wantKeyframe = true;
      return;
    }
    seat.ackedTick = tick;
    seat.wantKeyframe = false;
  }

  private reply(
    socket: WebSocket | null,
    seq: number,
    tick: number,
    clientTick: number,
    ok: boolean,
    reason?: string,
  ): void {
    if (!socket) return;
    if (ok) this.send(socket, { t: 'ack', seq, tick, clientTick });
    else this.send(socket, { t: 'nack', seq, tick, clientTick, reason: reason ?? '指令被拒绝' });
  }

  private maybeAi(now: number): void {
    for (const seat of [this.player, this.enemy]) {
      if (!seat?.bot || !seat.difficulty || now < seat.aiNext) continue;
      seat.aiNext = now + (seat.difficulty === 'easy' ? 1000 : 500);
      for (const command of planAi(this.sim, seat.faction, seat.difficulty)) {
        const seq = seat.nextSeq++;
        this.applyCommand(seat, null, seq, this.sim.tick, command);
      }
    }
  }

  private maybeStart(): void {
    if (this.sim.phase !== 'waiting') return;
    const enemyReady = Boolean(this.enemy?.socket || this.enemy?.bot);
    if (!this.player?.socket || !enemyReady) return;
    this.sim.startMatch();
    this.nextAt = Date.now() + this.tickMs;
    this.say('对手已加入，战斗开始');
    this.broadcastSnapshot();
  }

  private expireSeats(): void {
    for (const seat of [this.player, this.enemy]) {
      if (!seat || seat.bot || !seat.disconnectedAt || seat.abandon) continue;
      if (Date.now() - seat.disconnectedAt < RECONNECT_MS) continue;
      seat.abandon = true;
      seat.token = '';
      seat.disconnectedAt = null;
      this.sim.forfeit(seat.faction, 'disconnect');
      this.say('对手断线超时，判定落败');
    }
  }

  private sendSummary(): void {
    if (this.summarized) return;
    this.summarized = true;
    const message: ServerMessage = { t: 'summary', summary: this.sim.summary() };
    for (const seat of [this.player, this.enemy]) {
      if (seat?.socket) this.send(seat.socket, message);
    }
  }

  private remember(snap: Snapshot): void {
    if (this.history.has(snap.tick)) return;
    this.history.set(snap.tick, snap);
    this.historyOrder.push(snap.tick);
    const min = snap.tick - this.sim.tickHz * 5;
    while (this.historyOrder.length > 0 && this.historyOrder[0] < min) {
      const old = this.historyOrder.shift();
      if (old != null) this.history.delete(old);
    }
  }

  private broadcastSnapshot(): void {
    let snap = this.history.get(this.sim.tick);
    if (!snap) {
      snap = this.sim.snapshot();
      this.remember(snap);
    }
    this.snapSerial += 1;
    const periodic = this.snapSerial % Math.max(1, SNAPSHOT_HZ * 2) === 0;
    for (const seat of [this.player, this.enemy]) {
      if (!seat?.socket) continue;
      const base = this.history.get(seat.ackedTick);
      const keyframe = seat.wantKeyframe || !base || periodic;
      const bytes = keyframe || !base ? encodeKeyframe(snap) : encodeDelta(base, snap);
      ship(seat.socket, bytes);
    }
  }

  private say(text: string): void {
    const message: ServerMessage = { t: 'system', text };
    for (const seat of [this.player, this.enemy]) {
      if (seat?.socket) this.send(seat.socket, message);
    }
  }

  private sayTo(socket: WebSocket, text: string): void {
    this.send(socket, { t: 'system', text });
  }

  send(socket: WebSocket, message: ServerMessage): void {
    ship(socket, JSON.stringify(message));
  }
}

class RoomManager {
  private rooms = new Map<string, Room>();

  get size(): number {
    return this.rooms.size;
  }

  join(socket: WebSocket, roomCode?: string, token?: string, versus?: 'ai' | 'pvp', difficulty?: AiDifficulty): void {
    if (versus === 'ai' && !token) {
      const room = this.create(this.freshCode());
      this.bindSocket(room, socket);
      room.addSeat('player', socket);
      room.addBot(difficulty === 'easy' ? 'easy' : 'normal');
      return;
    }
    const code = roomCode?.trim().toUpperCase();
    if (token && code) {
      const room = this.rooms.get(code);
      const seat = room?.seatByToken(token);
      if (!room || !seat) {
        send(socket, { t: 'reject', reason: '重连失败：房间不存在或凭证已失效' });
        socket.close();
        return;
      }
      this.bindSocket(room, socket);
      room.bind(seat, socket);
      return;
    }

    if (code) {
      let room = this.rooms.get(code);
      if (!room) {
        room = this.create(code);
        this.bindSocket(room, socket);
        room.addSeat('player', socket);
        return;
      }
      if (room.sim.phase !== 'waiting') {
        send(socket, { t: 'reject', reason: '对局已开始，请用原凭证重连' });
        socket.close();
        return;
      }
      this.bindSocket(room, socket);
      if (!room.player) room.addSeat('player', socket);
      else if (!room.enemy) room.addSeat('enemy', socket);
      else {
        send(socket, { t: 'reject', reason: '房间已满' });
        socket.close();
      }
      return;
    }

    for (const room of this.rooms.values()) {
      if (room.sim.phase === 'waiting' && room.player?.socket && !room.enemy) {
        this.bindSocket(room, socket);
        room.addSeat('enemy', socket);
        return;
      }
    }
    const room = this.create(this.freshCode());
    this.bindSocket(room, socket);
    room.addSeat('player', socket);
  }

  private create(id: string): Room {
    const room = new Room(id, randomInt(1, 2 ** 31 - 1));
    this.rooms.set(id, room);
    console.log(`[room] create ${id}`);
    return room;
  }

  private freshCode(): string {
    for (let i = 0; i < 20; i++) {
      let code = '';
      for (let n = 0; n < 4; n++) code += ALPHABET[randomInt(ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
    return randomBytes(3).toString('hex').toUpperCase();
  }

  private bindSocket(room: Room, socket: WebSocket): void {
    const sockets = socketRoom.get(socket);
    if (sockets && sockets !== room) return;
    socketRoom.set(socket, room);
  }

  onClose(socket: WebSocket): void {
    const room = socketRoom.get(socket);
    socketRoom.delete(socket);
    room?.onClose(socket);
  }

  get(id: string): Room | undefined {
    return this.rooms.get(id);
  }

  closeAll(): void {
    for (const [id, room] of this.rooms) {
      room.stop();
      this.rooms.delete(id);
    }
  }

  sweep(): void {
    const now = Date.now();
    for (const [id, room] of this.rooms) {
      const finishedLongAgo = room.endedAt != null && now - room.endedAt > 60_000;
      const waitingTooLong = room.sim.phase === 'waiting' && now - room.createdAt > ROOM_TTL_MS;
      const abandoned = room.sim.phase !== 'waiting'
        && !room.player?.socket && !room.enemy?.socket
        && (room.player?.abandon || !room.player)
        && (room.enemy?.abandon || !room.enemy);
      if (finishedLongAgo || waitingTooLong || room.empty() || abandoned) {
        room.stop();
        this.rooms.delete(id);
        console.log(`[room] close ${id}`);
      }
    }
  }
}

const socketRoom = new Map<WebSocket, Room>();
export const manager = new RoomManager();

function send(socket: WebSocket, message: ServerMessage): void {
  ship(socket, JSON.stringify(message));
}

const httpServer = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: manager.size }));
    return;
  }
  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({ server: httpServer });

wss.on('connection', (socket) => {
  socket.on('message', (data, isBinary) => {
    if (isBinary) return;
    const text = data.toString();
    if (text.length > 65536) return;
    const delay = netDelay();
    const run = (): void => {
      if (socket.readyState !== WebSocket.OPEN || netDrop()) return;
      let message: ClientMessage;
      try {
        message = JSON.parse(text) as ClientMessage;
      } catch {
        return;
      }
      if (message.t === 'join') {
        const difficulty = message.difficulty === 'easy' || message.difficulty === 'normal' ? message.difficulty : undefined;
        manager.join(socket, message.roomCode, message.token, message.versus, difficulty);
        return;
      }
      const room = socketRoom.get(socket);
      if (!room) return;
      if (message.t === 'command') room.onCommand(socket, message.seq, message.clientTick, message.command);
      if (message.t === 'baseline') room.onBaseline(socket, message.tick);
      if (message.t === 'fill-ai') {
        const difficulty = message.difficulty === 'easy' ? 'easy' : 'normal';
        room.fillAi(socket, difficulty);
      }
      if (message.t === 'ping') {
        send(socket, { t: 'pong', clientTime: message.clientTime, serverNow: Date.now(), tick: room.sim.tick });
      }
    };
    if (delay <= 0) run();
    else setTimeout(run, delay);
  });
  socket.on('close', () => manager.onClose(socket));
  socket.on('error', () => manager.onClose(socket));
});

let sweepTimer: NodeJS.Timeout | null = null;

export function startServer(port = PORT): void {
  if (httpServer.listening) return;
  sweepTimer = setInterval(() => manager.sweep(), 5000);
  httpServer.listen(port, '0.0.0.0', () => {
    const latency = Number(process.env.NET_LATENCY_MS ?? 0);
    const jitter = Number(process.env.NET_JITTER_MS ?? 0);
    const loss = Number(process.env.NET_LOSS ?? 0);
    const net = latency > 0 || jitter > 0 || loss > 0
      ? ` net=${latency}±${jitter}ms loss=${loss}`
      : '';
    console.log(
      `[server] ws://0.0.0.0:${port} tick=${TICK_HZ}Hz snapshot=${SNAPSHOT_HZ}Hz reconnect=${RECONNECT_MS}ms${net}`,
    );
  });
}

export function stopServer(): Promise<void> {
  if (sweepTimer) clearInterval(sweepTimer);
  sweepTimer = null;
  manager.closeAll();
  wss.close();
  return new Promise((resolve) => {
    if (!httpServer.listening) resolve();
    else httpServer.close(() => resolve());
  });
}

if (process.env.FW_NO_LISTEN !== '1') startServer();
