import type { ClientCommand, ServerMessage, Snapshot } from '@fw/sim';

const STORAGE_KEY = 'fw-reconnect';
const ACCOUNT_KEY = 'fw-account';

export function defaultWsUrl(): string {
  const fromQuery = new URLSearchParams(location.search).get('ws');
  if (fromQuery) return fromQuery;
  const configured = import.meta.env.VITE_WS_URL;
  if (configured) return configured;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.hostname}:2567`;
}

export interface SavedSeat {
  roomId: string;
  token: string;
}

export class NetClient {
  roomId = '';
  token = '';
  seat: 'player' | 'enemy' | null = null;
  reconnectMs = 20_000;

  onWelcome: ((message: Extract<ServerMessage, { t: 'welcome' }>) => void) | null = null;
  onSnapshot: ((snapshot: Snapshot) => void) | null = null;
  onAck: ((seq: number, ok: boolean, reason?: string) => void) | null = null;
  onSystem: ((text: string) => void) | null = null;
  onReject: ((reason: string) => void) | null = null;
  onStatus: ((text: string) => void) | null = null;

  private socket: WebSocket | null = null;
  private url = '';
  private seq = 1;
  private pending: { roomCode?: string; token?: string; ticket?: string } | null = null;
  private reconnectTimer = 0;
  private droppedAt = 0;
  private allowReconnect = false;
  private manualClose = false;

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
    };
    this.manualClose = false;
    this.allowReconnect = false;
    void this.openWithTicket();
  }

  sendCommand(command: ClientCommand): number {
    const seq = this.seq++;
    this.send({ t: 'command', seq, command });
    return seq;
  }

  close(): void {
    this.manualClose = true;
    this.allowReconnect = false;
    window.clearTimeout(this.reconnectTimer);
    this.socket?.close();
  }

  private async openWithTicket(): Promise<void> {
    if (!this.pending?.token) {
      try {
        this.pending = { ...this.pending, ticket: await this.fetchTicket() };
      } catch {
        this.onReject?.('无法获取进房凭证');
        this.onStatus?.('无法获取进房凭证');
        return;
      }
    }
    this.open();
  }

  private async fetchTicket(): Promise<string> {
    const http = this.url.replace(/^ws/, 'http');
    const accountId = sessionStorage.getItem(ACCOUNT_KEY) ?? undefined;
    const response = await fetch(`${http}/ticket`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountId }),
    });
    if (!response.ok) throw new Error('ticket http');
    const body = await response.json() as { ticket?: string; accountId?: string };
    if (!body.ticket) throw new Error('ticket missing');
    if (body.accountId) sessionStorage.setItem(ACCOUNT_KEY, body.accountId);
    return body.ticket;
  }

  private open(): void {
    this.socket?.close();
    const socket = new WebSocket(this.url);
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
        ticket: pending.ticket,
      }));
    });
    socket.addEventListener('message', (event) => {
      if (this.socket !== socket) return;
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
      this.pending = { roomCode: message.roomId, token: message.token };
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
        roomId: message.roomId,
        token: message.token,
      }));
      this.onWelcome?.(message);
      this.onSnapshot?.(message.snapshot);
      return;
    }
    if (message.t === 'snapshot') this.onSnapshot?.(message.snapshot);
    if (message.t === 'ack') this.onAck?.(message.seq, message.ok, message.reason);
    if (message.t === 'system') this.onSystem?.(message.text);
    if (message.t === 'reject') {
      this.allowReconnect = false;
      NetClient.clearSaved();
      this.onReject?.(message.reason);
    }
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
