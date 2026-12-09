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
import { getProjectileProfile, landOnTerrain, ProjectileShape, TrajectoryType } from './data/projectiles';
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
    const aimed: Vec3 = {
      x: origin.x + dir.x * travel,
      y: origin.y + dir.y * travel,
      z: origin.z + dir.z * travel,
    };
    const impact = landOnTerrain(profile, origin, aimed);
    const flightDist = Math.hypot(impact.x - origin.x, impact.y - origin.y, impact.z - origin.z);

    let impactTick = args.tick;
    if (profile.trajectory !== TrajectoryType.Hitscan) {
      const minFlight = profile.shape === ProjectileShape.Shell
        ? MIN_SHELL_FLIGHT_TIME_SEC
        : MIN_FLIGHT_TIME_SEC;
      const flight = Math.max(flightDist / Math.max(profile.speed, 0.001), minFlight);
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

/**
 * 双方规则相同。
 * 空闲：在仇恨距离内锁定并会追击。
 * 移动：目的地不变，只锁定武器射程内的敌人，路过时开火。
 * 攻击：保持玩家指定的目标。
 * 建筑每 tick 在射程内重选。
 */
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
    if (orders.kind === 'attack') continue;
    const health = world.getComponent(id, 'health')!;
    if (health.isDead) continue;
    const unit = world.getComponent(id, 'unit')!;
    const combat = world.getComponent(id, 'combat')!;
    const transform = world.getComponent(id, 'transform')!;
    const range = orders.kind === 'move' ? combat.weapon.range : unit.aggroRange;
    combat.targetId = nearestEnemy(
      world,
      grid,
      id,
      unit.faction,
      transform.position,
      range,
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

export function combatOrders(world: ECSWorld): void {
  for (const id of world.query('transform', 'combat', 'movement', 'health')) {
    if (world.hasComponent(id, 'building')) continue;
    const combat = world.getComponent(id, 'combat')!;
    const movement = world.getComponent(id, 'movement')!;
    const health = world.getComponent(id, 'health')!;
    const orders = world.getComponent(id, 'orders');
    if (health.isDead) continue;
    if (orders?.kind === 'move') continue;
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

/** 沿前进方向的坡度。超过兵种上限就停住，上坡时减速。空中单位不限制。 */
function climbScale(
  world: ECSWorld,
  id: EntityId,
  transform: import('./components').Transform,
  movement: Movement,
): number {
  const unit = world.getComponent(id, 'unit');
  if (!unit || unit.targetDomain === 'air' || movement.maxClimbSlope >= 10) return 1;
  let dx = movement.velocity.x;
  let dz = movement.velocity.z;
  if (movement.moveTarget) {
    dx = movement.moveTarget.x - transform.position.x;
    dz = movement.moveTarget.z - transform.position.z;
  }
  const len = Math.hypot(dx, dz);
  if (len < 0.08) return 1;
  const step = 1;
  const aheadX = transform.position.x + (dx / len) * step;
  const aheadZ = transform.position.z + (dz / len) * step;
  const slope = (sampleTerrainHeight(aheadX, aheadZ) - sampleTerrainHeight(transform.position.x, transform.position.z)) / step;
  if (slope <= 0.02) return 1;
  if (slope > movement.maxClimbSlope) return 0;
  return 1 - (slope / movement.maxClimbSlope) * 0.55;
}

export function integrateMovement(world: ECSWorld, dt: number): void {
  for (const id of world.query('transform', 'movement')) {
    const transform = world.getComponent(id, 'transform')!;
    const movement = world.getComponent(id, 'movement')!;
    const health = world.getComponent(id, 'health');
    if (health?.isDead) continue;

    resetFrameAcceleration(movement);
    steer(world, id, movement, transform, dt);

    movement.velocity.x += movement.acceleration.x * dt;
    movement.velocity.z += movement.acceleration.z * dt;
    movement.velocity.y = 0;

    const speed = vec3Length(movement.velocity);
    if (speed > movement.maxSpeed) {
      movement.velocity = vec3Scale(movement.velocity, movement.maxSpeed / speed);
    }
    const climb = climbScale(world, id, transform, movement);
    if (climb < 1) {
      movement.velocity.x *= climb;
      movement.velocity.z *= climb;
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
    if (dist <= stopDist) {
      movement.moveTarget = null;
      movement.velocity = vec3Scale(movement.velocity, 0.5);
      const orders = world.getComponent(id, 'orders');
      if (orders?.kind === 'move') orders.kind = 'idle';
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

    const orders = world.getComponent(id, 'orders');
    if (orders?.kind !== 'move') {
      const dx = targetTransform.position.x - attackerTransform.position.x;
      const dz = targetTransform.position.z - attackerTransform.position.z;
      attackerTransform.yaw = normalizeAngle(Math.atan2(dx, dz));
    }
    markFired(combat, nowMs);
    const spawn = book.launch({ world, attackerId: id, targetId, weapon: combat.weapon, tick, dt, rng });
    if (spawn) spawned.push(spawn);
  }
  return spawned;
}
