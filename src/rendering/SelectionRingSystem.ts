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
import type { TerrainProvider } from '../world/TerrainProvider';

/** 选中单位脚下的半透明绿色圆圈 */
export class SelectionRingSystem {
  private rings = new Map<EntityId, MeshType>();

  constructor(
    private scene: Scene,
    private terrain: TerrainProvider,
  ) {}

  update(world: ECSWorld): void {
    const activeSelected = new Set<EntityId>();

    const entities = world.query('transform', 'unit');
    for (const id of entities) {
      const unit = world.getComponent(id, 'unit')!;
      const health = world.getComponent(id, 'health');
      if (!unit.selected || health?.isDead) continue;

      activeSelected.add(id);
      const transform = world.getComponent(id, 'transform')!;
      const ring = this.ensureRing(id);
      const groundY = this.terrain.getSurfaceHeight(transform.position.x, transform.position.z);

      ring.setEnabled(true);
      ring.position.set(transform.position.x, groundY + 0.06, transform.position.z);
      const size = unit.radius * 2.6;
      ring.scaling.set(size, 1, size);
    }

    for (const [id, ring] of this.rings) {
      if (!activeSelected.has(id)) {
        ring.setEnabled(false);
      }
    }
  }

  private ensureRing(entityId: EntityId): MeshType {
    let ring = this.rings.get(entityId);
    if (ring) return ring;

    ring = MeshBuilder.CreateDisc(
      `selection_ring_${entityId}`,
      { radius: 1, tessellation: 48, sideOrientation: Mesh.DOUBLESIDE },
      this.scene,
    );

    const mat = new StandardMaterial(`selection_ring_mat_${entityId}`, this.scene);
    mat.diffuseColor = new Color3(0.15, 0.85, 0.35);
    mat.emissiveColor = new Color3(0.05, 0.25, 0.1);
    mat.alpha = 0.5;
    mat.specularColor = new Color3(0, 0, 0);
    mat.disableLighting = true;
    ring.material = mat;
    ring.isPickable = false;
    ring.renderingGroupId = 1;

    this.rings.set(entityId, ring);
    return ring;
  }

  dispose(): void {
    for (const ring of this.rings.values()) {
      ring.dispose();
    }
    this.rings.clear();
  }
}
