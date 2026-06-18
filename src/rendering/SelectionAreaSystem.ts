import {
  MeshBuilder,
  StandardMaterial,
  Color3,
  Mesh,
  type Scene,
  type Mesh as MeshType,
} from '@babylonjs/core';
import type { ECSWorld } from '../ecs/ECSWorld';
import type { TerrainProvider } from '../world/TerrainProvider';

/**
 * 选中编队 / 框选拖拽时的地面区域可视化
 * - 多选：编队包围盒（半透明绿）
 * - 框选拖拽：实时地面选框
 */
export class SelectionAreaSystem {
  private formationMesh: MeshType | null = null;
  private dragMesh: MeshType | null = null;

  constructor(
    private scene: Scene,
    private terrain: TerrainProvider,
  ) {
    this.formationMesh = this.createAreaMesh('selection_formation_area', 0.22, 0.75);
    this.dragMesh = this.createAreaMesh('selection_drag_area', 0.35, 0.55);
    this.formationMesh.setEnabled(false);
    this.dragMesh.setEnabled(false);
  }

  /** 根据当前选中单位更新编队范围 */
  updateFormationBounds(world: ECSWorld): void {
    if (!this.formationMesh) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let count = 0;

    const entities = world.query('transform', 'unit', 'health');
    for (const id of entities) {
      const unit = world.getComponent(id, 'unit')!;
      const health = world.getComponent(id, 'health')!;
      if (!unit.selected || health.isDead) continue;

      const t = world.getComponent(id, 'transform')!;
      const pad = unit.radius * 2.2;
      minX = Math.min(minX, t.position.x - pad);
      maxX = Math.max(maxX, t.position.x + pad);
      minZ = Math.min(minZ, t.position.z - pad);
      maxZ = Math.max(maxZ, t.position.z + pad);
      count++;
    }

    if (count < 2) {
      this.formationMesh.setEnabled(false);
      return;
    }

    this.placeGroundQuad(this.formationMesh, minX, maxX, minZ, maxZ);
    this.formationMesh.setEnabled(true);
  }

  /** 框选拖拽中的地面选框（世界坐标 xz 矩形） */
  showDragArea(minX: number, maxX: number, minZ: number, maxZ: number): void {
    if (!this.dragMesh) return;
    if (Math.abs(maxX - minX) < 0.5 && Math.abs(maxZ - minZ) < 0.5) {
      this.dragMesh.setEnabled(false);
      return;
    }
    this.placeGroundQuad(this.dragMesh, minX, maxX, minZ, maxZ);
    this.dragMesh.setEnabled(true);
  }

  hideDragArea(): void {
    this.dragMesh?.setEnabled(false);
  }

  private placeGroundQuad(
    mesh: MeshType,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
  ): void {
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const w = Math.max(0.5, maxX - minX);
    const d = Math.max(0.5, maxZ - minZ);
    const groundY = this.terrain.getSurfaceHeight(cx, cz) + 0.04;

    mesh.position.set(cx, groundY, cz);
    mesh.scaling.set(w, 1, d);
  }

  private createAreaMesh(
    name: string,
    alpha: number,
    green: number,
  ): MeshType {
    const mesh = MeshBuilder.CreateGround(
      name,
      { width: 1, height: 1, updatable: false },
      this.scene,
    );
    const mat = new StandardMaterial(`${name}_mat`, this.scene);
    mat.diffuseColor = new Color3(0.1, green, 0.25);
    mat.emissiveColor = new Color3(0.02, green * 0.3, 0.08);
    mat.alpha = alpha;
    mat.specularColor = new Color3(0, 0, 0);
    mat.disableLighting = true;
    mat.backFaceCulling = false;
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.renderingGroupId = 1;

    const border = MeshBuilder.CreateGround(
      `${name}_border`,
      { width: 1.04, height: 1.04 },
      this.scene,
    );
    const borderMat = new StandardMaterial(`${name}_border_mat`, this.scene);
    borderMat.diffuseColor = new Color3(0.15, 0.95, 0.4);
    borderMat.emissiveColor = new Color3(0.05, 0.35, 0.12);
    borderMat.alpha = alpha * 0.85;
    borderMat.disableLighting = true;
    borderMat.wireframe = true;
    border.parent = mesh;
    border.material = borderMat;
    border.isPickable = false;

    return mesh;
  }

  dispose(): void {
    this.formationMesh?.dispose();
    this.dragMesh?.dispose();
    this.formationMesh = null;
    this.dragMesh = null;
  }
}
