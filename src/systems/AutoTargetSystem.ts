import type { ECSWorld } from '../ecs/ECSWorld';
import { Faction } from '../core/types';
import { vec3Distance } from '../core/types';
import {
  canWeaponTargetDomain,
  getEntityFaction,
  getTargetDomain,
} from '../combat/TargetingRules';

/**
 * 固定建筑/炮塔自动寻敌（如防空炮塔）
 */
export class AutoTargetSystem {
  update(world: ECSWorld): void {
    const turrets = world.query('transform', 'combat', 'health', 'building');

    for (const id of turrets) {
      const building = world.getComponent(id, 'building')!;
      const combat = world.getComponent(id, 'combat')!;
      const health = world.getComponent(id, 'health')!;
      if (health.isDead) continue;

      const transform = world.getComponent(id, 'transform')!;
      let bestTarget: number | null = null;
      let bestDist = combat.weapon.range;

      const candidates = world.query('transform', 'health');
      for (const otherId of candidates) {
        if (otherId === id) continue;

        const otherFaction = getEntityFaction(world, otherId);
        if (!otherFaction || otherFaction === building.faction) continue;

        const otherHealth = world.getComponent(otherId, 'health')!;
        if (otherHealth.isDead) continue;

        const domain = getTargetDomain(world, otherId);
        if (!canWeaponTargetDomain(combat.weapon, domain)) continue;

        const otherTransform = world.getComponent(otherId, 'transform')!;
        const dist = vec3Distance(transform.position, otherTransform.position);
        if (dist <= bestDist) {
          bestDist = dist;
          bestTarget = otherId;
        }
      }

      combat.targetId = bestTarget;
    }

    this.updateAircraftAutoTarget(world);
  }

  /** 战机自动攻击射程内最近敌人 */
  private updateAircraftAutoTarget(world: ECSWorld): void {
    const aircraft = world.query('transform', 'combat', 'health', 'unit', 'ai');

    for (const id of aircraft) {
      const unit = world.getComponent(id, 'unit')!;
      if (unit.targetDomain !== 'air') continue;
      const health = world.getComponent(id, 'health')!;
      const controllable = world.getComponent(id, 'controllable');
      if (health.isDead || controllable?.possessed) continue;

      const combat = world.getComponent(id, 'combat')!;
      if (combat.targetId != null) continue;

      const transform = world.getComponent(id, 'transform')!;
      let bestTarget: number | null = null;
      let bestDist = combat.weapon.range;

      const candidates = world.query('transform', 'health');
      for (const otherId of candidates) {
        if (otherId === id) continue;

        const otherFaction = getEntityFaction(world, otherId);
        if (!otherFaction || otherFaction === unit.faction) continue;

        const otherHealth = world.getComponent(otherId, 'health')!;
        if (otherHealth.isDead) continue;

        const domain = getTargetDomain(world, otherId);
        if (!canWeaponTargetDomain(combat.weapon, domain)) continue;

        const otherTransform = world.getComponent(otherId, 'transform')!;
        const dist = vec3Distance(transform.position, otherTransform.position);
        if (dist <= bestDist) {
          bestDist = dist;
          bestTarget = otherId;
        }
      }

      if (bestTarget != null) {
        combat.targetId = bestTarget;
      }
    }
  }
}
