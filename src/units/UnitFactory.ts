import {
  MeshBuilder,
  StandardMaterial,
  Color3,
  type Scene,
  type AbstractMesh,
} from '@babylonjs/core';
import { ECSWorld } from '../ecs/ECSWorld';
import { createTransform } from '../components/Transform';
import {
  movementFromProfile,
  getUnitDefinition,
  unitCapsuleHalfHeight,
  explosionRadiusFromFootprint,
} from './UnitDefinition';
import { createHealth } from '../components/Health';
import { createCombat } from '../components/Combat';
import { createUnit } from '../components/Unit';
import { createControllable } from '../components/Controllable';
import { createRenderable } from '../components/Renderable';
import { createAI } from '../components/AI';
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

  async spawn(
    definitionId: string,
    faction: Faction,
    x: number,
    z: number,
    yaw = 0,
  ): Promise<EntityId> {
    const def = getUnitDefinition(definitionId);
    const id = this.world.createEntity();

    const capsuleHalfHeight = unitCapsuleHalfHeight(def.radius, def.visual.heightScale);
    const y = def.targetDomain === 'air'
      ? this.terrain.getSurfaceHeight(x, z) + def.flightAltitude
      : this.terrain.getStandHeight(x, z, capsuleHalfHeight);
    const placeholder = this.createPlaceholderMesh(def.id, def.visual, def.radius);
    placeholder.position.set(x, y, z);

    const renderable = createRenderable(placeholder);
    renderable.visualAltitudeOffset = def.visual.visualAltitudeOffset ?? 0;
    const hasModelPath = Boolean(def.visual.modelPath);

    this.world.addComponent(id, 'transform', createTransform(x, y, z, yaw));
    this.world.addComponent(id, 'movement', movementFromProfile(def.movement));
    this.world.addComponent(id, 'health', createHealth(def.health, def.armor));
    const weapon = { ...def.weapon };
    if (weapon.explosionRadius != null && weapon.explosionRadius > 0) {
      weapon.explosionRadius = explosionRadiusFromFootprint(def.radius);
    }
    this.world.addComponent(id, 'combat', createCombat(weapon));
    this.world.addComponent(
      id,
      'unit',
      createUnit(
        def.id,
        def.displayName,
        faction,
        def.radius,
        def.mass,
        capsuleHalfHeight,
        def.category,
        def.targetDomain,
        def.flightAltitude,
      ),
    );
    this.world.addComponent(id, 'controllable', createControllable());
    this.world.addComponent(id, 'renderable', renderable);
    this.world.addComponent(id, 'ai', createAI(def.aggroRange));

    if (hasModelPath) {
      const attached = await this.attachExternalModel(
        id,
        def.id,
        def.visual,
        def.radius,
        capsuleHalfHeight,
        placeholder,
      );
      if (!attached) {
        this.makePlaceholderVisible(placeholder);
      }
    }

    return id;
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
      renderable.fpsModelScale = visual.fpsModelScale ?? 0.55;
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
