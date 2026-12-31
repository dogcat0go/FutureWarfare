import { createServer } from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import {
  Faction,
  Simulation,
  parseCommand,
  type ClientMessage,
  type ServerMessage,
} from '@fw/sim';
import {
  COMMAND_GAP_MS,
  IDLE_MS,
  PRODUCE_COOLDOWN_MS,
  TicketBook,
  normalizeAccountId,
} from './session';

const PORT = Number(process.env.PORT ?? 2567);
const TICK_HZ = Number(process.env.TICK_HZ ?? 20);
const SNAPSHOT_HZ = Number(process.env.SNAPSHOT_HZ ?? 10);
const RECONNECT_MS = Number(process.env.RECONNECT_MS ?? 20_000);
const ROOM_TTL_MS = Number(process.env.ROOM_TTL_MS ?? 10 * 60_000);
const SEQ_HISTORY_LIMIT = 256;
const TICKET_BODY_LIMIT = 4096;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface Seat {
  faction: Faction;
  seat: 'player' | 'enemy';
  token: string;
  accountId: string;
  socket: WebSocket | null;
  disconnectedAt: number | null;
  abandon: boolean;
  seenSeq: Set<number>;
  lastActionAt: number;
  lastCommandAt: number;
  lastProduceAt: number;
  pingCount: number;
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
  private readonly tickMs: number;
  private readonly snapshotEvery: number;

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
          this.sim.step();
        } catch (err) {
          console.error(`[room ${this.id}] tick failed`, err);
        }
      }
      if (this.sim.phase === 'finished' && this.endedAt == null) this.endedAt = Date.now();
      this.pulse += 1;
      if (this.pulse % this.snapshotEvery === 0) this.broadcastSnapshot();
      this.expireSeats();
      this.expireIdle();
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

  addSeat(which: 'player' | 'enemy', socket: WebSocket, accountId: string): Seat {
    const now = Date.now();
    const seat: Seat = {
      faction: which === 'player' ? Faction.Player : Faction.Enemy,
      seat: which,
      token: randomBytes(16).toString('hex'),
      accountId,
      socket,
      disconnectedAt: null,
      abandon: false,
      seenSeq: new Set(),
      lastActionAt: now,
      lastCommandAt: 0,
      lastProduceAt: 0,
      pingCount: 0,
    };
    if (which === 'player') this.player = seat;
    else this.enemy = seat;
    this.attach(seat, socket, false);
    this.maybeStart();
    return seat;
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
    seat.lastActionAt = Date.now();
    this.send(socket, {
      t: 'welcome',
      roomId: this.id,
      seat: seat.seat,
      token: seat.token,
      tickHz: TICK_HZ,
      snapshotHz: SNAPSHOT_HZ,
      reconnectMs: RECONNECT_MS,
      snapshot: this.sim.snapshot(),
    });
    if (rejoined) this.say('对手已重连');
    else if (this.sim.phase === 'waiting') this.sayTo(socket, '已进入房间，等待对手');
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

  onCommand(socket: WebSocket, seq: number, raw: unknown): void {
    const seat = this.seatBySocket(socket);
    if (!seat) return;
    if (!Number.isFinite(seq)) {
      this.send(socket, { t: 'ack', seq, ok: false, reason: '无法识别的指令' });
      return;
    }
    if (seat.seenSeq.has(seq)) {
      this.send(socket, { t: 'ack', seq, ok: false, reason: '重复请求' });
      return;
    }
    seat.seenSeq.add(seq);
    if (seat.seenSeq.size > SEQ_HISTORY_LIMIT) {
      const oldest = seat.seenSeq.values().next().value;
      if (oldest != null) seat.seenSeq.delete(oldest);
    }
    const command = parseCommand(raw);
    if (!command) {
      this.send(socket, { t: 'ack', seq, ok: false, reason: '无法识别的指令' });
      return;
    }
    const now = Date.now();
    if (this.isIdleBot(seat, now)) {
      this.send(socket, { t: 'ack', seq, ok: false, reason: '长时间无操作' });
      return;
    }
    if (now - seat.lastCommandAt < COMMAND_GAP_MS) {
      this.send(socket, { t: 'ack', seq, ok: false, reason: '操作过于频繁' });
      return;
    }
    if (command.type === 'produce' && now - seat.lastProduceAt < PRODUCE_COOLDOWN_MS) {
      this.send(socket, { t: 'ack', seq, ok: false, reason: '冷却中' });
      return;
    }
    seat.lastCommandAt = now;
    seat.lastActionAt = now;
    const result = this.sim.submit(seat.faction, command);
    if (result.ok && command.type === 'produce') seat.lastProduceAt = now;
    this.send(socket, { t: 'ack', seq, ok: result.ok, reason: result.reason });
  }

  onPing(socket: WebSocket, clientTime: number): void {
    const seat = this.seatBySocket(socket);
    if (!seat) return;
    seat.pingCount += 1;
    if (this.isIdleBot(seat, Date.now())) {
      this.send(socket, { t: 'reject', reason: '长时间无操作' });
      socket.close();
      return;
    }
    this.send(socket, { t: 'pong', clientTime, serverNow: Date.now(), tick: this.sim.tick });
  }

  private isIdleBot(seat: Seat, now: number): boolean {
    return this.sim.phase === 'playing'
      && seat.pingCount > 0
      && now - seat.lastActionAt > IDLE_MS;
  }

  private maybeStart(): void {
    if (this.sim.phase !== 'waiting') return;
    if (!this.player?.socket || !this.enemy?.socket) return;
    this.sim.startMatch();
    this.nextAt = Date.now() + this.tickMs;
    this.say('对手已加入，战斗开始');
    this.broadcastSnapshot();
  }

  private expireSeats(): void {
    for (const seat of [this.player, this.enemy]) {
      if (!seat?.disconnectedAt || seat.abandon) continue;
      if (Date.now() - seat.disconnectedAt < RECONNECT_MS) continue;
      seat.abandon = true;
      seat.token = '';
      seat.disconnectedAt = null;
      this.say('对手重连超时，其单位仍留在战场上');
    }
  }

  private expireIdle(): void {
    if (this.sim.phase !== 'playing') return;
    const now = Date.now();
    for (const seat of [this.player, this.enemy]) {
      if (!seat?.socket || seat.abandon) continue;
      if (!this.isIdleBot(seat, now)) continue;
      this.send(seat.socket, { t: 'reject', reason: '长时间无操作' });
      seat.socket.close();
    }
  }

  private broadcastSnapshot(): void {
    const message: ServerMessage = { t: 'snapshot', snapshot: this.sim.snapshot() };
    for (const seat of [this.player, this.enemy]) {
      if (seat?.socket) this.send(seat.socket, message);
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
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }
}

class RoomManager {
  private rooms = new Map<string, Room>();
  private tickets = new TicketBook();
  private liveAccount = new Map<string, WebSocket>();

  get size(): number {
    return this.rooms.size;
  }

  issueTicket(accountId: unknown) {
    return this.tickets.issue(normalizeAccountId(accountId));
  }

  sweepTickets(): void {
    this.tickets.sweep();
  }

  join(socket: WebSocket, roomCode?: string, token?: string, ticket?: string): void {
    const code = roomCode?.trim().toUpperCase();
    if (token && code) {
      const room = this.rooms.get(code);
      const seat = room?.seatByToken(token);
      if (!room || !seat) {
        send(socket, { t: 'reject', reason: '重连失败：房间不存在或凭证已失效' });
        socket.close();
        return;
      }
      if (!this.claimAccount(seat.accountId, socket)) return;
      this.bindSocket(room, socket);
      room.bind(seat, socket);
      return;
    }

    const consumed = this.tickets.consume(ticket);
    if (!consumed.ok) {
      send(socket, { t: 'reject', reason: consumed.reason });
      socket.close();
      return;
    }
    if (!this.claimAccount(consumed.accountId, socket)) return;

    if (code) {
      let room = this.rooms.get(code);
      if (!room) {
        room = this.create(code);
        this.bindSocket(room, socket);
        room.addSeat('player', socket, consumed.accountId);
        return;
      }
      if (room.sim.phase !== 'waiting') {
        this.liveAccount.delete(consumed.accountId);
        send(socket, { t: 'reject', reason: '对局已开始，请用原凭证重连' });
        socket.close();
        return;
      }
      this.bindSocket(room, socket);
      if (!room.player) room.addSeat('player', socket, consumed.accountId);
      else if (!room.enemy) room.addSeat('enemy', socket, consumed.accountId);
      else {
        this.liveAccount.delete(consumed.accountId);
        send(socket, { t: 'reject', reason: '房间已满' });
        socket.close();
      }
      return;
    }

    for (const room of this.rooms.values()) {
      if (room.sim.phase === 'waiting' && room.player?.socket && !room.enemy) {
        this.bindSocket(room, socket);
        room.addSeat('enemy', socket, consumed.accountId);
        return;
      }
    }
    const room = this.create(this.freshCode());
    this.bindSocket(room, socket);
    room.addSeat('player', socket, consumed.accountId);
  }

  private claimAccount(accountId: string, socket: WebSocket): boolean {
    const live = this.liveAccount.get(accountId);
    if (live && live !== socket && live.readyState === WebSocket.OPEN) {
      send(socket, { t: 'reject', reason: '该账号已在线' });
      socket.close();
      return false;
    }
    this.liveAccount.set(accountId, socket);
    return true;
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
    for (const [accountId, live] of this.liveAccount) {
      if (live === socket) this.liveAccount.delete(accountId);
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
const manager = new RoomManager();

function send(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function cors(res: { setHeader: (k: string, v: string) => void }): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
}

async function readBody(req: NodeJS.ReadableStream, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > limit) return '';
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const httpServer = createServer(async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: manager.size }));
    return;
  }
  if (req.url === '/ticket' && req.method === 'POST') {
    let accountId: unknown;
    try {
      const raw = await readBody(req, TICKET_BODY_LIMIT);
      accountId = raw ? (JSON.parse(raw) as { accountId?: unknown }).accountId : undefined;
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(manager.issueTicket(accountId)));
    return;
  }
  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({ server: httpServer });

wss.on('connection', (socket) => {
  socket.on('message', (data) => {
    const text = data.toString();
    if (text.length > 65536) return;
    let message: ClientMessage;
    try {
      message = JSON.parse(text) as ClientMessage;
    } catch {
      return;
    }
    if (message.t === 'join') {
      manager.join(socket, message.roomCode, message.token, message.ticket);
      return;
    }
    const room = socketRoom.get(socket);
    if (!room) return;
    if (message.t === 'command') room.onCommand(socket, message.seq, message.command);
    if (message.t === 'ping') room.onPing(socket, message.clientTime);
  });
  socket.on('close', () => manager.onClose(socket));
  socket.on('error', () => manager.onClose(socket));
});

setInterval(() => {
  manager.sweep();
  manager.sweepTickets();
}, 5000);

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(
    `[server] ws://0.0.0.0:${PORT} tick=${TICK_HZ}Hz snapshot=${SNAPSHOT_HZ}Hz reconnect=${RECONNECT_MS}ms idle=${IDLE_MS}ms`,
  );
});
