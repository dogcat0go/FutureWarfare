import type { ECSWorld } from '../ecs/ECSWorld';
import { GameModeType } from '../core/types';
import {
  fpsDisplayModelScale,
  fpsShouldShowBody,
} from '../core/FpsViewConfig';
import { enableUnitHierarchy } from '../units/UnitModelLoader';
import { AbstractMesh, type TransformNode } from '@babylonjs/core';

export interface RenderSyncContext {
  mode: GameModeType;
  possessedId: number | null;
}

/**
 * 将 ECS Transform 同步到 Babylon 网格
 * - 朝向：逻辑 yaw + modelYawOffset（不再强制面向相机）
 * - FPS 被操控单位：可选显示缩小模型
 */
export class RenderSyncSystem {
  update(world: ECSWorld, ctx: RenderSyncContext): void {
    const entities = world.query('transform', 'renderable', 'unit');

    for (const id of entities) {
      const transform = world.getComponent(id, 'transform')!;
      const renderable = world.getComponent(id, 'renderable')!;
      const unit = world.getComponent(id, 'unit')!;
      const health = world.getComponent(id, 'health');
      const alive = !health?.isDead;

      if (renderable.rtsBillboard) {
        renderable.rtsBillboard.setEnabled(false);
      }

      const root = renderable.root;
      if (!root) continue;

      if (renderable.usesExternalModel) {
        this.syncExternalModel(id, ctx, transform, renderable, alive);
      } else {
        this.syncPlaceholder(root, transform, renderable, alive);
      }
    }
  }

  /** 渲染根节点世界 Y = 逻辑中心 + 模型脚底偏移 + 视觉高度抬升 */
  private meshWorldY(
    transform: import('../components/Transform').Transform,
    renderable: import('../components/Renderable').Renderable,
  ): number {
    return transform.position.y + renderable.visualOffsetY + renderable.visualAltitudeOffset;
  }

  private syncExternalModel(
    entityId: number,
    ctx: RenderSyncContext,
    transform: import('../components/Transform').Transform,
    renderable: import('../components/Renderable').Renderable,
    alive: boolean,
  ): void {
    const root = renderable.root!;
    const isFpsPossessed =
      ctx.mode === GameModeType.FPS && entityId === ctx.possessedId && alive;

    root.rotationQuaternion = null;
    root.rotation.z = 0;

    if (isFpsPossessed) {
      this.applyFpsExternalModel(root, transform, renderable, alive);
      return;
    }

    if (!alive) {
      this.setHierarchyEnabled(root, false);
      return;
    }

    root.position.set(
      transform.position.x,
      this.meshWorldY(transform, renderable),
      transform.position.z,
    );
    this.setHierarchyEnabled(root, true);
    enableUnitHierarchy(root);
    root.rotation.y = this.computeModelYaw(transform, renderable);

    const s = renderable.rtsModelScale;
    root.scaling.set(
      renderable.baseModelScale.x * s,
      renderable.baseModelScale.y * s,
      renderable.baseModelScale.z * s,
    );

    this.setHierarchyAlpha(root, 1);
  }

  private applyFpsExternalModel(
    root: TransformNode,
    transform: import('../components/Transform').Transform,
    renderable: import('../components/Renderable').Renderable,
    alive: boolean,
  ): void {
    const showBody = fpsShouldShowBody();
    this.setHierarchyEnabled(root, showBody && alive);
    if (!showBody || !alive) return;

    root.position.set(
      transform.position.x,
      this.meshWorldY(transform, renderable),
      transform.position.z,
    );
    enableUnitHierarchy(root);
    root.rotation.y = this.computeModelYaw(transform, renderable);
    const s = fpsDisplayModelScale(renderable.rtsModelScale, renderable.fpsModelScale);
    root.scaling.set(
      renderable.baseModelScale.x * s,
      renderable.baseModelScale.y * s,
      renderable.baseModelScale.z * s,
    );
  }

  private syncPlaceholder(
    root: TransformNode,
    transform: import('../components/Transform').Transform,
    renderable: import('../components/Renderable').Renderable,
    alive: boolean,
  ): void {
    this.setHierarchyEnabled(root, alive);
    root.position.set(
      transform.position.x,
      this.meshWorldY(transform, renderable),
      transform.position.z,
    );
    root.rotationQuaternion = null;
    root.rotation.y = this.computeModelYaw(transform, renderable);
    if (!alive) {
      this.applyDeathState(root);
    }
  }

  /** 模型显示朝向 = 逻辑朝向 + 兵种配置的网格修正 */
  private computeModelYaw(
    transform: import('../components/Transform').Transform,
    renderable: import('../components/Renderable').Renderable,
  ): number {
    return transform.yaw + renderable.modelYawOffset;
  }

  private applyDeathState(root: TransformNode): void {
    root.rotation.z = Math.PI / 2;
    this.setHierarchyAlpha(root, 0.45);
  }

  private setHierarchyEnabled(root: TransformNode, enabled: boolean): void {
    root.setEnabled(enabled);
    for (const mesh of this.collectMeshes(root)) {
      mesh.setEnabled(enabled);
      mesh.isVisible = enabled;
    }
  }

  private setHierarchyAlpha(root: TransformNode, alpha: number): void {
    for (const mesh of this.collectMeshes(root)) {
      const mat = mesh.material;
      if (mat && 'alpha' in mat) {
        mat.alpha = alpha;
      }
    }
  }

  private collectMeshes(root: TransformNode): AbstractMesh[] {
    const meshes = root.getChildMeshes(true);
    if (root instanceof AbstractMesh) {
      return [root, ...meshes];
    }
    return meshes;
  }
}
