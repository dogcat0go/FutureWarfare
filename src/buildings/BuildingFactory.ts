import {
  MeshBuilder,
  StandardMaterial,
  Color3,
  type Scene,
  type AbstractMesh,
} from '@babylonjs/core';
import { ECSWorld } from '../ecs/ECSWorld';
import { createRenderable } from '../components/Renderable';
import type { EntityId } from '../core/types';
import { Faction } from '../core/types';
import type { BuildingType } from '../components/Building';
import { BUILDING_DEFINITIONS } from './BuildingDefinition';

export class BuildingFactory {
  constructor(
    private world: ECSWorld,
    private scene: Scene,
  ) {}

  ensureVisual(id: EntityId, type: BuildingType, faction: Faction): void {
    if (this.world.hasComponent(id, 'renderable')) return;
    const transform = this.world.getComponent(id, 'transform');
    if (!transform) return;
    const def = BUILDING_DEFINITIONS[type];
    const mesh = this.createMesh(`${type}_${id}`, def.width, def.height, def.depth, faction, def.color);
    mesh.position.set(transform.position.x, transform.position.y, transform.position.z);
    mesh.metadata = { entityId: id };
    this.world.addComponent(id, 'renderable', createRenderable(mesh));
  }

  private createMesh(
    name: string,
    width: number,
    height: number,
    depth: number,
    faction: Faction,
    color: [number, number, number],
  ): AbstractMesh {
    const mesh = MeshBuilder.CreateBox(
      name,
      { width, height, depth },
      this.scene,
    );
    const mat = new StandardMaterial(`${name}_mat`, this.scene);
    const tint = faction === Faction.Player
      ? [color[0] * 0.7 + 0.1, color[1] * 0.7 + 0.15, color[2] * 0.7 + 0.25]
      : [color[0] * 0.85 + 0.1, color[1] * 0.35, color[2] * 0.25];
    mat.diffuseColor = new Color3(tint[0], tint[1], tint[2]);
    mat.specularColor = new Color3(0.1, 0.1, 0.1);
    mesh.material = mat;
    mesh.isPickable = true;
    return mesh;
  }
}
