import type { ECSWorld } from '../ecs/ECSWorld';
import { vec3Distance } from '../core/types';

const APPROACH_RANGE_FACTOR = 0.7;

/**
 * 根据 combat.targetId 更新追击/朝向（玩家手动攻击与 AI 共用）
 */
export class CombatOrderSystem {
  update(world: ECSWorld): void {
    const entities = world.query('transform', 'combat', 'movement', 'health');

    for (const id of entities) {
      const combat = world.getComponent(id, 'combat')!;
      const movement = world.getComponent(id, 'movement')!;
      const health = world.getComponent(id, 'health')!;

      if (health.isDead || combat.targetId == null) continue;
      if (world.hasComponent(id, 'building')) continue;

      const targetId = combat.targetId;
      if (!world.hasComponent(targetId, 'transform')) {
        this.clearTarget(combat, movement);
        continue;
      }

      const targetHealth = world.getComponent(targetId, 'health');
      const targetTransform = world.getComponent(targetId, 'transform')!;
      if (!targetHealth || targetHealth.isDead) {
        this.clearTarget(combat, movement);
        continue;
      }

      const attackerTransform = world.getComponent(id, 'transform')!;
      const dist = vec3Distance(attackerTransform.position, targetTransform.position);

      movement.faceTarget = { ...targetTransform.position };

      if (dist > combat.weapon.range * APPROACH_RANGE_FACTOR) {
        movement.moveTarget = { ...targetTransform.position };
      } else {
        movement.moveTarget = null;
      }
    }
  }

  private clearTarget(
    combat: import('../components/Combat').Combat,
    movement: import('../components/Movement').Movement,
  ): void {
    combat.targetId = null;
    movement.moveTarget = null;
    movement.faceTarget = null;
  }
}
