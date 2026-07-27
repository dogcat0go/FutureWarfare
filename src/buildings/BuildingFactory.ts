import {
  MeshBuilder,
  StandardMaterial,
  Color3,
  type Scene,
  type AbstractMesh,
} from '@babylonjs/core';
import { ECSWorld } from '../ecs/ECSWorld';
import { createTransform } from '../components/Transform';
import { createHealth } from '../components/Health';
import { createCombat } from '../components/Combat';
import { createBuilding, type BuildingType } from '../components/Building';
import { createRenderable } from '../components/Renderable';
import type { EntityId } from '../core/types';
import { Faction } from '../core/types';
import type { TerrainProvider } from '../world/TerrainProvider';
import type { WeaponSpec } from '../components/Combat';
import { BUILDING_DEFINITIONS } from './BuildingDefinition';

export class BuildingFactory {
  constructor(
    private world: ECSWorld,
    private scene: Scene,
    private terrain: TerrainProvider,
  ) {}

  spawn(type: BuildingType, faction: Faction, x: number, z: number): EntityId {
    const def = BUILDING_DEFINITIONS[type];
    const id = this.world.createEntity();
    const y = this.terrain.getSurfaceHeight(x, z) + def.height * 0.5;
    const mesh = this.createMesh(`${type}_${id}`, def.width, def.height, def.depth, faction, def.color);
    mesh.position.set(x, y, z);

    const renderable = createRenderable(mesh);
    this.world.addComponent(id, 'transform', createTransform(x, y, z, 0));
    this.world.addComponent(id, 'health', createHealth(def.health, def.armor));
    this.world.addComponent(
      id,
      'building',
      createBuilding(type, faction, def.displayName, def.radius),
    );
    this.world.addComponent(id, 'renderable', renderable);

    if (def.weapon) {
      this.world.addComponent(id, 'combat', createCombat({ ...def.weapon }));
    }

    mesh.metadata = { entityId: id };
    return id;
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
