import { planFormation } from '@fw/sim';
import type { ECSWorld } from '../ecs/ECSWorld';
import type { EntityId, Vec3 } from '../core/types';
import type { TerrainProvider } from '../world/TerrainProvider';

export interface FormationSlot {
  entityId: EntityId;
  moveTarget: Vec3;
  faceTarget: Vec3;
}

/**
 * 编队移动规划
 *
 * 1. 计算选中单位的几何中心
 * 2. 记录各单位相对中心的偏移（保持队形）
 * 3. 将队形整体旋转，使「前进方向」对齐移动方向
 * 4. 平移至目标点，各槽位贴地
 */
export class FormationPlanner {
  static planMove(
    world: ECSWorld,
    unitIds: EntityId[],
    destinationXZ: { x: number; z: number },
    terrain: TerrainProvider,
  ): FormationSlot[] {
    const alive = unitIds.filter((id) => {
      const health = world.getComponent(id, 'health');
      const transform = world.getComponent(id, 'transform');
      return health && !health.isDead && transform;
    });

    if (alive.length === 0) return [];
    const bodies = alive.map((id) => {
      const transform = world.getComponent(id, 'transform')!;
      const unit = world.getComponent(id, 'unit')!;
      return {
        id,
        x: transform.position.x,
        z: transform.position.z,
        radius: unit.radius,
        yaw: transform.yaw,
      };
    });
    return planFormation(bodies, destinationXZ).map((slot) => {
      const unit = world.getComponent(slot.id, 'unit')!;
      const y = terrain.getStandHeight(slot.x, slot.z, unit.capsuleHalfHeight);
      const moveTarget: Vec3 = { x: slot.x, y, z: slot.z };
      return { entityId: slot.id, moveTarget, faceTarget: { ...moveTarget } };
    });
  }
}
