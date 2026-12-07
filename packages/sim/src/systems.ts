import type { ECSWorld } from './ecs/ECSWorld';
import type { EntityId, Vec3 } from './math';
import { normalizeAngle, vec3DistXZ, vec3Distance, vec3Length, vec3Scale } from './math';
import type { Movement, WeaponSpec } from './components';
import {
  applyAcceleration,
  applyAngularAcceleration,
  canFire,
  dampForDt,
  forwardFromYaw,
  markFired,
  resetFrameAcceleration,
} from './components';
import {
  aimPoint,
  applySpread,
  canWeaponTargetDomain,
  getEntityFaction,
  getTargetDomain,
  isValidCombatTarget,
  resolveImpact,
} from './combat';
import { getProjectileProfile, ProjectileShape, TrajectoryType } from './data/projectiles';
import { MIN_FLIGHT_TIME_SEC, MIN_SHELL_FLIGHT_TIME_SEC } from './constants';
import type { SeededRng } from './rng';
import type { SpatialGrid } from './spatial';
import { sampleTerrainHeight } from './terrain';
import type { ProjectileSpawn } from './protocol';

const GROUND_SNAP_SPEED = 20;
const TURN_ALIGN_THRESHOLD = 0.1;
const APPROACH_RANGE_FACTOR = 0.7;

export interface SimProjectile {
  id: number;
  attackerId: EntityId;
  weapon: WeaponSpec;
  profileId: string;
  origin: Vec3;
  impact: Vec3;
  spawnTick: number;
  impactTick: number;
  rangeFactor: number;
  intendedTargetId: EntityId | null;
  explosionRadius: number;
}

export class ProjectileBook {
  readonly items: SimProjectile[] = [];
  private nextId = 1;

  launch(args: {
    world: ECSWorld;
    attackerId: EntityId;
    targetId: EntityId;
    weapon: WeaponSpec;
    tick: number;
    dt: number;
    rng: SeededRng;
  }): ProjectileSpawn | null {
    const attackerTransform = args.world.getComponent(args.attackerId, 'transform');
    const targetTransform = args.world.getComponent(args.targetId, 'transform');
    if (!attackerTransform || !targetTransform) return null;

    const profile = getProjectileProfile(args.weapon.projectileProfileId);
    const muzzleRadius = args.world.getComponent(args.attackerId, 'unit')?.radius
      ?? args.world.getComponent(args.attackerId, 'building')?.radius
      ?? 1;
    const origin: Vec3 = {
      x: attackerTransform.position.x,
      y: attackerTransform.position.y + muzzleRadius * profile.muzzleHeightFactor,
      z: attackerTransform.position.z,
    };
    const aim = aimPoint(args.world, args.targetId);
    if (!aim) return null;
    const baseDir = {
      x: aim.x - origin.x,
      y: aim.y - origin.y,
      z: aim.z - origin.z,
    };
    const travel = Math.hypot(baseDir.x, baseDir.y, baseDir.z);
    const dir = applySpread(baseDir, args.weapon.spread, args.rng);
    const impact: Vec3 = {
      x: origin.x + dir.x * travel,
      y: origin.y + dir.y * travel,
      z: origin.z + dir.z * travel,
    };

    let impactTick = args.tick;
    if (profile.trajectory !== TrajectoryType.Hitscan) {
      const minFlight = profile.shape === ProjectileShape.Shell
        ? MIN_SHELL_FLIGHT_TIME_SEC
        : MIN_FLIGHT_TIME_SEC;
      const flight = Math.max(travel / Math.max(profile.speed, 0.001), minFlight);
      impactTick = args.tick + Math.max(1, Math.ceil(flight / args.dt));
    }

    const id = this.nextId++;
    const explosionRadius = args.weapon.explosionRadius ?? 0;
    this.items.push({
      id,
      attackerId: args.attackerId,
      weapon: args.weapon,
      profileId: profile.id,
      origin,
      impact,
      spawnTick: args.tick,
      impactTick,
      rangeFactor: travel / Math.max(args.weapon.range, 0.001),
      intendedTargetId: args.targetId,
      explosionRadius,
    });
    return toSpawn(this.items[this.items.length - 1]);
  }

  /** 命中 tick 到达才结算。Hitscan 的 impactTick 等于开火 tick。 */
  resolveDue(world: ECSWorld, tick: number, grid: SpatialGrid): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const proj = this.items[i];
      if (proj.impactTick > tick) continue;
      const nearby = proj.explosionRadius > 0
        ? grid.query(proj.impact.x, proj.impact.z, proj.explosionRadius)
        : [];
      resolveImpact({
        world,
        attackerId: proj.attackerId,
        weapon: proj.weapon,
        rangeFactor: proj.rangeFactor,
        impact: proj.impact,
        intendedTargetId: proj.intendedTargetId,
        nearby,
      });
      this.items.splice(i, 1);
    }
  }
}

export function toSpawn(proj: SimProjectile): ProjectileSpawn {
  return {
    id: proj.id,
    profileId: proj.profileId,
    ox: proj.origin.x,
    oy: proj.origin.y,
    oz: proj.origin.z,
    ix: proj.impact.x,
    iy: proj.impact.y,
    iz: proj.impact.z,
    spawnTick: proj.spawnTick,
    impactTick: proj.impactTick,
    explosionRadius: proj.explosionRadius,
  };
}

export function rebuildGrid(world: ECSWorld, grid: SpatialGrid): void {
  grid.clear();
  for (const id of world.query('transform', 'health')) {
    const health = world.getComponent(id, 'health')!;
    if (health.isDead) continue;
    const t = world.getComponent(id, 'transform')!;
    grid.insert(id, t.position.x, t.position.z);
  }
}

/** 把单位的移动目标设到地表（或飞行高度）上的这个点。 */
export function setMovePoint(world: ECSWorld, id: EntityId, x: number, z: number): void {
  const unit = world.getComponent(id, 'unit');
  const movement = world.getComponent(id, 'movement');
  if (!unit || !movement) return;
  const surface = sampleTerrainHeight(x, z);
  const y = unit.targetDomain === 'air' ? surface + unit.flightAltitude : surface + unit.capsuleHalfHeight;
  movement.moveTarget = { x, y, z };
  movement.faceTarget = { x, y, z };
}

/** 双方单位在空闲时自动锁定最近的合法目标；建筑每 tick 重选。纯移动不会进这里。 */
export function autoTarget(world: ECSWorld, grid: SpatialGrid): void {
  for (const id of world.query('transform', 'combat', 'health', 'building')) {
    const health = world.getComponent(id, 'health')!;
    const combat = world.getComponent(id, 'combat')!;
    const building = world.getComponent(id, 'building')!;
    if (health.isDead) continue;
    const transform = world.getComponent(id, 'transform')!;
    combat.targetId = nearestEnemy(world, grid, id, building.faction, transform.position, combat.weapon.range, combat.weapon);
  }

  for (const id of world.query('transform', 'combat', 'health', 'unit', 'orders')) {
    const orders = world.getComponent(id, 'orders')!;
    if (orders.kind !== 'idle') continue;
    const health = world.getComponent(id, 'health')!;
    if (health.isDead) continue;
    const unit = world.getComponent(id, 'unit')!;
    const combat = world.getComponent(id, 'combat')!;
    const transform = world.getComponent(id, 'transform')!;
    combat.targetId = nearestEnemy(
      world,
      grid,
      id,
      unit.faction,
      transform.position,
      unit.aggroRange,
      combat.weapon,
    );
  }
}

function nearestEnemy(
  world: ECSWorld,
  grid: SpatialGrid,
  selfId: EntityId,
  faction: import('./math').Faction,
  origin: Vec3,
  maxDist: number,
  weapon: WeaponSpec,
): EntityId | null {
  let best: EntityId | null = null;
  let bestDist = maxDist;
  for (const otherId of grid.query(origin.x, origin.z, maxDist)) {
    if (otherId === selfId) continue;
    const otherFaction = getEntityFaction(world, otherId);
    if (!otherFaction || otherFaction === faction) continue;
    const otherHealth = world.getComponent(otherId, 'health');
    if (!otherHealth || otherHealth.isDead) continue;
    if (!canWeaponTargetDomain(weapon, getTargetDomain(world, otherId))) continue;
    const otherTransform = world.getComponent(otherId, 'transform');
    if (!otherTransform) continue;
    const dist = vec3DistXZ(origin, otherTransform.position);
    if (dist <= bestDist) {
      bestDist = dist;
      best = otherId;
    }
  }
  return best;
}

/**
 * 纯移动：清掉攻击目标，避免被交战拉走。
 * 攻击移动：射程内才交战，打完或目标走出射程后回到队形槽位。
 */
export function attackMoveThink(world: ECSWorld, grid: SpatialGrid): void {
  for (const id of world.query('transform', 'combat', 'movement', 'unit', 'orders', 'health')) {
    const orders = world.getComponent(id, 'orders')!;
    const combat = world.getComponent(id, 'combat')!;
    const movement = world.getComponent(id, 'movement')!;
    const health = world.getComponent(id, 'health')!;
    if (health.isDead) continue;
    if (orders.kind === 'move') {
      combat.targetId = null;
      continue;
    }
    if (orders.kind !== 'attackMove') continue;

    const unit = world.getComponent(id, 'unit')!;
    const transform = world.getComponent(id, 'transform')!;
    if (combat.targetId != null && !isValidCombatTarget(world, id, combat.targetId, combat.weapon)) {
      combat.targetId = null;
    }
    if (combat.targetId != null) {
      const current = world.getComponent(combat.targetId, 'transform');
      if (current && vec3Distance(transform.position, current.position) > combat.weapon.range * 1.15) {
        combat.targetId = null;
      }
    }
    if (combat.targetId == null) {
      combat.targetId = nearestEnemy(
        world, grid, id, unit.faction, transform.position, combat.weapon.range, combat.weapon,
      );
    }

    if (combat.targetId != null) {
      const targetTransform = world.getComponent(combat.targetId, 'transform');
      if (!targetTransform) continue;
      const dist = vec3Distance(transform.position, targetTransform.position);
      movement.faceTarget = { ...targetTransform.position };
      movement.moveTarget = dist > combat.weapon.range * APPROACH_RANGE_FACTOR
        ? { ...targetTransform.position }
        : null;
      continue;
    }

    if (!movement.moveTarget && orders.holdX != null && orders.holdZ != null) {
      setMovePoint(world, id, orders.holdX, orders.holdZ);
    }
  }
}

export function combatOrders(world: ECSWorld): void {
  for (const id of world.query('transform', 'combat', 'movement', 'health')) {
    if (world.hasComponent(id, 'building')) continue;
    const combat = world.getComponent(id, 'combat')!;
    const movement = world.getComponent(id, 'movement')!;
    const health = world.getComponent(id, 'health')!;
    const orders = world.getComponent(id, 'orders');
    if (health.isDead) continue;
    if (orders?.kind === 'move' || orders?.kind === 'attackMove') continue;
    if (combat.targetId == null) continue;

    const targetId = combat.targetId;
    const targetHealth = world.getComponent(targetId, 'health');
    const targetTransform = world.getComponent(targetId, 'transform');
    if (!targetHealth || targetHealth.isDead || !targetTransform) {
      combat.targetId = null;
      movement.moveTarget = null;
      movement.faceTarget = null;
      if (orders?.kind === 'attack') orders.kind = 'idle';
      continue;
    }

    const attackerTransform = world.getComponent(id, 'transform')!;
    const dist = vec3Distance(attackerTransform.position, targetTransform.position);
    movement.faceTarget = { ...targetTransform.position };
    movement.moveTarget = dist > combat.weapon.range * APPROACH_RANGE_FACTOR
      ? { ...targetTransform.position }
      : null;
  }
}

export function integrateMovement(world: ECSWorld, dt: number, grid: SpatialGrid): void {
  for (const id of world.query('transform', 'movement')) {
    const transform = world.getComponent(id, 'transform')!;
    const movement = world.getComponent(id, 'movement')!;
    const health = world.getComponent(id, 'health');
    if (health?.isDead) continue;

    resetFrameAcceleration(movement);
    steer(world, id, movement, transform, dt);
    separate(world, grid, id, movement, transform);

    movement.velocity.x += movement.acceleration.x * dt;
    movement.velocity.z += movement.acceleration.z * dt;
    movement.velocity.y = 0;

    const speed = vec3Length(movement.velocity);
    if (speed > movement.maxSpeed) {
      movement.velocity = vec3Scale(movement.velocity, movement.maxSpeed / speed);
    }

    movement.angularVelocity += movement.angularAcceleration * dt;
    movement.angularVelocity = Math.max(
      -movement.maxAngularSpeed,
      Math.min(movement.maxAngularSpeed, movement.angularVelocity),
    );

    const linearDamp = dampForDt(movement.linearDamping, dt);
    movement.velocity = vec3Scale(movement.velocity, linearDamp);
    movement.angularVelocity *= dampForDt(movement.angularDamping, dt);

    transform.position.x += movement.velocity.x * dt;
    transform.position.z += movement.velocity.z * dt;
    transform.yaw = normalizeAngle(transform.yaw + movement.angularVelocity * dt);
    stickToTerrain(world, id, dt);
  }
}

function steer(
  world: ECSWorld,
  id: EntityId,
  movement: Movement,
  transform: import('./components').Transform,
  dt: number,
): void {
  if (movement.moveTarget) {
    const dist = vec3DistXZ(movement.moveTarget, transform.position);
    const stopDist = (world.getComponent(id, 'unit')?.radius ?? 0.5) * 1.5;
    const speed = Math.hypot(movement.velocity.x, movement.velocity.z);
    const orders = world.getComponent(id, 'orders');
    const holdDist = orders?.holdX == null || orders.holdZ == null
      ? 0
      : Math.hypot(movement.moveTarget.x - orders.holdX, movement.moveTarget.z - orders.holdZ);
    const chasing = orders?.kind === 'attackMove' && holdDist > 1.25;
    if (!chasing && (dist <= stopDist || (dist <= 1.6 && speed < 0.25))) {
      consumeArrival(world, id, movement);
      return;
    }
    const dx = movement.moveTarget.x - transform.position.x;
    const dz = movement.moveTarget.z - transform.position.z;
    const yawDiff = normalizeAngle(Math.atan2(dx, dz) - transform.yaw);
    if (Math.abs(yawDiff) > TURN_ALIGN_THRESHOLD) {
      turnToward(movement, yawDiff, dt);
      movement.velocity.x = 0;
      movement.velocity.z = 0;
    } else {
      applyAcceleration(movement, vec3Scale(forwardFromYaw(transform.yaw), movement.maxAcceleration));
    }
    return;
  }
  if (!movement.faceTarget) return;
  const dx = movement.faceTarget.x - transform.position.x;
  const dz = movement.faceTarget.z - transform.position.z;
  if (dx * dx + dz * dz <= 1e-6) return;
  const yawDiff = normalizeAngle(Math.atan2(dx, dz) - transform.yaw);
  if (Math.abs(yawDiff) > TURN_ALIGN_THRESHOLD) turnToward(movement, yawDiff, dt);
}

function consumeArrival(world: ECSWorld, id: EntityId, movement: Movement): void {
  const orders = world.getComponent(id, 'orders');
  const next = orders && (orders.kind === 'move' || orders.kind === 'attackMove')
    ? orders.queue.shift()
    : undefined;
  if (next && orders) {
    orders.kind = next.attackMove ? 'attackMove' : 'move';
    orders.holdX = next.x;
    orders.holdZ = next.z;
    if (!next.attackMove) {
      const combat = world.getComponent(id, 'combat');
      if (combat) combat.targetId = null;
    }
    setMovePoint(world, id, next.x, next.z);
    return;
  }
  movement.moveTarget = null;
  movement.velocity = vec3Scale(movement.velocity, 0.5);
  if (orders && (orders.kind === 'move' || orders.kind === 'attackMove')) {
    orders.kind = 'idle';
    orders.holdX = null;
    orders.holdZ = null;
  }
}

function separate(
  world: ECSWorld,
  grid: SpatialGrid,
  id: EntityId,
  movement: Movement,
  transform: import('./components').Transform,
): void {
  const unit = world.getComponent(id, 'unit');
  if (!unit) return;
  let px = 0;
  let pz = 0;
  const range = unit.radius + 2.6;
  for (const otherId of grid.query(transform.position.x, transform.position.z, range)) {
    if (otherId === id) continue;
    const other = world.getComponent(otherId, 'unit');
    const otherTransform = world.getComponent(otherId, 'transform');
    if (!other || !otherTransform) continue;
    let dx = transform.position.x - otherTransform.position.x;
    let dz = transform.position.z - otherTransform.position.z;
    const dist = Math.hypot(dx, dz);
    const min = unit.radius + other.radius + 0.35;
    if (dist >= min) continue;
    if (dist < 1e-4) {
      const angle = ((id * 17) % 360) * (Math.PI / 180);
      dx = Math.sin(angle);
      dz = Math.cos(angle);
    } else {
      dx /= dist;
      dz /= dist;
    }
    const push = (min - Math.min(dist, min)) / min;
    px += dx * push;
    pz += dz * push;
  }
  const len = Math.hypot(px, pz);
  if (len < 1e-4) return;
  const scale = movement.maxAcceleration * 0.7 / len;
  applyAcceleration(movement, { x: px * scale, y: 0, z: pz * scale });
}

function turnToward(movement: Movement, yawDiff: number, dt: number): void {
  const desired = Math.sign(yawDiff) * movement.maxAngularSpeed;
  applyAngularAcceleration(movement, (desired - movement.angularVelocity) / Math.max(dt, 0.001));
}

function stickToTerrain(world: ECSWorld, id: EntityId, dt: number): void {
  const unit = world.getComponent(id, 'unit');
  const transform = world.getComponent(id, 'transform')!;
  const movement = world.getComponent(id, 'movement')!;
  if (!unit) return;
  const surface = sampleTerrainHeight(transform.position.x, transform.position.z);
  const goal = unit.targetDomain === 'air' ? surface + unit.flightAltitude : surface + unit.capsuleHalfHeight;
  const gap = goal - transform.position.y;
  transform.position.y += gap * Math.min(1, dt * GROUND_SNAP_SPEED);
  if (Math.abs(gap) < 0.05) movement.velocity.y = 0;
  if (movement.moveTarget) {
    const surfaceTarget = sampleTerrainHeight(movement.moveTarget.x, movement.moveTarget.z);
    movement.moveTarget.y = unit.targetDomain === 'air'
      ? surfaceTarget + unit.flightAltitude
      : surfaceTarget + unit.capsuleHalfHeight;
  }
}

export function fireWeapons(world: ECSWorld, tick: number, dt: number, rng: SeededRng, book: ProjectileBook): ProjectileSpawn[] {
  const nowMs = tick * dt * 1000;
  const spawned: ProjectileSpawn[] = [];
  for (const id of world.query('transform', 'combat', 'health')) {
    const health = world.getComponent(id, 'health')!;
    const combat = world.getComponent(id, 'combat')!;
    if (health.isDead) continue;
    const orders = world.getComponent(id, 'orders');
    if (orders?.kind === 'move') continue;
    combat.cooldown = Math.max(0, combat.cooldown - dt);
    const targetId = combat.targetId;
    if (targetId == null) continue;
    if (!isValidCombatTarget(world, id, targetId, combat.weapon)) {
      combat.targetId = null;
      continue;
    }
    const attackerTransform = world.getComponent(id, 'transform')!;
    const targetTransform = world.getComponent(targetId, 'transform')!;
    const dist = vec3Distance(attackerTransform.position, targetTransform.position);
    if (dist > combat.weapon.range) continue;
    if (!canFire(combat, nowMs)) continue;

    const dx = targetTransform.position.x - attackerTransform.position.x;
    const dz = targetTransform.position.z - attackerTransform.position.z;
    attackerTransform.yaw = normalizeAngle(Math.atan2(dx, dz));
    markFired(combat, nowMs);
    const spawn = book.launch({ world, attackerId: id, targetId, weapon: combat.weapon, tick, dt, rng });
    if (spawn) spawned.push(spawn);
  }
  return spawned;
}
