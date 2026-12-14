import { Faction } from './math';
import type { CapturePointSnap, CapturePresence, ProjectileSpawn, Snapshot, SnapshotEntity } from './protocol';

/** 位置量化到 0.05m，角度 256 档。增量相对客户端已确认的那一帧。 */
const POS_SCALE = 20;
const KEYFRAME = 1;
const DELTA = 2;

const DEFS = [
  'infantry',
  'tank',
  'aircraft',
  'enemy_infantry',
  'enemy_tank',
  'enemy_aircraft',
  'hq',
  'barracks',
  'anti_air',
];

const PROFILES = ['infantry_bullet', 'enemy_bullet', 'tank_shell', 'aa_shell', 'em_wave'];

const M_X = 1;
const M_Y = 2;
const M_Z = 4;
const M_YAW = 8;
const M_HP = 16;
const M_TARGET = 32;
const M_META = 64;
const M_ALL = M_X | M_Y | M_Z | M_YAW | M_HP | M_TARGET | M_META;

interface QEnt {
  id: number;
  def: number;
  kind: number;
  faction: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  target: number;
}

interface QShot {
  id: number;
  profile: number;
  ox: number;
  oy: number;
  oz: number;
  ix: number;
  iy: number;
  iz: number;
  spawnTick: number;
  impactTick: number;
  explosion: number;
}

class Writer {
  private buf = new Uint8Array(256);
  private n = 0;

  private grow(extra: number): void {
    if (this.n + extra <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.n + extra));
    next.set(this.buf);
    this.buf = next;
  }

  u8(value: number): void {
    this.grow(1);
    this.buf[this.n++] = value & 255;
  }

  u16(value: number): void {
    this.u8(value);
    this.u8(value >> 8);
  }

  i16(value: number): void {
    this.u16(value < 0 ? value + 65536 : value);
  }

  u32(value: number): void {
    this.u8(value);
    this.u8(value >> 8);
    this.u8(value >> 16);
    this.u8(value >> 24);
  }

  i32(value: number): void {
    this.u32(value >>> 0);
  }

  bytes(): Uint8Array {
    return this.buf.slice(0, this.n);
  }
}

class Reader {
  private i = 0;
  failed = false;

  constructor(private buf: Uint8Array) {}

  private take(): number {
    if (this.i >= this.buf.length) {
      this.failed = true;
      return 0;
    }
    return this.buf[this.i++];
  }

  u8(): number {
    return this.take();
  }

  u16(): number {
    return this.take() | (this.take() << 8);
  }

  i16(): number {
    const value = this.u16();
    return value > 32767 ? value - 65536 : value;
  }

  u32(): number {
    return (this.take() | (this.take() << 8) | (this.take() << 16) | (this.take() << 24)) >>> 0;
  }

  i32(): number {
    return this.u32() | 0;
  }
}

function qpos(n: number): number {
  return Math.max(-32768, Math.min(32767, Math.round(n * POS_SCALE)));
}

function dpos(q: number): number {
  return q / POS_SCALE;
}

function qyaw(rad: number): number {
  let turns = rad / (Math.PI * 2);
  turns -= Math.floor(turns);
  if (turns < 0) turns += 1;
  return Math.round(turns * 255) % 256;
}

function dyaw(q: number): number {
  return (q / 255) * Math.PI * 2;
}

function factionCode(faction: Faction): number {
  if (faction === Faction.Player) return 1;
  if (faction === Faction.Enemy) return 2;
  return 0;
}

function factionFrom(code: number): Faction {
  if (code === 1) return Faction.Player;
  if (code === 2) return Faction.Enemy;
  return Faction.Neutral;
}

function quantEntity(entity: SnapshotEntity): QEnt {
  const def = DEFS.indexOf(entity.defId);
  return {
    id: entity.id,
    def: def < 0 ? 0 : def,
    kind: entity.kind === 'building' ? 1 : 0,
    faction: factionCode(entity.faction),
    x: qpos(entity.x),
    y: qpos(entity.y),
    z: qpos(entity.z),
    yaw: qyaw(entity.yaw),
    hp: Math.max(0, Math.min(65535, Math.round(entity.hp))),
    maxHp: Math.max(0, Math.min(65535, Math.round(entity.maxHp))),
    target: entity.targetId ?? -1,
  };
}

function quantShot(shot: ProjectileSpawn): QShot {
  const profile = PROFILES.indexOf(shot.profileId);
  return {
    id: shot.id,
    profile: profile < 0 ? 0 : profile,
    ox: qpos(shot.ox),
    oy: qpos(shot.oy),
    oz: qpos(shot.oz),
    ix: qpos(shot.ix),
    iy: qpos(shot.iy),
    iz: qpos(shot.iz),
    spawnTick: shot.spawnTick >>> 0,
    impactTick: shot.impactTick >>> 0,
    explosion: Math.max(0, Math.min(255, Math.round(shot.explosionRadius * 10))),
  };
}

function maskOf(prev: QEnt | undefined, next: QEnt): number {
  if (!prev) return M_ALL;
  let mask = 0;
  if (prev.x !== next.x) mask |= M_X;
  if (prev.y !== next.y) mask |= M_Y;
  if (prev.z !== next.z) mask |= M_Z;
  if (prev.yaw !== next.yaw) mask |= M_YAW;
  if (prev.hp !== next.hp) mask |= M_HP;
  if (prev.target !== next.target) mask |= M_TARGET;
  if (prev.def !== next.def || prev.kind !== next.kind || prev.faction !== next.faction || prev.maxHp !== next.maxHp) {
    mask |= M_META;
  }
  return mask;
}

function writeHeader(w: Writer, snap: Snapshot): void {
  w.u8(snap.tickHz & 255);
  w.u8(snap.phase === 'playing' ? 1 : snap.phase === 'finished' ? 2 : 0);
  w.u8(snap.winner === Faction.Player ? 1 : snap.winner === Faction.Enemy ? 2 : 0);
  w.u16(Math.max(0, Math.min(65535, Math.round(snap.resources.player))));
  w.u16(Math.max(0, Math.min(65535, Math.round(snap.resources.enemy))));
  w.u8((snap.barracks.player ? 1 : 0) | (snap.barracks.enemy ? 2 : 0));
}

function writeEntity(w: Writer, ent: QEnt, mask: number): void {
  w.u32(ent.id);
  w.u8(mask);
  if (mask & M_META) {
    w.u8(ent.def);
    w.u8((ent.kind << 4) | ent.faction);
    w.u16(ent.maxHp);
  }
  if (mask & M_X) w.i16(ent.x);
  if (mask & M_Y) w.i16(ent.y);
  if (mask & M_Z) w.i16(ent.z);
  if (mask & M_YAW) w.u8(ent.yaw);
  if (mask & M_HP) w.u16(ent.hp);
  if (mask & M_TARGET) w.i32(ent.target);
}

function writeShot(w: Writer, shot: QShot): void {
  w.u32(shot.id);
  w.u8(shot.profile);
  w.i16(shot.ox);
  w.i16(shot.oy);
  w.i16(shot.oz);
  w.i16(shot.ix);
  w.i16(shot.iy);
  w.i16(shot.iz);
  w.u32(shot.spawnTick);
  w.u32(shot.impactTick);
  w.u8(shot.explosion);
}

export function encodeKeyframe(snap: Snapshot): Uint8Array {
  const w = new Writer();
  w.u8(KEYFRAME);
  w.u32(snap.tick >>> 0);
  writeHeader(w, snap);
  const entities = snap.entities.map(quantEntity).sort((a, b) => a.id - b.id);
  writePoints(w, snap.points ?? [], null);
  w.u16(entities.length);
  for (const ent of entities) writeEntity(w, ent, M_ALL);
  w.u16(0);
  writeShots(w, snap.projectiles);
  writeShots(w, snap.events);
  return w.bytes();
}

export function encodeDelta(base: Snapshot, next: Snapshot): Uint8Array {
  const w = new Writer();
  w.u8(DELTA);
  w.u32(next.tick >>> 0);
  w.u32(base.tick >>> 0);
  writeHeader(w, next);
  writePoints(w, next.points ?? [], base.points ?? []);
  const prev = new Map(base.entities.map((entity) => [entity.id, quantEntity(entity)]));
  const changed: { ent: QEnt; mask: number }[] = [];
  const seen = new Set<number>();
  for (const entity of next.entities) {
    const ent = quantEntity(entity);
    seen.add(ent.id);
    const mask = maskOf(prev.get(ent.id), ent);
    if (mask !== 0) changed.push({ ent, mask });
  }
  const removed: number[] = [];
  for (const id of prev.keys()) {
    if (!seen.has(id)) removed.push(id);
  }
  removed.sort((a, b) => a - b);
  w.u16(changed.length);
  for (const item of changed) writeEntity(w, item.ent, item.mask);
  w.u16(removed.length);
  for (const id of removed) w.u32(id);
  const fresh = new Map<number, ProjectileSpawn>();
  for (const shot of [...next.projectiles, ...next.events]) {
    if (shot.spawnTick > base.tick) fresh.set(shot.id, shot);
  }
  writeShots(w, []);
  writeShots(w, [...fresh.values()]);
  return w.bytes();
}

export function peekPacket(buf: Uint8Array): { keyframe: boolean; tick: number; baseTick: number } | null {
  if (buf.length < 5) return null;
  const tick = (buf[1] | (buf[2] << 8) | (buf[3] << 16) | (buf[4] << 24)) >>> 0;
  if (buf[0] === KEYFRAME) return { keyframe: true, tick, baseTick: tick };
  if (buf[0] !== DELTA || buf.length < 9) return null;
  const baseTick = (buf[5] | (buf[6] << 8) | (buf[7] << 16) | (buf[8] << 24)) >>> 0;
  return { keyframe: false, tick, baseTick };
}

function writeShots(w: Writer, shots: ProjectileSpawn[]): void {
  const list = shots.slice(0, 65535).map(quantShot);
  w.u16(list.length);
  for (const shot of list) writeShot(w, shot);
}

export interface DecodedPacket {
  snapshot: Snapshot;
  keyframe: boolean;
  baseTick: number;
}

export function decodePacket(buf: Uint8Array, baseline: Snapshot | null): DecodedPacket | null {
  const r = new Reader(buf);
  const type = r.u8();
  if (type === KEYFRAME) {
    const tick = r.u32();
    const snapshot = readBody(r, emptySnap(tick), true);
    if (!snapshot || r.failed) return null;
    snapshot.tick = tick;
    return { snapshot, keyframe: true, baseTick: tick };
  }
  if (type !== DELTA || !baseline) return null;
  const tick = r.u32();
  const baseTick = r.u32();
  if (baseTick !== baseline.tick) return null;
  const snapshot = readBody(r, cloneSnap(baseline), false);
  if (!snapshot || r.failed) return null;
  snapshot.tick = tick;
  return { snapshot, keyframe: false, baseTick };
}

function emptySnap(tick: number): Snapshot {
  return {
    tick,
    tickHz: 20,
    phase: 'waiting',
    winner: null,
    resources: { player: 0, enemy: 0 },
    barracks: { player: false, enemy: false },
    points: [],
    entities: [],
    projectiles: [],
    events: [],
  };
}

function cloneSnap(snap: Snapshot): Snapshot {
  return {
    ...snap,
    resources: { ...snap.resources },
    barracks: { ...snap.barracks },
    points: (snap.points ?? []).map((point) => ({ ...point })),
    entities: snap.entities.map((entity) => ({ ...entity })),
    projectiles: [],
    events: [],
  };
}

function sideCode(side: Faction): number {
  if (side === Faction.Player) return 1;
  if (side === Faction.Enemy) return 2;
  return 0;
}

function sideFrom(code: number): Faction {
  if (code === 1) return Faction.Player;
  if (code === 2) return Faction.Enemy;
  return Faction.Neutral;
}

function presenceCode(presence: CapturePresence): number {
  if (presence === 'player') return 1;
  if (presence === 'enemy') return 2;
  if (presence === 'both') return 3;
  return 0;
}

function presenceFrom(code: number): CapturePresence {
  if (code === 1) return 'player';
  if (code === 2) return 'enemy';
  if (code === 3) return 'both';
  return 'none';
}

function progressByte(progress: number): number {
  return Math.max(0, Math.min(255, Math.round(progress * 255)));
}

function samePoint(a: CapturePointSnap | undefined, b: CapturePointSnap | undefined): boolean {
  if (!a || !b) return false;
  return sideCode(a.owner) === sideCode(b.owner)
    && sideCode(a.holder) === sideCode(b.holder)
    && presenceCode(a.presence) === presenceCode(b.presence)
    && progressByte(a.progress) === progressByte(b.progress);
}

function writePoint(w: Writer, point: CapturePointSnap): void {
  w.u8(point.id);
  const pack = (sideCode(point.owner) << 4) | (sideCode(point.holder) << 2) | presenceCode(point.presence);
  w.u8(pack);
  w.u8(progressByte(point.progress));
}

function writePoints(w: Writer, points: CapturePointSnap[], base: CapturePointSnap[] | null): void {
  const list = base
    ? points.filter((point) => !samePoint(point, base[point.id]))
    : points;
  w.u8(list.length);
  for (const point of list) writePoint(w, point);
}

function readPoints(r: Reader, snap: Snapshot, replace: boolean): boolean {
  const count = r.u8();
  if (count > 32) return false;
  if (replace || !snap.points) snap.points = [];
  for (let i = 0; i < count; i++) {
    const id = r.u8();
    const pack = r.u8();
    const progress = r.u8() / 255;
    const point: CapturePointSnap = {
      id,
      owner: sideFrom((pack >> 4) & 3),
      holder: sideFrom((pack >> 2) & 3),
      presence: presenceFrom(pack & 3),
      progress,
    };
    if (replace) snap.points.push(point);
    else snap.points[id] = point;
  }
  return true;
}

function readBody(r: Reader, snap: Snapshot, replacePoints: boolean): Snapshot | null {
  snap.tickHz = r.u8() || 20;
  const phase = r.u8();
  snap.phase = phase === 1 ? 'playing' : phase === 2 ? 'finished' : 'waiting';
  const winner = r.u8();
  snap.winner = winner === 1 ? Faction.Player : winner === 2 ? Faction.Enemy : null;
  snap.resources = { player: r.u16(), enemy: r.u16() };
  const flags = r.u8();
  snap.barracks = { player: (flags & 1) !== 0, enemy: (flags & 2) !== 0 };
  if (!readPoints(r, snap, replacePoints) || r.failed) return null;
  const byId = new Map(snap.entities.map((entity) => [entity.id, entity]));
  const count = r.u16();
  if (count > 4096) return null;
  for (let i = 0; i < count; i++) {
    const id = r.u32();
    const mask = r.u8();
    let entity = byId.get(id);
    if (!entity) {
      entity = {
        id,
        kind: 'unit',
        defId: DEFS[0],
        faction: Faction.Player,
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        hp: 0,
        maxHp: 0,
        targetId: null,
      };
      byId.set(id, entity);
    }
    if (mask & M_META) {
      const def = r.u8();
      const pack = r.u8();
      entity.defId = DEFS[def] ?? DEFS[0];
      entity.kind = (pack >> 4) & 1 ? 'building' : 'unit';
      entity.faction = factionFrom(pack & 3);
      entity.maxHp = r.u16();
    }
    if (mask & M_X) entity.x = dpos(r.i16());
    if (mask & M_Y) entity.y = dpos(r.i16());
    if (mask & M_Z) entity.z = dpos(r.i16());
    if (mask & M_YAW) entity.yaw = dyaw(r.u8());
    if (mask & M_HP) entity.hp = r.u16();
    if (mask & M_TARGET) {
      const target = r.i32();
      entity.targetId = target < 0 ? null : target;
    }
  }
  const removed = r.u16();
  if (removed > 4096) return null;
  for (let i = 0; i < removed; i++) byId.delete(r.u32());
  snap.entities = [...byId.values()].sort((a, b) => a.id - b.id);
  const projectiles = readShots(r);
  const events = readShots(r);
  if (!projectiles || !events || r.failed) return null;
  snap.projectiles = projectiles;
  snap.events = events;
  return snap;
}

function readShots(r: Reader): ProjectileSpawn[] | null {
  const count = r.u16();
  if (count > 4096) return null;
  const shots: ProjectileSpawn[] = [];
  for (let i = 0; i < count; i++) {
    const id = r.u32();
    const profile = r.u8();
    shots.push({
      id,
      profileId: PROFILES[profile] ?? PROFILES[0],
      ox: dpos(r.i16()),
      oy: dpos(r.i16()),
      oz: dpos(r.i16()),
      ix: dpos(r.i16()),
      iy: dpos(r.i16()),
      iz: dpos(r.i16()),
      spawnTick: r.u32(),
      impactTick: r.u32(),
      explosionRadius: r.u8() / 10,
    });
  }
  return shots;
}
