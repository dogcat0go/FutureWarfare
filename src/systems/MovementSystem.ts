import type { ECSWorld } from '../ecs/ECSWorld';
import type { EntityId } from '../core/types';
import {
  vec3Length,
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
import { forwardFromYaw } from '../components/Transform';

const GROUND_SNAP_SPEED = 20;
/** 与目标朝向误差小于此值（弧度）才允许前进 */
const TURN_ALIGN_THRESHOLD = 0.1;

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

    if (unit.targetDomain === 'air') {
      const surfaceY = this.terrain.getSurfaceHeight(transform.position.x, transform.position.z);
      const cruiseY = surfaceY + unit.flightAltitude;
      const gap = cruiseY - transform.position.y;
      transform.position.y += gap * Math.min(1, dt * GROUND_SNAP_SPEED);
      if (movement.moveTarget) {
        movement.moveTarget.y = cruiseY;
      }
      return;
    }

    const standY = this.terrain.getStandHeight(
      transform.position.x,
      transform.position.z,
      unit.capsuleHalfHeight,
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
        unit.capsuleHalfHeight,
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

      if (dist <= stopDist) {
        movement.moveTarget = null;
        movement.velocity = vec3Scale(movement.velocity, 0.5);
      } else {
        const dx = movement.moveTarget.x - transform.position.x;
        const dz = movement.moveTarget.z - transform.position.z;
        const travelYaw = Math.atan2(dx, dz);
        const yawDiff = normalizeAngle(travelYaw - transform.yaw);

        if (Math.abs(yawDiff) > TURN_ALIGN_THRESHOLD) {
          this.applyTurnToward(movement, yawDiff, dt);
          movement.velocity.x = 0;
          movement.velocity.z = 0;
        } else {
          const forward = forwardFromYaw(transform.yaw);
          applyAcceleration(
            movement,
            vec3Scale(forward, movement.maxAcceleration),
          );
        }
      }
    } else if (movement.faceTarget) {
      const dx = movement.faceTarget.x - transform.position.x;
      const dz = movement.faceTarget.z - transform.position.z;
      if (dx * dx + dz * dz > 1e-6) {
        const targetYaw = Math.atan2(dx, dz);
        const yawDiff = normalizeAngle(targetYaw - transform.yaw);
        if (Math.abs(yawDiff) > TURN_ALIGN_THRESHOLD) {
          this.applyTurnToward(movement, yawDiff, dt);
        }
      }
    }
  }

  /** RTS 原地转向：对准目标 yaw 后再允许线速度 */
  private applyTurnToward(
    movement: import('../components/Movement').Movement,
    yawDiff: number,
    dt: number,
  ): void {
    const desiredOmega = Math.sign(yawDiff) * movement.maxAngularSpeed;
    const alpha = (desiredOmega - movement.angularVelocity) / Math.max(dt, 0.001);
    applyAngularAcceleration(movement, alpha);
  }
}

function vec3DistanceFlat(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
): number {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dz * dz);
}
