import type { ECSWorld } from './ecs/ECSWorld';
import type { EntityId, Vec3 } from './math';
import { vec3Distance, vec3DistXZ } from './math';
import type { SeededRng } from './rng';
import {
  DamageType,
  type Combat,
  type Health,
  type TargetDomain,
  type UnitCategory,
  type WeaponSpec,
} from './components';
import { DIRECT_HIT_PADDING } from './constants';

export function getEntityFaction(world: ECSWorld, id: EntityId) {
  return world.getComponent(id, 'unit')?.faction ?? world.getComponent(id, 'building')?.faction ?? null;
}

export function getTargetDomain(world: ECSWorld, id: EntityId): TargetDomain {
  return world.getComponent(id, 'unit')?.targetDomain ?? 'ground';
}

export function getUnitCategory(world: ECSWorld, id: EntityId): UnitCategory | 'building' {
  const unit = world.getComponent(id, 'unit');
  if (unit) return unit.category;
  if (world.hasComponent(id, 'building')) return 'building';
  return 'infantry';
}

export function hitboxRadius(world: ECSWorld, id: EntityId): number {
  return world.getComponent(id, 'unit')?.radius ?? world.getComponent(id, 'building')?.radius ?? 0.5;
}

export function canWeaponTargetDomain(weapon: WeaponSpec, domain: TargetDomain): boolean {
  if (domain === 'air') return weapon.canTargetAir === true;
  return weapon.canTargetGround !== false;
}

export function isValidCombatTarget(
  world: ECSWorld,
  attackerId: EntityId,
  targetId: EntityId,
  weapon: WeaponSpec,
): boolean {
  if (attackerId === targetId) return false;
  const attackerFaction = getEntityFaction(world, attackerId);
  const targetFaction = getEntityFaction(world, targetId);
  if (!attackerFaction || !targetFaction || attackerFaction === targetFaction) return false;
  const health = world.getComponent(targetId, 'health');
  if (!health || health.isDead) return false;
  return canWeaponTargetDomain(weapon, getTargetDomain(world, targetId));
}

export function applyCategoryDamageMultiplier(
  weapon: WeaponSpec,
  category: UnitCategory | 'building',
  baseDamage: number,
): number {
  const mult = weapon.damageMultipliers?.[category];
  return mult != null ? baseDamage * mult : baseDamage;
}

export function computeDamage(args: {
  baseDamage: number;
  damageType: DamageType;
  armorPenetration: number;
  targetArmor: number;
  rangeFactor: number;
}): number {
  const rangeFactor = Math.max(0, args.rangeFactor);
  const distanceMult = rangeFactor <= 1 ? 1 : Math.max(0.2, 1 - (rangeFactor - 1) * 0.5);
  const raw = args.baseDamage * distanceMult;
  const effectiveArmor = args.targetArmor * (1 - args.armorPenetration);
  const divisor = args.damageType === DamageType.Explosive ? 50
    : args.damageType === DamageType.Energy ? 150
      : 100;
  const mitigation = effectiveArmor / (effectiveArmor + divisor);
  return Math.max(1, Math.round(raw - raw * mitigation));
}

export function aimPoint(world: ECSWorld, id: EntityId): Vec3 | null {
  const transform = world.getComponent(id, 'transform');
  if (!transform) return null;
  const unit = world.getComponent(id, 'unit');
  const building = world.getComponent(id, 'building');
  const height = unit ? unit.radius * 1.6 : (building?.radius ?? 1) * 1.2;
  return {
    x: transform.position.x,
    y: transform.position.y + height,
    z: transform.position.z,
  };
}

export function applySpread(direction: Vec3, spreadRad: number, rng: SeededRng): Vec3 {
  const len = Math.hypot(direction.x, direction.y, direction.z) || 1;
  if (spreadRad <= 0) {
    return { x: direction.x / len, y: direction.y / len, z: direction.z / len };
  }
  const yaw = Math.atan2(direction.x, direction.z);
  const pitch = Math.atan2(direction.y, Math.hypot(direction.x, direction.z));
  const spreadYaw = yaw + (rng.next() - 0.5) * spreadRad * 2;
  const spreadPitch = pitch + (rng.next() - 0.5) * spreadRad * 2;
  const cosP = Math.cos(spreadPitch);
  return {
    x: Math.sin(spreadYaw) * cosP,
    y: Math.sin(spreadPitch),
    z: Math.cos(spreadYaw) * cosP,
  };
}

export function directHitRadius(hitbox: number): number {
  return hitbox + DIRECT_HIT_PADDING;
}

/** 按落点结算。目标在飞行期间走开就是未命中；溅射只看爆炸半径。 */
export function resolveImpact(args: {
  world: ECSWorld;
  attackerId: EntityId;
  weapon: WeaponSpec;
  rangeFactor: number;
  impact: Vec3;
  intendedTargetId: EntityId | null;
  nearby: EntityId[];
}): { targetId: EntityId; damage: number; position: Vec3 }[] {
  if ((args.weapon.explosionRadius ?? 0) > 0) {
    return resolveSplash(args);
  }
  return resolveDirect(args);
}

function resolveDirect(args: {
  world: ECSWorld;
  attackerId: EntityId;
  weapon: WeaponSpec;
  rangeFactor: number;
  impact: Vec3;
  intendedTargetId: EntityId | null;
}): { targetId: EntityId; damage: number; position: Vec3 }[] {
  const targetId = args.intendedTargetId;
  if (targetId == null) return [];
  if (!canDamage(args.world, args.attackerId, args.weapon, targetId)) return [];
  const aim = aimPoint(args.world, targetId);
  if (!aim) return [];
  if (vec3Distance(args.impact, aim) > directHitRadius(hitboxRadius(args.world, targetId))) return [];
  const hit = damageOne(args.world, args.weapon, args.rangeFactor, targetId);
  return hit ? [hit] : [];
}

function resolveSplash(args: {
  world: ECSWorld;
  attackerId: EntityId;
  weapon: WeaponSpec;
  rangeFactor: number;
  impact: Vec3;
  nearby: EntityId[];
}): { targetId: EntityId; damage: number; position: Vec3 }[] {
  const radius = args.weapon.explosionRadius ?? 0;
  const hits = [];
  for (const id of args.nearby) {
    if (!canDamage(args.world, args.attackerId, args.weapon, id)) continue;
    const transform = args.world.getComponent(id, 'transform');
    if (!transform) continue;
    const domain = getTargetDomain(args.world, id);
    const dist = domain === 'air'
      ? vec3Distance(args.impact, transform.position)
      : vec3DistXZ(args.impact, transform.position);
    if (dist > radius) continue;
    const hit = damageOne(args.world, args.weapon, args.rangeFactor, id);
    if (hit) hits.push(hit);
  }
  return hits;
}

function canDamage(world: ECSWorld, attackerId: EntityId, weapon: WeaponSpec, targetId: EntityId): boolean {
  if (attackerId === targetId) return false;
  const attackerFaction = getEntityFaction(world, attackerId);
  const targetFaction = getEntityFaction(world, targetId);
  if (!attackerFaction || !targetFaction || attackerFaction === targetFaction) return false;
  const health = world.getComponent(targetId, 'health');
  if (!health || health.isDead) return false;
  return canWeaponTargetDomain(weapon, getTargetDomain(world, targetId));
}

function damageOne(
  world: ECSWorld,
  weapon: WeaponSpec,
  rangeFactor: number,
  targetId: EntityId,
): { targetId: EntityId; damage: number; position: Vec3 } | null {
  const health = world.getComponent(targetId, 'health');
  const transform = world.getComponent(targetId, 'transform');
  if (!health || !transform || health.isDead) return null;
  const scaled = applyCategoryDamageMultiplier(weapon, getUnitCategory(world, targetId), weapon.damage);
  const finalDamage = computeDamage({
    baseDamage: scaled,
    damageType: weapon.damageType,
    armorPenetration: weapon.armorPenetration,
    targetArmor: health.armor,
    rangeFactor,
  });
  applyHealthDamage(health, finalDamage);
  return { targetId, damage: finalDamage, position: { ...transform.position } };
}

export function applyHealthDamage(health: Health, amount: number): void {
  health.current = Math.max(0, health.current - amount);
  if (health.current <= 0) {
    health.isDead = true;
    health.current = 0;
  }
}

export function canFireAt(combat: Combat): boolean {
  return combat.targetId != null;
}
