import {
  CAPTURE_POINTS,
  Faction,
  MAX_UNITS_PER_FACTION,
  PRODUCTION_COSTS,
  type CapturePointSnap,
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
 * 简单：守自家矿点，人够了再压主基地。
 * 普通：抢中间矿和近处争夺点，矿被抢就回援，家门口守住后再推基地。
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
  const ground = own.filter((unit) => unit.category !== 'aircraft');
  if (ground.length === 0) return commands;

  const defendRadius = difficulty === 'easy' ? 22 : 36;
  const threat = nearest(foes.filter((unit) => dist(unit, ownHq) < defendRadius), ownHq);
  if (threat) {
    commands.push({ type: 'attack', entityIds: ground.map((unit) => unit.id), targetId: threat.id });
    return commands;
  }

  const pointOrders = captureOrders(sim, faction, difficulty, ground, foes);
  for (const order of pointOrders) {
    if (commands.length >= 3) break;
    commands.push(order);
  }
  const tasked = new Set(pointOrders.flatMap((order) => (
    order.type === 'move' || order.type === 'attackMove' ? order.unitIds : order.type === 'attack' ? order.entityIds : []
  )));
  const homesHeld = holdsHomes(sim, faction);
  const ownsCenter = sim.points.some((point, index) => (
    CAPTURE_POINTS[index]?.role === 'center' && point.owner === faction && point.progress >= 1
  ));
  const seconds = sim.tick / sim.tickHz;
  const attackAt = difficulty === 'easy' ? 10 * 60 : 8 * 60;
  const ready = homesHeld && ground.length >= 8 && (seconds >= attackAt || (difficulty === 'normal' && ownsCenter && seconds >= 5 * 60));
  const push = own.filter((unit) => !tasked.has(unit.id));
  if (!ready) {
    const holdX = ownHq.x + (faction === Faction.Player ? 8 : -8);
    const holding = push.filter((unit) => unit.category !== 'aircraft');
    if (holding.length > 0 && !holding.every((unit) => near(unit, holdX, ownHq.z))) {
      commands.push({ type: 'move', unitIds: holding.map((unit) => unit.id), x: holdX, z: ownHq.z });
    }
    return commands;
  }

  if (push.length === 0) return commands;
  const target = pickTarget(push, foes, hq, ownHq, difficulty);
  if (alreadyOn(push, target)) return commands;
  if (target.kind === 'unit') {
    commands.push({ type: 'attack', entityIds: push.map((unit) => unit.id), targetId: target.id });
  } else {
    commands.push({ type: 'attackMove', unitIds: push.map((unit) => unit.id), x: target.x, z: target.z });
  }
  return commands;
}

function captureOrders(
  sim: Simulation,
  faction: Faction,
  difficulty: AiDifficulty,
  ground: Body[],
  foes: Body[],
): ClientCommand[] {
  const mine = faction === Faction.Player ? Faction.Player : Faction.Enemy;
  const sign = faction === Faction.Player ? -1 : 1;
  const ranked = sim.points
    .map((point, index) => ({ point, def: CAPTURE_POINTS[index] }))
    .filter((item) => item.def && wantsPoint(item.def, item.point, mine, sign, difficulty))
    .sort((a, b) => pointScore(a.def, a.point, mine) - pointScore(b.def, b.point, mine));
  const orders: ClientCommand[] = [];
  let cursor = 0;
  for (const item of ranked.slice(0, 2)) {
    const squad = ground.slice(cursor, cursor + 3);
    cursor += 3;
    if (squad.length === 0) break;
    if (squad.every((unit) => near(unit, item.def.x, item.def.z))) continue;
    const intruder = foes.find((unit) => unit.category !== 'aircraft' && Math.hypot(unit.x - item.def.x, unit.z - item.def.z) < 14);
    if (intruder && (item.point.owner === mine || item.def.role === 'home')) {
      orders.push({ type: 'attack', entityIds: squad.map((unit) => unit.id), targetId: intruder.id });
      continue;
    }
    orders.push({
      type: 'move',
      unitIds: squad.map((unit) => unit.id),
      x: item.def.x,
      z: item.def.z,
    });
  }
  return orders;
}

function wantsPoint(
  def: { x: number; role: string },
  point: CapturePointSnap,
  mine: Faction,
  sign: number,
  difficulty: AiDifficulty,
): boolean {
  const ourHome = def.role === 'home' && Math.sign(def.x) === sign;
  const nearMid = def.role === 'mid' && Math.sign(def.x) === sign;
  const enemyHere = point.presence === 'both' || (point.presence !== 'none' && point.presence !== (mine === Faction.Player ? 'player' : 'enemy'));
  if (ourHome && (point.owner !== mine || enemyHere)) return true;
  if (difficulty === 'easy') return false;
  if (enemyHere && point.owner === mine) return true;
  if (def.role === 'center' && point.owner !== mine) return true;
  if (nearMid && point.owner !== mine) return true;
  return false;
}

function pointScore(
  def: { role: string },
  point: CapturePointSnap,
  mine: Faction,
): number {
  const enemyHere = point.presence === 'both' || (mine === Faction.Player ? point.presence === 'enemy' : point.presence === 'player');
  if (def.role === 'home' && enemyHere) return 0;
  if (point.owner === mine && enemyHere) return 1;
  if (def.role === 'home') return 2;
  if (def.role === 'center') return 3;
  return 4;
}

function holdsHomes(sim: Simulation, faction: Faction): boolean {
  const sign = faction === Faction.Player ? -1 : 1;
  return CAPTURE_POINTS.every((def, index) => {
    if (def.role !== 'home' || Math.sign(def.x) !== sign) return true;
    const point = sim.points[index];
    return point?.owner === faction && point.progress >= 1;
  });
}

function near(unit: Body, x: number, z: number): boolean {
  if (unit.holdX == null || unit.holdZ == null) return false;
  return Math.hypot(unit.holdX - x, unit.holdZ - z) < 6;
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
