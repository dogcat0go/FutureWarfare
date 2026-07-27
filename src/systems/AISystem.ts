import type { ECSWorld } from '../ecs/ECSWorld';
import { AIState } from '../components/AI';
import { Faction } from '../core/types';
import { GameConfig } from '../core/GameConfig';
import {
  canWeaponTargetDomain,
  getEntityFaction,
  getTargetDomain,
} from '../combat/TargetingRules';

/**
 * 简易敌方 AI：感知玩家单位 → 移动接近 → 攻击
 * （autoCombatEnabled=false 时不寻敌、不攻击）
 */
export class AISystem {
  update(world: ECSWorld): void {
    if (!GameConfig.autoCombatEnabled) {
      this.clearAllCombatTargets(world);
      return;
    }
    const aiEntities = world.query('ai', 'transform', 'unit', 'health', 'combat', 'movement');

    for (const id of aiEntities) {
      const ai = world.getComponent(id, 'ai')!;
      const unit = world.getComponent(id, 'unit')!;
      const health = world.getComponent(id, 'health')!;
      const combat = world.getComponent(id, 'combat')!;
      const movement = world.getComponent(id, 'movement')!;
      const controllable = world.getComponent(id, 'controllable');

      if (health.isDead || controllable?.possessed) continue;
      if (unit.faction !== Faction.Enemy) continue;

      const transform = world.getComponent(id, 'transform')!;
      let nearestPlayer: number | null = null;
      let nearestDist = ai.aggroRange;

      const allTargets = world.query('transform', 'health');
      for (const otherId of allTargets) {
        if (otherId === id) continue;
        const otherFaction = getEntityFaction(world, otherId);
        if (otherFaction !== Faction.Player) continue;
        const otherHealth = world.getComponent(otherId, 'health')!;
        if (otherHealth.isDead) continue;

        const domain = getTargetDomain(world, otherId);
        if (!canWeaponTargetDomain(combat.weapon, domain)) continue;

        const otherTransform = world.getComponent(otherId, 'transform')!;
        const dx = otherTransform.position.x - transform.position.x;
        const dz = otherTransform.position.z - transform.position.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist < nearestDist) {
          nearestDist = dist;
          nearestPlayer = otherId;
        }
      }

      if (nearestPlayer != null) {
        ai.state = AIState.Attack;
        ai.attackTargetId = nearestPlayer;
        combat.targetId = nearestPlayer;
      } else {
        ai.state = AIState.Idle;
        ai.attackTargetId = null;
        combat.targetId = null;
        movement.moveTarget = null;
        movement.faceTarget = null;
      }
    }
  }

  private clearAllCombatTargets(world: ECSWorld): void {
    const entities = world.query('ai', 'combat', 'movement', 'unit');
    for (const id of entities) {
      const unit = world.getComponent(id, 'unit');
       if (unit?.faction !== Faction.Enemy) continue;

      const ai = world.getComponent(id, 'ai');
      const combat = world.getComponent(id, 'combat');
      const movement = world.getComponent(id, 'movement');
      if (ai) {
        ai.state = AIState.Idle;
        ai.attackTargetId = null;
      }
      if (combat) combat.targetId = null;
      if (movement) {
        movement.moveTarget = null;
        movement.faceTarget = null;
      }
    }
  }
}
