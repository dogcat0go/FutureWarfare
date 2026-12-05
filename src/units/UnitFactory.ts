import {
  MeshBuilder,
  StandardMaterial,
  Color3,
  type Scene,
  type AbstractMesh,
} from '@babylonjs/core';
import { ECSWorld } from '../ecs/ECSWorld';
import { getUnitDefinition } from './UnitDefinition';
import { createRenderable } from '../components/Renderable';
import type { UnitVisualProfile } from './UnitVisualProfile';
import {
  instantiateUnitModel,
  isModelPreloaded,
  preloadUnitModels,
  prepareModelMaterials,
  enableUnitHierarchy,
  logModelVsCapsule,
} from './UnitModelLoader';
import type { EntityId } from '../core/types';
import { Faction } from '../core/types';
import type { TerrainProvider } from '../world/TerrainProvider';

export class UnitFactory {
  constructor(
    private world: ECSWorld,
    private scene: Scene,
    private terrain: TerrainProvider,
  ) {}

  async preloadModels(paths: string[]): Promise<{ loaded: string[]; failed: string[] }> {
    return preloadUnitModels(this.scene, paths);
  }

  private pending = new Set<EntityId>();

  /** 为服务器实体挂上网格。逻辑组件由视图层写入。 */
  async ensureVisual(id: EntityId, definitionId: string): Promise<void> {
    if (this.pending.has(id) || this.world.hasComponent(id, 'renderable')) return;
    const transform = this.world.getComponent(id, 'transform');
    const unit = this.world.getComponent(id, 'unit');
    if (!transform || !unit) return;

    this.pending.add(id);
    const def = getUnitDefinition(definitionId);
    const placeholder = this.createPlaceholderMesh(def.id, def.visual, def.radius);
    placeholder.position.set(transform.position.x, transform.position.y, transform.position.z);
    placeholder.metadata = { entityId: id };

    const renderable = createRenderable(placeholder);
    renderable.visualAltitudeOffset = def.visual.visualAltitudeOffset ?? 0;
    if (!this.world.hasEntity(id)) {
      placeholder.dispose(false, true);
      this.pending.delete(id);
      return;
    }
    this.world.addComponent(id, 'renderable', renderable);

    if (def.visual.modelPath) {
      const attached = await this.attachExternalModel(
        id,
        def.id,
        def.visual,
        def.radius,
        unit.capsuleHalfHeight,
        placeholder,
      );
      if (!attached && this.world.hasEntity(id)) this.makePlaceholderVisible(placeholder);
    }
    this.pending.delete(id);
  }

  private async attachExternalModel(
    entityId: EntityId,
    name: string,
    visual: UnitVisualProfile,
    radius: number,
    capsuleHalfHeight: number,
    placeholder: AbstractMesh,
  ): Promise<boolean> {
    if (!visual.modelPath) return false;

    if (!isModelPreloaded(visual.modelPath)) {
      console.error(`[UnitFactory] 模型未预加载: ${visual.modelPath}`);
      return false;
    }

    try {
      const targetHeight = radius * visual.heightScale;
      const { root, meshCount, rawMaxAxis, appliedScale } = instantiateUnitModel(
        this.scene,
        visual.modelPath,
        `${name}_${entityId}`,
        targetHeight,
        visual.modelScale ?? 1,
      );

      const transform = this.world.getComponent(entityId, 'transform');
      const renderable = this.world.getComponent(entityId, 'renderable');
      if (!transform || !renderable) {
        root.dispose();
        return false;
      }

      if (meshCount === 0) {
        root.dispose();
        console.error(`[UnitFactory] 模型无 mesh: ${visual.modelPath}`);
        return false;
      }

      renderable.baseModelScale = {
        x: root.scaling.x,
        y: root.scaling.y,
        z: root.scaling.z,
      };
      renderable.rtsModelScale = visual.rtsModelScale ?? 1;
      renderable.modelYawOffset = visual.modelYawOffset ?? 0;
      renderable.modelFootOffsetY = 0;
      renderable.usesExternalModel = true;
      // 逻辑中心在胶囊中点；glTF 脚底在 wrapper 原点 → 根节点 Y 偏移
      renderable.visualOffsetY =
        -capsuleHalfHeight + (visual.groundOffsetY ?? 0);

      this.tagEntityMeshes(root, entityId);
      root.position.set(
        transform.position.x,
        transform.position.y + renderable.visualOffsetY + renderable.visualAltitudeOffset,
        transform.position.z,
      );
      root.rotationQuaternion = null;
      root.rotation.set(0, transform.yaw, 0);
      enableUnitHierarchy(root);

      const unit = this.world.getComponent(entityId, 'unit');
      prepareModelMaterials(
        root,
        `${name}_${entityId}`,
        unit ? this.factionTint(unit.faction) : undefined,
      );

      logModelVsCapsule(visual.modelPath, rawMaxAxis, appliedScale, targetHeight, targetHeight);

      placeholder.dispose(false, true);
      renderable.root = root;
      renderable.mesh = root;
      return true;
    } catch (err) {
      console.error(`[UnitFactory] 挂载模型失败 ${visual.modelPath}:`, err);
      return false;
    }
  }

  /** @deprecated 由 RenderSyncSystem 每帧同步 */
  syncRootToTransform(
    root: import('@babylonjs/core').TransformNode,
    position: { x: number; y: number; z: number },
    yaw: number,
  ): void {
    root.setEnabled(true);
    root.position.set(position.x, position.y, position.z);
    root.rotationQuaternion = null;
    root.rotation.set(0, yaw, 0);
  }

  private tagEntityMeshes(root: import('@babylonjs/core').TransformNode, entityId: EntityId): void {
    root.metadata = { entityId };
    for (const mesh of root.getChildMeshes(true)) {
      mesh.metadata = { entityId };
      mesh.isPickable = true;
      mesh.isVisible = true;
    }
  }

  private setHierarchyVisible(root: import('@babylonjs/core').TransformNode, visible: boolean): void {
    for (const mesh of root.getChildMeshes(true)) {
      mesh.isVisible = visible;
    }
  }

  private factionTint(faction: Faction): [number, number, number] | undefined {
    switch (faction) {
      case Faction.Player:
        return [0.2, 0.55, 0.85];
      case Faction.Enemy:
        return [0.85, 0.25, 0.2];
      default:
        return undefined;
    }
  }

  private makePlaceholderVisible(placeholder: AbstractMesh): void {
    placeholder.setEnabled(true);
    if (placeholder.material instanceof StandardMaterial) {
      placeholder.material.alpha = 1;
    }
  }

  private createPlaceholderMesh(
    name: string,
    visual: UnitVisualProfile,
    radius: number,
  ): AbstractMesh {
    const color = visual.color;
    const height = radius * visual.heightScale;
    const width = radius * visual.widthScale;

    let body: AbstractMesh;
    switch (visual.meshKind) {
      case 'box':
        body = MeshBuilder.CreateBox(
          `${name}_placeholder`,
          { width: width * 2, height, depth: width * 2 },
          this.scene,
        );
        break;
      case 'cylinder':
        body = MeshBuilder.CreateCylinder(
          `${name}_placeholder`,
          { height, diameter: width * 2, tessellation: 16 },
          this.scene,
        );
        break;
      case 'triangle':
        body = MeshBuilder.CreateCylinder(
          `${name}_placeholder`,
          { height, diameterTop: 0, diameterBottom: width * 2, tessellation: 3 },
          this.scene,
        );
        break;
      default:
        body = MeshBuilder.CreateCapsule(
          `${name}_placeholder`,
          { height, radius: width, tessellation: 8 },
          this.scene,
        );
        break;
    }

    const mat = new StandardMaterial(`${name}_ph_mat`, this.scene);
    mat.diffuseColor = new Color3(color[0], color[1], color[2]);
    mat.alpha = visual.modelPath ? 0.5 : 1;
    mat.specularColor = new Color3(0.1, 0.1, 0.1);
    body.material = mat;
    body.isPickable = true;

    return body;
  }
}
