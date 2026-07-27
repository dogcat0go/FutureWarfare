import type { ECSWorld } from '../ecs/ECSWorld';
import type { EntityId, Vec3 } from '../core/types';
import { normalizeAngle } from '../core/types';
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

    if (alive.length === 1) {
      const id = alive[0];
      const unit = world.getComponent(id, 'unit')!;
      const y = terrain.getStandHeight(destinationXZ.x, destinationXZ.z, unit.capsuleHalfHeight);
      const moveTarget: Vec3 = { x: destinationXZ.x, y, z: destinationXZ.z };
      return [{
        entityId: id,
        moveTarget,
        faceTarget: { ...moveTarget },
      }];
    }

    let cx = 0;
    let cz = 0;
    let avgYaw = 0;
    const offsets: { id: EntityId; ox: number; oz: number; capsuleHalfHeight: number }[] = [];

    for (const id of alive) {
      const transform = world.getComponent(id, 'transform')!;
      const unit = world.getComponent(id, 'unit')!;
      cx += transform.position.x;
      cz += transform.position.z;
      avgYaw += transform.yaw;
      offsets.push({
        id,
        ox: transform.position.x,
        oz: transform.position.z,
        capsuleHalfHeight: unit.capsuleHalfHeight,
      });
    }

    cx /= alive.length;
    cz /= alive.length;
    avgYaw /= alive.length;

    const destY = terrain.getSurfaceHeight(destinationXZ.x, destinationXZ.z);
    const dx = destinationXZ.x - cx;
    const dz = destinationXZ.z - cz;
    const moveDist = Math.sqrt(dx * dx + dz * dz);

    let moveYaw: number;
    if (moveDist > 1.5) {
      moveYaw = Math.atan2(dx, dz);
    } else {
      moveYaw = avgYaw;
    }

    const rotateAngle = normalizeAngle(moveYaw - avgYaw);

    const faceTarget: Vec3 = {
      x: destinationXZ.x + Math.sin(moveYaw) * 8,
      y: destY,
      z: destinationXZ.z + Math.cos(moveYaw) * 8,
    };

    const slots: FormationSlot[] = [];

    for (const { id, ox, oz, capsuleHalfHeight } of offsets) {
      const localX = ox - cx;
      const localZ = oz - cz;

      const rx = localX * Math.cos(rotateAngle) + localZ * Math.sin(rotateAngle);
      const rz = -localX * Math.sin(rotateAngle) + localZ * Math.cos(rotateAngle);

      const tx = destinationXZ.x + rx;
      const tz = destinationXZ.z + rz;
      const ty = terrain.getStandHeight(tx, tz, capsuleHalfHeight);

      slots.push({
        entityId: id,
        moveTarget: { x: tx, y: ty, z: tz },
        faceTarget: { ...faceTarget, y: ty },
      });
    }

    return slots;
  }
}
