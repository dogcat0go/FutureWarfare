import { SnapshotBuffer, type ClientCommand, type MatchSummary, type ServerMessage, type Snapshot } from '@fw/sim';

const STORAGE_KEY = 'fw-reconnect';

export function defaultWsUrl(): string {
  const configured = import.meta.env.VITE_WS_URL;
  if (configured) return configured;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.hostname}:2567`;
}

export interface SavedSeat {
  roomId: string;
  token: string;
}

interface Outbound {
  seq: number;
  clientTick: number;
  command: ClientCommand;
}

export class NetClient {
  roomId = '';
  token = '';
  seat: 'player' | 'enemy' | null = null;
  reconnectMs = 20_000;

  onWelcome: ((message: Extract<ServerMessage, { t: 'welcome' }>) => void) | null = null;
  onSnapshot: ((snapshot: Snapshot) => void) | null = null;
  onAck: ((seq: number, tick: number, clientTick: number) => void) | null = null;
  onNack: ((seq: number, tick: number, reason: string) => void) | null = null;
  onSystem: ((text: string) => void) | null = null;
  onReject: ((reason: string) => void) | null = null;
  onSummary: ((summary: MatchSummary) => void) | null = null;
  onStatus: ((text: string) => void) | null = null;

  private socket: WebSocket | null = null;
  private url = '';
  private seq = 1;
  private pending: {
    roomCode?: string;
    token?: string;
    versus?: 'ai' | 'pvp';
    difficulty?: 'easy' | 'normal';
  } | null = null;
  private reconnectTimer = 0;
  private droppedAt = 0;
  private allowReconnect = false;
  private manualClose = false;
  private buffer = new SnapshotBuffer();
  private ackedTick = -1;
  private outbox: Outbound[] = [];
  private tickHz = 20;
  private snapTick = 0;
  private snapAt = 0;

  static loadSaved(): SavedSeat | null {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as SavedSeat;
      if (!parsed.roomId || !parsed.token) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  static clearSaved(): void {
    sessionStorage.removeItem(STORAGE_KEY);
  }

  connect(url: string): void {
    this.url = url;
  }

  join(roomCode?: string, token?: string): void {
    this.pending = {
      roomCode: roomCode?.trim().toUpperCase() || undefined,
      token,
      versus: 'pvp',
    };
    this.manualClose = false;
    this.allowReconnect = false;
    this.open();
  }

  joinAi(difficulty: 'easy' | 'normal'): void {
    this.pending = { versus: 'ai', difficulty };
    this.manualClose = false;
    this.allowReconnect = false;
    this.open();
  }

  fillAi(difficulty: 'easy' | 'normal'): void {
    this.send({ t: 'fill-ai', difficulty });
  }

  sendCommand(command: ClientCommand): number {
    const seq = this.seq++;
    const item: Outbound = { seq, clientTick: this.estimateTick(), command };
    this.outbox.push(item);
    this.send({ t: 'command', seq: item.seq, clientTick: item.clientTick, command });
    return seq;
  }

  close(): void {
    this.manualClose = true;
    this.allowReconnect = false;
    window.clearTimeout(this.reconnectTimer);
    this.socket?.close();
  }

  private open(): void {
    this.socket?.close();
    const socket = new WebSocket(this.url);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    this.onStatus?.('正在连接服务器…');
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return;
      this.onStatus?.('已连接');
      const pending = this.pending ?? {};
      socket.send(JSON.stringify({
        t: 'join',
        roomCode: pending.roomCode,
        token: pending.token,
        versus: pending.versus,
        difficulty: pending.difficulty,
      }));
    });
    socket.addEventListener('message', (event) => {
      if (this.socket !== socket) return;
      if (event.data instanceof ArrayBuffer) {
        this.onBinary(new Uint8Array(event.data));
        return;
      }
      this.onMessage(String(event.data));
    });
    socket.addEventListener('close', () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.scheduleReconnect();
    });
    socket.addEventListener('error', () => {
      this.onStatus?.('连接出错');
    });
  }

  private onBinary(buf: Uint8Array): void {
    const result = this.buffer.apply(buf);
    if (result.status === 'missing-base') {
      this.send({ t: 'baseline', tick: -1 });
      return;
    }
    if (result.status !== 'applied') return;
    this.noteTick(result.snapshot);
    this.onSnapshot?.(result.snapshot);
    if (result.snapshot.tick !== this.ackedTick) {
      this.ackedTick = result.snapshot.tick;
      this.send({ t: 'baseline', tick: this.ackedTick });
    }
  }

  private onMessage(raw: string): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }
    if (message.t === 'welcome') {
      this.roomId = message.roomId;
      this.token = message.token;
      this.seat = message.seat;
      this.reconnectMs = message.reconnectMs;
      this.allowReconnect = true;
      this.droppedAt = 0;
      this.pending = { roomCode: message.roomId, token: message.token, versus: 'pvp' };
      this.buffer.reset(message.snapshot);
      this.ackedTick = message.snapshot.tick;
      this.noteTick(message.snapshot);
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
        roomId: message.roomId,
        token: message.token,
      }));
      this.onWelcome?.(message);
      this.onSnapshot?.(message.snapshot);
      this.send({ t: 'baseline', tick: message.snapshot.tick });
      for (const item of this.outbox) {
        this.send({ t: 'command', seq: item.seq, clientTick: item.clientTick, command: item.command });
      }
      return;
    }
    if (message.t === 'ack') {
      this.forget(message.seq);
      this.onAck?.(message.seq, message.tick, message.clientTick);
    }
    if (message.t === 'nack') {
      this.forget(message.seq);
      this.onNack?.(message.seq, message.tick, message.reason);
    }
    if (message.t === 'summary') this.onSummary?.(message.summary);
    if (message.t === 'system') this.onSystem?.(message.text);
    if (message.t === 'reject') {
      this.allowReconnect = false;
      NetClient.clearSaved();
      this.onReject?.(message.reason);
    }
  }

  private forget(seq: number): void {
    this.outbox = this.outbox.filter((item) => item.seq !== seq);
  }

  private noteTick(snap: Snapshot): void {
    this.tickHz = snap.tickHz || 20;
    this.snapTick = snap.tick;
    this.snapAt = performance.now();
  }

  private estimateTick(): number {
    if (!this.snapAt) return 0;
    const ahead = ((performance.now() - this.snapAt) / 1000) * this.tickHz;
    return Math.max(0, Math.round(this.snapTick + ahead));
  }

  private scheduleReconnect(): void {
    if (this.manualClose || !this.allowReconnect || !this.token || !this.roomId) {
      this.onStatus?.('连接已断开');
      return;
    }
    if (!this.droppedAt) this.droppedAt = performance.now();
    if (performance.now() - this.droppedAt > this.reconnectMs) {
      this.allowReconnect = false;
      NetClient.clearSaved();
      this.onReject?.('重连超时');
      return;
    }
    this.onStatus?.('连接中断，正在重连…');
    this.pending = { roomCode: this.roomId, token: this.token };
    window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = window.setTimeout(() => this.open(), 700);
  }

  private send(payload: unknown): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(payload));
    }
  }
}
