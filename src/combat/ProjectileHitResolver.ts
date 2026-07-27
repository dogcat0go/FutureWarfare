import type { ECSWorld } from '../ecs/ECSWorld';
import type { EntityId, Vec3 } from '../core/types';
import { vec3Distance } from '../core/types';
import { DamageCalculator } from './DamageCalculator';
import type { WeaponSpec } from '../components/Combat';
import type { HitEvent } from '../systems/CombatSystem';
import {
  applyCategoryDamageMultiplier,
  canWeaponTargetDomain,
  getEntityFaction,
  getTargetDomain,
  getUnitCategory,
} from './TargetingRules';

/** 弹体到达后如何结算伤害与触发特效 */
export enum HitResolution {
  /** 对预定单体结算（步枪/机枪） */
  Direct = 'direct',
  /** 在落点按爆炸半径溅射 */
  Explosion = 'explosion',
}

export interface ProjectileHitContext {
  world: ECSWorld;
  attackerId: EntityId;
  weapon: WeaponSpec;
  rangeFactor: number;
  impactPosition: Vec3;
  /** Direct 结算时的预定目标；Explosion 可忽略 */
  targetId: EntityId | null;
}

export function hitResolutionForWeapon(weapon: WeaponSpec): HitResolution {
  return weapon.explosionRadius != null && weapon.explosionRadius > 0
    ? HitResolution.Explosion
    : HitResolution.Direct;
}

/**
 * 统一伤害结算入口：Direct / Explosion 共用 DamageCalculator
 */
export function resolveProjectileHit(
  ctx: ProjectileHitContext,
  hitEvents: HitEvent[],
): void {
  if (hitResolutionForWeapon(ctx.weapon) === HitResolution.Explosion) {
    resolveExplosionHit(ctx, hitEvents);
  } else {
    resolveDirectHit(ctx, hitEvents);
  }
}

function resolveDirectHit(ctx: ProjectileHitContext, hitEvents: HitEvent[]): void {
  if (ctx.targetId == null) return;

  const targetHealth = ctx.world.getComponent(ctx.targetId, 'health');
  const targetTransform = ctx.world.getComponent(ctx.targetId, 'transform');
  if (!targetHealth || targetHealth.isDead || !targetTransform) return;

  applyDamageToTarget(
    ctx,
    ctx.targetId,
    targetHealth,
    targetTransform.position,
    hitEvents,
  );
}

function resolveExplosionHit(ctx: ProjectileHitContext, hitEvents: HitEvent[]): void {
  const radius = ctx.weapon.explosionRadius ?? 0;
  if (radius <= 0) return;

  const attackerFaction = getEntityFaction(ctx.world, ctx.attackerId);
  if (!attackerFaction) return;

  const impact = ctx.impactPosition;
  const candidates = ctx.world.query('transform', 'health');

  for (const id of candidates) {
    if (id === ctx.attackerId) continue;

    const targetFaction = getEntityFaction(ctx.world, id);
    if (!targetFaction || targetFaction === attackerFaction) continue;

    const health = ctx.world.getComponent(id, 'health')!;
    if (health.isDead) continue;

    const transform = ctx.world.getComponent(id, 'transform')!;
    if (vec3Distance(impact, transform.position) > radius) continue;

    applyDamageToTarget(ctx, id, health, transform.position, hitEvents);
  }
}

function canDamageTarget(ctx: ProjectileHitContext, targetId: EntityId): boolean {
  const domain = getTargetDomain(ctx.world, targetId);
  return canWeaponTargetDomain(ctx.weapon, domain);
}

function applyDamageToTarget(
  ctx: ProjectileHitContext,
  targetId: EntityId,
  targetHealth: import('../components/Health').Health,
  position: Vec3,
  hitEvents: HitEvent[],
): void {
  if (!canDamageTarget(ctx, targetId)) return;
  const category = getUnitCategory(ctx.world, targetId);
  const scaledDamage = applyCategoryDamageMultiplier(
    ctx.weapon,
    category,
    ctx.weapon.damage,
  );

  const result = DamageCalculator.compute({
    baseDamage: scaledDamage,
    damageType: ctx.weapon.damageType,
    armorPenetration: ctx.weapon.armorPenetration,
    targetArmor: targetHealth.armor,
    rangeFactor: ctx.rangeFactor,
  });

  targetHealth.current = Math.max(0, targetHealth.current - result.finalDamage);
  if (targetHealth.current <= 0) {
    targetHealth.isDead = true;
    targetHealth.current = 0;
  }

  hitEvents.push({
    attackerId: ctx.attackerId,
    targetId,
    damage: result.finalDamage,
    position: { ...position },
  });
}
