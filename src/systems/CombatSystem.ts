import type { ECSWorld } from '../ecs/ECSWorld';
import type { EntityId } from '../core/types';
import { vec3Distance, normalizeAngle } from '../core/types';
import { canFire, markFired } from '../components/Combat';
import { isValidCombatTarget } from '../combat/TargetingRules';
import type { ProjectileSystem } from './ProjectileSystem';

export interface HitEvent {
  attackerId: EntityId;
  targetId: EntityId;
  damage: number;
  position: { x: number; y: number; z: number };
}

/**
 * 战斗系统
 * - 处理射击冷却与开火判定
 * - 生成弹体（伤害由 ProjectileSystem 在弹体命中时结算）
 */
export class CombatSystem {
  constructor(private projectiles: ProjectileSystem) {}

  update(world: ECSWorld, dt: number, now: number): void {
    const entities = world.query('transform', 'combat', 'health');

    for (const id of entities) {
      const health = world.getComponent(id, 'health')!;
      const combat = world.getComponent(id, 'combat')!;
      if (health.isDead) continue;

      combat.cooldown = Math.max(0, combat.cooldown - dt);

      const targetId = combat.targetId;
      if (targetId == null) continue;
      if (!world.hasComponent(targetId, 'transform')) continue;
      if (!isValidCombatTarget(world, id, targetId, combat.weapon)) {
        combat.targetId = null;
        continue;
      }

      const attackerTransform = world.getComponent(id, 'transform')!;
      const targetTransform = world.getComponent(targetId, 'transform')!;
      const targetHealth = world.getComponent(targetId, 'health');
      if (!targetHealth || targetHealth.isDead) continue;

      const dist = vec3Distance(attackerTransform.position, targetTransform.position);
      if (dist > combat.weapon.range) continue;

      if (!canFire(combat, now)) continue;

      const dx = targetTransform.position.x - attackerTransform.position.x;
      const dz = targetTransform.position.z - attackerTransform.position.z;
      attackerTransform.yaw = normalizeAngle(Math.atan2(dx, dz));

      markFired(combat, now);
      const rangeFactor = dist / combat.weapon.range;
      this.projectiles.spawnAttackShot(world, id, targetId, combat.weapon, rangeFactor);
    }
  }

  /** 即时命中（FPS 射击用） */
  instantHit(
    world: ECSWorld,
    attackerId: EntityId,
    direction: { x: number; y: number; z: number },
    now: number,
    muzzleOrigin?: { x: number; y: number; z: number },
  ): void {
    const combat = world.getComponent(attackerId, 'combat');
    const attackerTransform = world.getComponent(attackerId, 'transform');
    const attackerUnit = world.getComponent(attackerId, 'unit');
    if (!combat || !attackerTransform || !attackerUnit) return;
    if (!canFire(combat, now)) return;

    markFired(combat, now);

    let bestTarget: EntityId | null = null;
    let bestDist = combat.weapon.range;

    const entities = world.query('transform', 'health');
    for (const id of entities) {
      if (id === attackerId) continue;
      if (!isValidCombatTarget(world, attackerId, id, combat.weapon)) continue;

      const unit = world.getComponent(id, 'unit');
      const building = world.getComponent(id, 'building');
      const radius = unit?.radius ?? building?.radius ?? 1;
      const targetTransform = world.getComponent(id, 'transform')!;
      const hit = this.rayCapsuleHit(
        attackerTransform.position,
        direction,
        targetTransform.position,
        radius,
        combat.weapon.range,
      );
      if (hit && hit < bestDist) {
        bestDist = hit;
        bestTarget = id;
      }
    }

    const rangeFactor = bestDist / combat.weapon.range;
    this.projectiles.spawnInstantShot(
      world,
      attackerId,
      direction,
      combat.weapon,
      bestTarget,
      bestDist,
      rangeFactor,
      muzzleOrigin,
    );
  }

  private rayCapsuleHit(
    origin: { x: number; y: number; z: number },
    dir: { x: number; y: number; z: number },
    center: { x: number; y: number; z: number },
    radius: number,
    maxDist: number,
  ): number | null {
    const ox = origin.x;
    const oz = origin.z;
    const dx = dir.x;
    const dz = dir.z;
    const cx = center.x;
    const cz = center.z;

    const fx = ox - cx;
    const fz = oz - cz;

    const a = dx * dx + dz * dz;
    const b = 2 * (fx * dx + fz * dz);
    const c = fx * fx + fz * fz - radius * radius;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;

    const sqrt = Math.sqrt(disc);
    const t1 = (-b - sqrt) / (2 * a);
    const t2 = (-b + sqrt) / (2 * a);
    const t = t1 >= 0 ? t1 : t2 >= 0 ? t2 : null;
    if (t == null || t > maxDist) return null;
    return t;
  }

  getHitEvents(): HitEvent[] {
    return this.projectiles.getHitEvents();
  }
}
