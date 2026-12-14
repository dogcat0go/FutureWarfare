import type { Faction } from './math';
import type { ProductionKind } from './constants';

export interface MoveCommand {
  type: 'move' | 'attackMove';
  unitIds: number[];
  x: number;
  z: number;
  queue?: boolean;
}

export type ClientCommand =
  | MoveCommand
  | { type: 'stop'; unitIds: number[] }
  | { type: 'attack'; entityIds: number[]; targetId: number }
  | { type: 'produce'; kind: ProductionKind }
  | { type: 'surrender' };

export type EndReason = 'hq' | 'wipe' | 'surrender' | 'disconnect';

export interface MatchSummary {
  winner: Faction | null;
  reason: EndReason | null;
  seconds: number;
  kills: { player: number; enemy: number };
  losses: { player: number; enemy: number };
  produced: { player: number; enemy: number };
  /** 终局时仍占着的矿点数。 */
  pointsOwned: { player: number; enemy: number };
  /** 本局从基地和矿点拿到的资源，含保底。 */
  gathered: { player: number; enemy: number };
}

export type CapturePresence = 'none' | 'player' | 'enemy' | 'both';

export interface CapturePointSnap {
  id: number;
  owner: Faction;
  /** 当前进度条属于谁。中立表示条是空的。 */
  holder: Faction;
  presence: CapturePresence;
  /** 0 到 1，线上量化成 0–255。 */
  progress: number;
}

export interface SnapshotEntity {
  id: number;
  kind: 'unit' | 'building';
  defId: string;
  faction: Faction;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  targetId: number | null;
}

/** 发射时确定的落点与命中 tick。不是逐 tick 位置。 */
export interface ProjectileSpawn {
  id: number;
  profileId: string;
  ox: number;
  oy: number;
  oz: number;
  ix: number;
  iy: number;
  iz: number;
  spawnTick: number;
  impactTick: number;
  explosionRadius: number;
}

export interface Snapshot {
  tick: number;
  tickHz: number;
  phase: 'waiting' | 'playing' | 'finished';
  winner: Faction | null;
  resources: { player: number; enemy: number };
  barracks: { player: boolean; enemy: boolean };
  points?: CapturePointSnap[];
  entities: SnapshotEntity[];
  projectiles: ProjectileSpawn[];
  events: ProjectileSpawn[];
}

export type ClientMessage =
  | { t: 'join'; roomCode?: string; token?: string; versus?: 'ai' | 'pvp'; difficulty?: 'easy' | 'normal' }
  | { t: 'command'; seq: number; clientTick: number; command: ClientCommand }
  | { t: 'baseline'; tick: number }
  | { t: 'fill-ai'; difficulty?: 'easy' | 'normal' }
  | { t: 'ping'; clientTime: number };

export type ServerMessage =
  | {
    t: 'welcome';
    roomId: string;
    seat: 'player' | 'enemy';
    token: string;
    tickHz: number;
    snapshotHz: number;
    reconnectMs: number;
    snapshot: Snapshot;
  }
  | { t: 'ack'; seq: number; tick: number; clientTick: number }
  | { t: 'nack'; seq: number; tick: number; clientTick: number; reason: string }
  | { t: 'system'; text: string }
  | { t: 'pong'; clientTime: number; serverNow: number; tick: number }
  | { t: 'summary'; summary: MatchSummary }
  | { t: 'reject'; reason: string };

export interface CommandResult {
  ok: boolean;
  reason?: string;
}

function isNum(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

function idList(raw: unknown, max = 64): number[] | null {
  if (!Array.isArray(raw)) return null;
  const out: number[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    if (!isNum(item) || !Number.isInteger(item) || item <= 0 || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= max) break;
  }
  return out.length > 0 ? out : null;
}

function coord(n: unknown): number | null {
  if (!isNum(n) || Math.abs(n) > 100_000) return null;
  return n;
}

export function parseCommand(raw: unknown): ClientCommand | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.type === 'surrender') return { type: 'surrender' };
  if (o.type === 'produce' && (o.kind === 'tank' || o.kind === 'infantry' || o.kind === 'aircraft')) {
    return { type: 'produce', kind: o.kind };
  }
  if (o.type === 'attack' && Array.isArray(o.entityIds) && isNum(o.targetId) && Number.isInteger(o.targetId)) {
    const entityIds = idList(o.entityIds);
    if (!entityIds) return null;
    return { type: 'attack', entityIds, targetId: o.targetId };
  }
  if (o.type === 'stop') {
    const unitIds = idList(o.unitIds);
    if (!unitIds) return null;
    return { type: 'stop', unitIds };
  }
  if (o.type === 'move' || o.type === 'attackMove') {
    const unitIds = idList(o.unitIds);
    const x = coord(o.x);
    const z = coord(o.z);
    if (!unitIds || x == null || z == null) return null;
    return {
      type: o.type,
      unitIds,
      x,
      z,
      queue: o.queue === true,
    };
  }
  return null;
}

export function readSeq(n: unknown): number | null {
  if (!isNum(n) || !Number.isInteger(n) || n <= 0 || n > 1_000_000_000) return null;
  return n;
}

export function readClientTick(n: unknown): number {
  if (!isNum(n)) return 0;
  return Math.max(0, Math.min(1_000_000_000, Math.round(n)));
}
