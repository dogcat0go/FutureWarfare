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

const PORT = Number(process.env.PORT ?? 2567);
const TICK_HZ = Number(process.env.TICK_HZ ?? 20);
const SNAPSHOT_HZ = Number(process.env.SNAPSHOT_HZ ?? 10);
const RECONNECT_MS = Number(process.env.RECONNECT_MS ?? 20_000);
const ROOM_TTL_MS = Number(process.env.ROOM_TTL_MS ?? 10 * 60_000);
const SEQ_HISTORY_LIMIT = 256;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface Seat {
  faction: Faction;
  seat: 'player' | 'enemy';
  token: string;
  socket: WebSocket | null;
  disconnectedAt: number | null;
  abandon: boolean;
  seenSeq: Set<number>;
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
      seenSeq: new Set(),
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
    const result = this.sim.submit(seat.faction, command);
    this.send(socket, { t: 'ack', seq, ok: result.ok, reason: result.reason });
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

  get size(): number {
    return this.rooms.size;
  }

  join(socket: WebSocket, roomCode?: string, token?: string): void {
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
      manager.join(socket, message.roomCode, message.token);
      return;
    }
    const room = socketRoom.get(socket);
    if (!room) return;
    if (message.t === 'command') room.onCommand(socket, message.seq, message.command);
    if (message.t === 'ping') {
      send(socket, { t: 'pong', clientTime: message.clientTime, serverNow: Date.now(), tick: room.sim.tick });
    }
  });
  socket.on('close', () => manager.onClose(socket));
  socket.on('error', () => manager.onClose(socket));
});

setInterval(() => manager.sweep(), 5000);

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(
    `[server] ws://0.0.0.0:${PORT} tick=${TICK_HZ}Hz snapshot=${SNAPSHOT_HZ}Hz reconnect=${RECONNECT_MS}ms`,
  );
});
