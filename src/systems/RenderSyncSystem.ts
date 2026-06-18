import type { ECSWorld } from '../ecs/ECSWorld';
import { GameModeType } from '../core/types';
import { FpsViewConfig } from '../core/FpsViewConfig';
import { enableUnitHierarchy } from '../units/UnitModelLoader';
import {
  AbstractMesh,
  Color3,
  PBRMaterial,
  StandardMaterial,
  type TransformNode,
} from '@babylonjs/core';

export interface RenderSyncContext {
  mode: GameModeType;
  possessedId: number | null;
  cameraPosition: { x: number; y: number; z: number };
}

/**
 * 将 ECS Transform 同步到 Babylon 网格
 * - RTS 外部模型：与胶囊占位相同位置 (transform.position) 与高度
 * - FPS：隐藏全身（默认）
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
        this.syncExternalModel(id, ctx, transform, renderable, unit.selected, alive);
      } else {
        this.syncPlaceholder(root, transform, renderable, unit.selected, alive);
      }
    }
  }

  private syncExternalModel(
    entityId: number,
    ctx: RenderSyncContext,
    transform: import('../components/Transform').Transform,
    renderable: import('../components/Renderable').Renderable,
    selected: boolean,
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

    // 与敌方胶囊占位完全一致：中心在 transform.position（站立高度）
    root.position.set(transform.position.x, transform.position.y, transform.position.z);
    this.setHierarchyEnabled(root, true);
    enableUnitHierarchy(root);

    root.rotation.y = this.computeFaceCameraYaw(
      transform.position.x,
      transform.position.z,
      ctx.cameraPosition.x,
      ctx.cameraPosition.z,
      renderable.modelYawOffset,
    );

    const s = renderable.rtsModelScale;
    root.scaling.set(
      renderable.baseModelScale.x * s,
      renderable.baseModelScale.y * s,
      renderable.baseModelScale.z * s,
    );

    this.applySelectionHighlight(root, selected);
    this.setHierarchyAlpha(root, 1);
  }

  private applyFpsExternalModel(
    root: TransformNode,
    transform: import('../components/Transform').Transform,
    renderable: import('../components/Renderable').Renderable,
    alive: boolean,
  ): void {
    const showBody = FpsViewConfig.showPossessedBody;
    this.setHierarchyEnabled(root, showBody && alive);
    if (!showBody || !alive) return;

    root.position.set(transform.position.x, transform.position.y, transform.position.z);
    root.rotation.y = transform.yaw + renderable.modelYawOffset;
    const s = renderable.fpsModelScale;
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
    selected: boolean,
    alive: boolean,
  ): void {
    this.setHierarchyEnabled(root, alive);
    root.position.set(transform.position.x, transform.position.y, transform.position.z);
    root.rotationQuaternion = null;
    root.rotation.y = transform.yaw;
    this.applySelectionHighlight(root, selected);
    if (!alive) {
      this.applyDeathState(root);
    }
  }

  private computeFaceCameraYaw(
    unitX: number,
    unitZ: number,
    camX: number,
    camZ: number,
    yawOffset: number,
  ): number {
    return Math.atan2(camX - unitX, camZ - unitZ) + yawOffset;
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

  private applySelectionHighlight(root: TransformNode, selected: boolean): void {
    for (const mesh of this.collectMeshes(root)) {
      if (mesh.material instanceof StandardMaterial) {
        mesh.material.emissiveColor = selected
          ? new Color3(0.15, 0.35, 0.55)
          : Color3.Black();
      } else if (mesh.material instanceof PBRMaterial && selected) {
        mesh.material.emissiveColor = new Color3(0.08, 0.2, 0.35);
        mesh.material.emissiveIntensity = 0.4;
      } else if (mesh.material instanceof PBRMaterial) {
        mesh.material.emissiveColor = Color3.Black();
        mesh.material.emissiveIntensity = 0;
      }
    }
  }

  private setHierarchyAlpha(root: TransformNode, alpha: number): void {
    for (const mesh of this.collectMeshes(root)) {
      if (mesh.material instanceof StandardMaterial) {
        mesh.material.alpha = alpha;
      } else if (mesh.material instanceof PBRMaterial) {
        mesh.material.alpha = alpha;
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
