import type { Faction } from './math';
import { normalizeProductionKind, type ProductionKind } from './constants';

export interface MoveSlot {
  id: number;
  x: number;
  z: number;
}

export type ClientCommand =
  | { type: 'move'; slots: MoveSlot[] }
  | { type: 'attack'; entityIds: number[]; targetId: number }
  | { type: 'produce'; kind: ProductionKind };

export interface SnapshotEntity {
  id: number;
  kind: 'unit' | 'building';
  defId: string;
  faction: Faction;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** 水平速度，供客户端在快照迟到时短时间外推。 */
  vx: number;
  vz: number;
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
  entities: SnapshotEntity[];
  projectiles: ProjectileSpawn[];
  events: ProjectileSpawn[];
}

export type ClientMessage =
  | { t: 'join'; roomCode?: string; token?: string; loadout?: ProductionKind[] }
  | { t: 'loadout'; kinds: ProductionKind[] }
  | { t: 'command'; seq: number; command: ClientCommand }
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
  | { t: 'snapshot'; snapshot: Snapshot }
  | { t: 'ack'; seq: number; ok: boolean; reason?: string }
  | { t: 'system'; text: string }
  | { t: 'pong'; clientTime: number; serverNow: number; tick: number }
  | { t: 'reject'; reason: string };

export interface CommandResult {
  ok: boolean;
  reason?: string;
}

function isNum(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

export function parseCommand(raw: unknown): ClientCommand | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.type === 'produce' && typeof o.kind === 'string') {
    const kind = normalizeProductionKind(o.kind);
    if (kind) return { type: 'produce', kind };
  }
  if (o.type === 'attack' && Array.isArray(o.entityIds) && isNum(o.targetId)) {
    const entityIds = o.entityIds.filter(isNum).slice(0, 64);
    if (entityIds.length === 0) return null;
    return { type: 'attack', entityIds, targetId: o.targetId };
  }
  if (o.type === 'move' && Array.isArray(o.slots)) {
    const slots: MoveSlot[] = [];
    for (const slot of o.slots.slice(0, 64)) {
      if (!slot || typeof slot !== 'object') continue;
      const s = slot as Record<string, unknown>;
      if (isNum(s.id) && isNum(s.x) && isNum(s.z)) slots.push({ id: s.id, x: s.x, z: s.z });
    }
    if (slots.length === 0) return null;
    return { type: 'move', slots };
  }
  return null;
}
