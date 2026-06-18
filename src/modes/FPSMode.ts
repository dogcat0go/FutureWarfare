import type { ECSWorld } from '../ecs/ECSWorld';
import type { EntityId } from '../core/types';
import { GameModeType, normalizeAngle } from '../core/types';
import { forwardFromYaw, rightFromYaw } from '../components/Transform';
import {
  resetFrameAcceleration,
  dampForDt,
} from '../components/Movement';
import type { InputManager } from '../input/InputManager';
import type { SceneManager } from '../rendering/SceneManager';
import type { CombatSystem } from '../systems/CombatSystem';
import type { TerrainProvider } from '../world/TerrainProvider';
import { FpsViewConfig } from '../core/FpsViewConfig';

const MOUSE_SENSITIVITY = FpsViewConfig.mouseSensitivity;
const PITCH_LIMIT = FpsViewConfig.pitchLimit;
const EYE_HEIGHT = FpsViewConfig.eyeHeight;

export class FPSMode {
  possessedId: EntityId | null = null;
  private pitch = 0;

  constructor(
    private world: ECSWorld,
    private sceneManager: SceneManager,
    private input: InputManager,
    private combatSystem: CombatSystem,
    private terrain: TerrainProvider,
  ) {}

  possess(entityId: EntityId, canvas: HTMLCanvasElement): boolean {
    const controllable = this.world.getComponent(entityId, 'controllable');
    const unit = this.world.getComponent(entityId, 'unit');
    const health = this.world.getComponent(entityId, 'health');
    if (!controllable || !unit || !health || health.isDead) return false;

    this.possessedId = entityId;
    controllable.possessed = true;
    this.pitch = 0;

    const movement = this.world.getComponent(entityId, 'movement')!;
    movement.moveTarget = null;
    movement.faceTarget = null;
    movement.velocity = { x: 0, y: 0, z: 0 };
    movement.angularVelocity = 0;

    this.sceneManager.setMode(GameModeType.FPS, canvas);
    this.input.requestPointerLock();
    return true;
  }

  release(canvas: HTMLCanvasElement, focusEntityId?: EntityId): void {
    if (this.possessedId == null) return;

    const releasedId = focusEntityId ?? this.possessedId;
    const controllable = this.world.getComponent(this.possessedId, 'controllable');
    if (controllable) controllable.possessed = false;

    this.possessedId = null;
    this.input.exitPointerLock();

    const transform = this.world.getComponent(releasedId, 'transform');
    if (transform) {
      const surfaceY = this.terrain.getSurfaceHeight(
        transform.position.x,
        transform.position.z,
      );
      this.sceneManager.resetRTSView(
        transform.position.x,
        transform.position.z,
        surfaceY,
      );
    }

    this.sceneManager.setMode(GameModeType.RTS, canvas);
  }

  update(dt: number, now: number): void {
    if (this.possessedId == null) return;

    const id = this.possessedId;
    const transform = this.world.getComponent(id, 'transform');
    const movement = this.world.getComponent(id, 'movement');
    const health = this.world.getComponent(id, 'health');
    if (!transform || !movement || !health || health.isDead) {
      return;
    }

    const fpsInput = this.input.getFPSInput();
    const mouse = this.input.consumeMouseDelta();

    transform.yaw = normalizeAngle(transform.yaw + mouse.x * MOUSE_SENSITIVITY);
    this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch - mouse.y * MOUSE_SENSITIVITY));

    resetFrameAcceleration(movement);

    const forward = forwardFromYaw(transform.yaw);
    const right = rightFromYaw(transform.yaw);
    const sprintMult = fpsInput.sprint ? FpsViewConfig.sprintMultiplier : 1;
    const targetSpeed = movement.maxSpeed * sprintMult;

    let dirX = 0;
    let dirZ = 0;
    if (fpsInput.forward) { dirX += forward.x; dirZ += forward.z; }
    if (fpsInput.backward) { dirX -= forward.x; dirZ -= forward.z; }
    if (fpsInput.right) { dirX += right.x; dirZ += right.z; }
    if (fpsInput.left) { dirX -= right.x; dirZ -= right.z; }

    const dirLen = Math.sqrt(dirX * dirX + dirZ * dirZ);
    if (dirLen > 0) {
      const wishVx = (dirX / dirLen) * targetSpeed;
      const wishVz = (dirZ / dirLen) * targetSpeed;
      const dvx = wishVx - movement.velocity.x;
      const dvz = wishVz - movement.velocity.z;
      const dvLen = Math.sqrt(dvx * dvx + dvz * dvz);
      const maxDelta = movement.maxAcceleration * dt;
      if (dvLen > maxDelta) {
        const scale = maxDelta / dvLen;
        movement.velocity.x += dvx * scale;
        movement.velocity.z += dvz * scale;
      } else {
        movement.velocity.x = wishVx;
        movement.velocity.z = wishVz;
      }
    } else {
      const coast = dampForDt(0.9, dt);
      movement.velocity.x *= coast;
      movement.velocity.z *= coast;
    }

    movement.angularVelocity = 0;
    movement.angularAcceleration = 0;

    if (fpsInput.fire && fpsInput.pointerLocked) {
      const cosP = Math.cos(this.pitch);
      const sinP = Math.sin(this.pitch);
      const dir = {
        x: Math.sin(transform.yaw) * cosP,
        y: sinP,
        z: Math.cos(transform.yaw) * cosP,
      };
      const muzzleOrigin = {
        x: transform.position.x,
        y: transform.position.y + EYE_HEIGHT - 0.1,
        z: transform.position.z,
      };
      this.combatSystem.instantHit(this.world, id, dir, now, muzzleOrigin);
    }

    this.sceneManager.syncFPSCamera(
      this.world,
      id,
      EYE_HEIGHT,
      transform.yaw,
      this.pitch,
    );
  }
}
