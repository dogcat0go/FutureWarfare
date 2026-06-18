import type { ECSWorld } from '../ecs/ECSWorld';
import type { EntityId } from '../core/types';
import {
  vec3,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  normalizeAngle,
} from '../core/types';
import {
  resetFrameAcceleration,
  applyAcceleration,
  applyAngularAcceleration,
  dampForDt,
} from '../components/Movement';
import type { TerrainProvider } from '../world/TerrainProvider';

const GROUND_SNAP_SPEED = 20;

/**
 * 运动积分系统
 *
 * 每帧：
 * 1. 重置加速度累加器
 * 2. 根据 moveTarget / faceTarget 或外力计算加速度
 * 3. 积分速度、角速度（水平为主）
 * 4. 应用阻尼
 * 5. 积分位置、朝向
 * 6. 地形贴地
 */
export class MovementSystem {
  constructor(private terrain: TerrainProvider | null = null) {}

  update(world: ECSWorld, dt: number): void {
    const entities = world.query('transform', 'movement');

    for (const id of entities) {
      const transform = world.getComponent(id, 'transform')!;
      const movement = world.getComponent(id, 'movement')!;
      const controllable = world.getComponent(id, 'controllable');
      const health = world.getComponent(id, 'health');

      if (health?.isDead) continue;

      const isPossessed = controllable?.possessed ?? false;

      // FPS 模式由 FPSMode 在本帧已写入 acceleration，不可在此清零
      if (!isPossessed) {
        resetFrameAcceleration(movement);
        this.applyRTSMovement(id, world, movement, transform, dt);
      }

      if (isPossessed) {
        // FPSMode 已直接更新 velocity，此处仅钳制速度并处理 Y
        movement.acceleration = { x: 0, y: 0, z: 0 };
      } else {
        movement.velocity.x += movement.acceleration.x * dt;
        movement.velocity.z += movement.acceleration.z * dt;
        movement.velocity.y = 0;
      }

      const speed = vec3Length(movement.velocity);
      if (speed > movement.maxSpeed * 1.25) {
        // 允许 FPS 冲刺略高于 maxSpeed（与 FPSMode sprintMult 一致）
        const cap = isPossessed ? movement.maxSpeed * 1.25 : movement.maxSpeed;
        const scale = cap / speed;
        movement.velocity = vec3Scale(movement.velocity, scale);
      } else if (!isPossessed && speed > movement.maxSpeed) {
        const scale = movement.maxSpeed / speed;
        movement.velocity = vec3Scale(movement.velocity, scale);
      }

      movement.angularVelocity += movement.angularAcceleration * dt;
      movement.angularVelocity = Math.max(
        -movement.maxAngularSpeed,
        Math.min(movement.maxAngularSpeed, movement.angularVelocity),
      );

      if (!isPossessed) {
        const linearDamp = dampForDt(movement.linearDamping, dt);
        movement.velocity = vec3Scale(movement.velocity, linearDamp);
        movement.angularVelocity *= dampForDt(movement.angularDamping, dt);
      }

      transform.position.x += movement.velocity.x * dt;
      transform.position.z += movement.velocity.z * dt;

      if (isPossessed) {
        transform.position.y += movement.velocity.y * dt;
      }

      transform.yaw = normalizeAngle(transform.yaw + movement.angularVelocity * dt);

      this.applyTerrainGrounding(id, world, transform, movement, dt);
    }
  }

  /** 地形贴地：Y 平滑跟随地表，移动目标也保持有效高度 */
  private applyTerrainGrounding(
    id: EntityId,
    world: ECSWorld,
    transform: import('../components/Transform').Transform,
    movement: import('../components/Movement').Movement,
    dt: number,
  ): void {
    const unit = world.getComponent(id, 'unit');
    if (!unit || !this.terrain) {
      if (unit) transform.position.y = unit.radius;
      return;
    }

    const standY = this.terrain.getStandHeight(
      transform.position.x,
      transform.position.z,
      unit.radius,
    );

    const gap = standY - transform.position.y;
    transform.position.y += gap * Math.min(1, dt * GROUND_SNAP_SPEED);

    if (Math.abs(gap) < 0.05) {
      movement.velocity.y = 0;
    }

    if (movement.moveTarget) {
      movement.moveTarget.y = this.terrain.getStandHeight(
        movement.moveTarget.x,
        movement.moveTarget.z,
        unit.radius,
      );
    }
  }

  private applyRTSMovement(
    id: EntityId,
    world: ECSWorld,
    movement: import('../components/Movement').Movement,
    transform: import('../components/Transform').Transform,
    dt: number,
  ): void {
    if (movement.moveTarget) {
      const dist = vec3DistanceFlat(movement.moveTarget, transform.position);
      const unit = world.getComponent(id, 'unit');
      const stopDist = (unit?.radius ?? 0.5) * 1.5;

      if (dist > stopDist) {
        const len = Math.sqrt(
          (movement.moveTarget.x - transform.position.x) ** 2 +
          (movement.moveTarget.z - transform.position.z) ** 2,
        );
        if (len > 1e-4) {
          const desired = vec3Scale(
            vec3Normalize(vec3SubFlat(movement.moveTarget, transform.position)),
            movement.maxAcceleration,
          );
          applyAcceleration(movement, desired);
        }
      } else {
        movement.moveTarget = null;
        movement.velocity = vec3Scale(movement.velocity, 0.5);
      }
    }

    const facePoint = movement.faceTarget ?? movement.moveTarget;
    if (facePoint) {
      const dx = facePoint.x - transform.position.x;
      const dz = facePoint.z - transform.position.z;
      const targetYaw = Math.atan2(dx, dz);
      const yawDiff = normalizeAngle(targetYaw - transform.yaw);

      if (Math.abs(yawDiff) > 0.05) {
        const desiredOmega = Math.sign(yawDiff) * movement.maxAngularSpeed;
        const alpha = (desiredOmega - movement.angularVelocity) / Math.max(dt, 0.001);
        applyAngularAcceleration(movement, alpha);
      }
    }
  }
}

function vec3SubFlat(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) {
  return vec3(a.x - b.x, 0, a.z - b.z);
}

function vec3DistanceFlat(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
): number {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dz * dz);
}
