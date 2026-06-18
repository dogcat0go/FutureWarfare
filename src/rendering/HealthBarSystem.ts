import {
  MeshBuilder,
  StandardMaterial,
  Color3,
  Mesh,
  type Scene,
  type Mesh as MeshType,
} from '@babylonjs/core';
import type { ECSWorld } from '../ecs/ECSWorld';
import type { EntityId } from '../core/types';
import { Faction } from '../core/types';
import { healthRatio } from '../components/Health';

const BAR_WIDTH = 1.2;
const BAR_HEIGHT = 0.12;
const BAR_OFFSET_Y = 2.4;

interface HealthBarMeshes {
  root: MeshType;
  fill: MeshType;
}

/** 敌方单位头顶血量条 */
export class HealthBarSystem {
  private bars = new Map<EntityId, HealthBarMeshes>();

  constructor(private scene: Scene) {}

  update(world: ECSWorld): void {
    const active = new Set<EntityId>();

    const entities = world.query('transform', 'unit', 'health');
    for (const id of entities) {
      const unit = world.getComponent(id, 'unit')!;
      const health = world.getComponent(id, 'health')!;
      if (unit.faction !== Faction.Enemy || health.isDead) continue;

      active.add(id);
      const transform = world.getComponent(id, 'transform')!;
      const bar = this.ensureBar(id);
      const ratio = healthRatio(health);

      bar.root.setEnabled(true);
      bar.root.position.set(
        transform.position.x,
        transform.position.y + BAR_OFFSET_Y,
        transform.position.z,
      );

      bar.fill.scaling.x = Math.max(0.02, ratio);
      bar.fill.position.x = -(BAR_WIDTH * (1 - ratio)) / 2;

      const mat = bar.fill.material as StandardMaterial;
      if (ratio > 0.5) {
        mat.diffuseColor = new Color3(0.2, 0.85, 0.35);
        mat.emissiveColor = new Color3(0.05, 0.2, 0.08);
      } else if (ratio > 0.25) {
        mat.diffuseColor = new Color3(0.9, 0.75, 0.15);
        mat.emissiveColor = new Color3(0.2, 0.15, 0.02);
      } else {
        mat.diffuseColor = new Color3(0.9, 0.25, 0.2);
        mat.emissiveColor = new Color3(0.2, 0.05, 0.05);
      }
    }

    for (const [id, bar] of this.bars) {
      if (!active.has(id)) {
        bar.root.setEnabled(false);
      }
    }
  }

  private ensureBar(entityId: EntityId): HealthBarMeshes {
    let bar = this.bars.get(entityId);
    if (bar) return bar;

    const root = MeshBuilder.CreatePlane(
      `healthbar_root_${entityId}`,
      { width: BAR_WIDTH, height: BAR_HEIGHT },
      this.scene,
    );
    root.billboardMode = Mesh.BILLBOARDMODE_ALL;
    root.isPickable = false;
    root.renderingGroupId = 2;

    const bg = MeshBuilder.CreatePlane(
      `healthbar_bg_${entityId}`,
      { width: BAR_WIDTH, height: BAR_HEIGHT },
      this.scene,
    );
    bg.parent = root;
    bg.position.z = -0.001;
    bg.isPickable = false;

    const bgMat = new StandardMaterial(`healthbar_bg_mat_${entityId}`, this.scene);
    bgMat.diffuseColor = new Color3(0.15, 0.15, 0.18);
    bgMat.emissiveColor = new Color3(0.05, 0.05, 0.06);
    bgMat.alpha = 0.85;
    bgMat.disableLighting = true;
    bgMat.backFaceCulling = false;
    bg.material = bgMat;

    const fill = MeshBuilder.CreatePlane(
      `healthbar_fill_${entityId}`,
      { width: BAR_WIDTH, height: BAR_HEIGHT * 0.75 },
      this.scene,
    );
    fill.parent = root;
    fill.position.z = 0.001;
    fill.isPickable = false;

    const fillMat = new StandardMaterial(`healthbar_fill_mat_${entityId}`, this.scene);
    fillMat.diffuseColor = new Color3(0.2, 0.85, 0.35);
    fillMat.emissiveColor = new Color3(0.05, 0.2, 0.08);
    fillMat.disableLighting = true;
    fillMat.backFaceCulling = false;
    fill.material = fillMat;

    bar = { root, fill };
    this.bars.set(entityId, bar);
    return bar;
  }

  dispose(): void {
    for (const bar of this.bars.values()) {
      bar.root.dispose();
    }
    this.bars.clear();
  }
}
