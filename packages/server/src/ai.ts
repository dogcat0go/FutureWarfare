import {
  Faction,
  MAX_UNITS_PER_FACTION,
  PRODUCTION_COSTS,
  type ClientCommand,
  type Simulation,
} from '@fw/sim';

export type AiDifficulty = 'easy' | 'normal';

interface Body {
  id: number;
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  category: string;
  targetId: number | null;
  order: string;
  holdX: number | null;
  holdZ: number | null;
}

/**
 * 只返回和玩家相同的指令。调用方负责走校验和限速，这里不改仿真。
 * 简单：步兵凑一波再压向主基地，基地跟前才回头。
 * 普通：坦克和步兵混编，半队就进攻，优先打残血和靠近自家基地的目标。
 */
export function planAi(sim: Simulation, faction: Faction, difficulty: AiDifficulty): ClientCommand[] {
  if (sim.phase !== 'playing') return [];
  const other = faction === Faction.Player ? Faction.Enemy : Faction.Player;
  const own = bodies(sim, faction);
  const foes = bodies(sim, other);
  const hq = buildingPoint(sim, other, 'hq');
  const ownHq = buildingPoint(sim, faction, 'hq');
  if (!hq || !ownHq) return [];

  const commands: ClientCommand[] = [];
  const resources = faction === Faction.Player ? sim.playerResources : sim.enemyResources;
  if (own.length < MAX_UNITS_PER_FACTION) {
    const produced = produce(own, resources, difficulty);
    if (produced) commands.push(produced);
  }
  if (own.length === 0) return commands;

  const defendRadius = difficulty === 'easy' ? 22 : 36;
  const threat = nearest(foes.filter((unit) => dist(unit, ownHq) < defendRadius), ownHq);
  if (threat) {
    commands.push({ type: 'attack', entityIds: own.map((unit) => unit.id), targetId: threat.id });
    return commands;
  }

  const ready = own.length >= (difficulty === 'easy' ? 8 : 5);
  if (!ready) return commands;

  const target = pickTarget(own, foes, hq, ownHq, difficulty);
  if (alreadyOn(own, target)) return commands;
  if (target.kind === 'unit') {
    commands.push({ type: 'attack', entityIds: own.map((unit) => unit.id), targetId: target.id });
  } else {
    commands.push({ type: 'attackMove', unitIds: own.map((unit) => unit.id), x: target.x, z: target.z });
  }
  return commands;
}

function produce(own: Body[], resources: number, difficulty: AiDifficulty): ClientCommand | null {
  const tanks = own.filter((unit) => unit.category === 'tank').length;
  const infantry = own.filter((unit) => unit.category === 'infantry').length;
  const aircraft = own.filter((unit) => unit.category === 'aircraft').length;
  if (difficulty === 'normal' && resources >= PRODUCTION_COSTS.tank && tanks <= infantry) {
    return { type: 'produce', kind: 'tank' };
  }
  if (resources >= PRODUCTION_COSTS.infantry) return { type: 'produce', kind: 'infantry' };
  if (difficulty === 'normal' && aircraft === 0 && resources >= PRODUCTION_COSTS.aircraft && own.length >= 6) {
    return { type: 'produce', kind: 'aircraft' };
  }
  return null;
}

function pickTarget(
  own: Body[],
  foes: Body[],
  hq: { id: number; x: number; z: number },
  ownHq: { x: number; z: number },
  difficulty: AiDifficulty,
): { id: number; x: number; z: number; kind: 'unit' | 'hq' } {
  if (difficulty === 'easy') return { ...hq, kind: 'hq' };
  const canHitAir = own.some((unit) => unit.category === 'aircraft');
  const ground = foes.filter((unit) => canHitAir || unit.category !== 'aircraft');
  const center = centroid(own);
  const wounded = ground
    .filter((unit) => dist(unit, center) < 48 && unit.hp / unit.maxHp < 0.65)
    .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
  if (wounded) return { id: wounded.id, x: wounded.x, z: wounded.z, kind: 'unit' };
  const pressing = ground
    .filter((unit) => dist(unit, ownHq) < 50)
    .sort((a, b) => dist(a, ownHq) - dist(b, ownHq))[0];
  if (pressing) return { id: pressing.id, x: pressing.x, z: pressing.z, kind: 'unit' };
  return { ...hq, kind: 'hq' };
}

function alreadyOn(own: Body[], target: { id: number; x: number; z: number; kind: 'unit' | 'hq' }): boolean {
  const aimed = own.filter((unit) => {
    if (target.kind === 'unit') return unit.targetId === target.id || unit.order === 'attack';
    if (unit.order !== 'attackMove' || unit.holdX == null || unit.holdZ == null) return false;
    return Math.hypot(unit.holdX - target.x, unit.holdZ - target.z) < 8;
  });
  return aimed.length >= own.length * 0.6;
}

function bodies(sim: Simulation, faction: Faction): Body[] {
  const out: Body[] = [];
  for (const id of sim.world.query('unit', 'health', 'transform')) {
    const unit = sim.world.getComponent(id, 'unit')!;
    const health = sim.world.getComponent(id, 'health')!;
    if (unit.faction !== faction || health.isDead) continue;
    const transform = sim.world.getComponent(id, 'transform')!;
    const orders = sim.world.getComponent(id, 'orders');
    const combat = sim.world.getComponent(id, 'combat');
    out.push({
      id,
      x: transform.position.x,
      z: transform.position.z,
      hp: health.current,
      maxHp: health.max,
      category: unit.category,
      targetId: combat?.targetId ?? null,
      order: orders?.kind ?? 'idle',
      holdX: orders?.holdX ?? null,
      holdZ: orders?.holdZ ?? null,
    });
  }
  return out;
}

function buildingPoint(sim: Simulation, faction: Faction, type: 'hq'): { id: number; x: number; z: number } | null {
  const id = faction === Faction.Player ? sim.playerHqId : sim.enemyHqId;
  if (type !== 'hq' || id == null) return null;
  const health = sim.world.getComponent(id, 'health');
  const transform = sim.world.getComponent(id, 'transform');
  if (!health || health.isDead || !transform) return null;
  return { id, x: transform.position.x, z: transform.position.z };
}

function centroid(units: Body[]): { x: number; z: number } {
  let x = 0;
  let z = 0;
  for (const unit of units) {
    x += unit.x;
    z += unit.z;
  }
  return { x: x / units.length, z: z / units.length };
}

function dist(a: { x: number; z: number }, b: { x: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function nearest(units: Body[], origin: { x: number; z: number }): Body | null {
  return units.sort((a, b) => dist(a, origin) - dist(b, origin))[0] ?? null;
}
