import type { ECSWorld } from '../ecs/ECSWorld';
import type { EntityId } from '../core/types';
import { Faction } from '../core/types';
import type { WeaponSpec } from '../components/Combat';
import type { UnitCategory, TargetDomain } from '../components/Unit';

export function getEntityFaction(world: ECSWorld, id: EntityId): Faction | null {
  const unit = world.getComponent(id, 'unit');
  if (unit) return unit.faction;
  const building = world.getComponent(id, 'building');
  if (building) return building.faction;
  return null;
}

export function getTargetDomain(world: ECSWorld, id: EntityId): TargetDomain {
  const unit = world.getComponent(id, 'unit');
  if (unit) return unit.targetDomain;
  return 'ground';
}

export function getUnitCategory(world: ECSWorld, id: EntityId): UnitCategory | 'building' {
  const unit = world.getComponent(id, 'unit');
  if (unit) return unit.category;
  if (world.hasComponent(id, 'building')) return 'building';
  return 'infantry';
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

  const domain = getTargetDomain(world, targetId);
  return canWeaponTargetDomain(weapon, domain);
}

export function applyCategoryDamageMultiplier(
  weapon: WeaponSpec,
  category: UnitCategory | 'building',
  baseDamage: number,
): number {
  const mult = weapon.damageMultipliers?.[category];
  return mult != null ? baseDamage * mult : baseDamage;
}
