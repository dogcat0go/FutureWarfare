import { Color3, MeshBuilder, StandardMaterial, type Mesh, type Scene } from '@babylonjs/core';
import { CAPTURE_POINTS, CAPTURE_RADIUS, Faction, type CapturePointSnap } from '@fw/sim';
import type { TerrainProvider } from '../world/TerrainProvider';

/** 地面矿点：外圈是占领范围，内圈按进度涨，颜色跟归属走。 */
export class CapturePointView {
  private readonly meshes: { ring: Mesh; fill: Mesh; mark: Mesh }[] = [];

  constructor(scene: Scene, private terrain: TerrainProvider) {
    for (const def of CAPTURE_POINTS) {
      const y = terrain.getSurfaceHeight(def.x, def.z);
      const ring = MeshBuilder.CreateTorus(`cap_ring_${def.id}`, {
        diameter: CAPTURE_RADIUS * 2,
        thickness: 0.12,
        tessellation: 40,
      }, scene);
      ring.position.set(def.x, y + 0.2, def.z);
      ring.rotation.x = Math.PI / 2;
      ring.isPickable = false;

      const fill = MeshBuilder.CreateDisc(`cap_fill_${def.id}`, { radius: CAPTURE_RADIUS * 0.35, tessellation: 32 }, scene);
      fill.position.set(def.x, y + 0.12, def.z);
      fill.rotation.x = Math.PI / 2;
      fill.isPickable = false;

      const mark = MeshBuilder.CreateCylinder(`cap_mark_${def.id}`, {
        height: 1.6,
        diameterTop: 0.15,
        diameterBottom: 0.7,
        tessellation: 8,
      }, scene);
      mark.position.set(def.x, y + 0.9, def.z);
      mark.isPickable = false;

      this.paint(ring, new Color3(0.75, 0.75, 0.78));
      this.paint(fill, new Color3(0.6, 0.62, 0.66));
      this.paint(mark, new Color3(0.7, 0.72, 0.76));
      this.meshes.push({ ring, fill, mark });
    }
  }

  sync(points: CapturePointSnap[] | undefined): void {
    if (!points) return;
    for (const point of points) {
      const mesh = this.meshes[point.id];
      const def = CAPTURE_POINTS[point.id];
      if (!mesh || !def) continue;
      const color = point.presence === 'both'
        ? new Color3(0.95, 0.78, 0.25)
        : colorFor(point.owner);
      this.tint(mesh.ring, color);
      this.tint(mesh.mark, color);
      this.tint(mesh.fill, color);
      const scale = 0.22 + 0.78 * Math.max(0, Math.min(1, point.progress));
      mesh.fill.scaling.set(scale, scale, scale);
      const y = this.terrain.getSurfaceHeight(def.x, def.z);
      mesh.fill.position.y = y + 0.12;
    }
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      mesh.ring.dispose(false, true);
      mesh.fill.dispose(false, true);
      mesh.mark.dispose(false, true);
    }
    this.meshes.length = 0;
  }

  private paint(mesh: Mesh, color: Color3): void {
    const mat = new StandardMaterial(`${mesh.name}_mat`, mesh.getScene());
    mat.diffuseColor = color;
    mat.emissiveColor = color.scale(0.65);
    mat.alpha = mesh.name.includes('fill') ? 0.45 : 0.9;
    mat.specularColor = Color3.Black();
    mesh.material = mat;
  }

  private tint(mesh: Mesh, color: Color3): void {
    const mat = mesh.material as StandardMaterial;
    mat.diffuseColor = color;
    mat.emissiveColor = color.scale(0.65);
  }
}

function colorFor(owner: Faction): Color3 {
  if (owner === Faction.Player) return new Color3(0.25, 0.55, 0.95);
  if (owner === Faction.Enemy) return new Color3(0.9, 0.28, 0.22);
  return new Color3(0.72, 0.74, 0.78);
}
