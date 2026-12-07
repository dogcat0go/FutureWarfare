import { Color3, MeshBuilder, StandardMaterial, type Mesh, type Scene } from '@babylonjs/core';
import type { ECSWorld } from '../ecs/ECSWorld';
import type { TerrainProvider } from '../world/TerrainProvider';

/** 指令的本地反馈：不等服务器确认就标出目的地和攻击目标。 */
export class OrderMarkers {
  private move: Mesh;
  private attack: Mesh;
  private attackId: number | null = null;

  constructor(
    scene: Scene,
    private terrain: TerrainProvider,
  ) {
    this.move = MeshBuilder.CreateDisc('move_marker', { radius: 0.9, tessellation: 24 }, scene);
    this.attack = MeshBuilder.CreateTorus('attack_marker', { diameter: 2.2, thickness: 0.08, tessellation: 28 }, scene);
    this.move.rotation.x = Math.PI / 2;
    this.attack.rotation.x = Math.PI / 2;
    this.paint(this.move, new Color3(0.2, 0.85, 0.45));
    this.paint(this.attack, new Color3(1, 0.35, 0.25));
    this.move.setEnabled(false);
    this.attack.setEnabled(false);
  }

  showMove(x: number, z: number): void {
    this.placeMove(x, z, new Color3(0.2, 0.85, 0.45));
  }

  showAttackMove(x: number, z: number): void {
    this.placeMove(x, z, new Color3(0.95, 0.75, 0.2));
  }

  hideMove(): void {
    this.move.setEnabled(false);
  }

  private placeMove(x: number, z: number, color: Color3): void {
    const y = this.terrain.getSurfaceHeight(x, z) + 0.15;
    this.move.position.set(x, y, z);
    const mat = this.move.material as StandardMaterial;
    mat.diffuseColor = color;
    mat.emissiveColor = color;
    this.move.setEnabled(true);
    this.attack.setEnabled(false);
    this.attackId = null;
  }

  showAttack(id: number): void {
    this.attackId = id;
    this.move.setEnabled(false);
    this.attack.setEnabled(true);
  }

  update(world: ECSWorld): void {
    if (this.attackId == null) return;
    const transform = world.getComponent(this.attackId, 'transform');
    const health = world.getComponent(this.attackId, 'health');
    if (!transform || !health || health.isDead) {
      this.attack.setEnabled(false);
      this.attackId = null;
      return;
    }
    const y = this.terrain.getSurfaceHeight(transform.position.x, transform.position.z) + 0.2;
    this.attack.position.set(transform.position.x, y, transform.position.z);
  }

  private paint(mesh: Mesh, color: Color3): void {
    const mat = new StandardMaterial(`${mesh.name}_mat`, mesh.getScene());
    mat.diffuseColor = color;
    mat.emissiveColor = color;
    mat.alpha = 0.8;
    mat.disableLighting = true;
    mesh.material = mat;
    mesh.isPickable = false;
  }
}
