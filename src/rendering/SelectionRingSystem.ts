import {
  StandardMaterial,
  Color3,
  Mesh,
  VertexData,
  Material,
  type Scene,
  type Mesh as MeshType,
} from '@babylonjs/core';
import type { ECSWorld } from '../ecs/ECSWorld';
import type { EntityId } from '../core/types';
import type { TerrainProvider } from '../world/TerrainProvider';
import {
  SELECTION_RING_OUTER_SCALE,
  SELECTION_RING_WIDTH,
  visualFootprintRadius,
} from './UnitVisualMetrics';
/** 贴地抬高，避免与地表 Z-fighting */
const GROUND_LIFT = 0.12;
const TESSELLATION = 64;

interface RingEntry {
  mesh: MeshType;
  innerR: number;
  outerR: number;
}

/** 贴地平面环带（XZ），俯视可见完整外扩环带 */
function buildAnnulusMesh(
  name: string,
  innerR: number,
  outerR: number,
  scene: Scene,
): MeshType {
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= TESSELLATION; i++) {
    const angle = (i / TESSELLATION) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    positions.push(cos * outerR, 0, sin * outerR);
    positions.push(cos * innerR, 0, sin * innerR);
  }

  for (let i = 0; i < TESSELLATION; i++) {
    const o0 = i * 2;
    const i0 = i * 2 + 1;
    const o1 = (i + 1) * 2;
    const i1 = (i + 1) * 2 + 1;
    indices.push(o0, o1, i0);
    indices.push(i1, i0, o1);
  }

  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  vd.normals = normals;
  vd.applyToMesh(mesh, true);
  return mesh;
}

/**
 * 选中单位脚下的地面光圈（固定线宽环带，相对视觉 footprint 外扩）
 * - 外半径 = footprint × OUTER_SCALE；环带宽度恒定（米）
 * - 水平贴地 XZ；飞机用逻辑 x,z + 地表高度，不受 visualAltitudeOffset 影响
 */
export class SelectionRingSystem {
  private rings = new Map<EntityId, RingEntry>();

  constructor(
    private scene: Scene,
    private terrain: TerrainProvider,
  ) {}

  update(world: ECSWorld): void {
    const active = new Set<EntityId>();

    for (const id of world.query('transform', 'unit', 'health')) {
      const unit = world.getComponent(id, 'unit')!;
      const health = world.getComponent(id, 'health')!;
      if (!unit.selected || health.isDead) continue;

      active.add(id);
      const t = world.getComponent(id, 'transform')!;
      const renderable = world.getComponent(id, 'renderable');
      const footprintR = visualFootprintRadius(unit, renderable ?? undefined);
      const outerR = footprintR * SELECTION_RING_OUTER_SCALE;
      const innerR = Math.max(footprintR, outerR - SELECTION_RING_WIDTH);
      const groundY =
        this.terrain.getSurfaceHeight(t.position.x, t.position.z) + GROUND_LIFT;

      this.updateRing(id, t.position.x, groundY, t.position.z, innerR, outerR);
    }

    for (const [id, entry] of this.rings) {
      if (!active.has(id)) {
        entry.mesh.setEnabled(false);
      }
    }
  }

  private updateRing(
    id: EntityId,
    x: number,
    y: number,
    z: number,
    innerR: number,
    outerR: number,
  ): void {
    const entry = this.ensureRing(id, innerR, outerR);
    entry.mesh.setEnabled(true);
    entry.mesh.position.set(x, y, z);
    entry.mesh.rotationQuaternion = null;
    entry.mesh.rotation.set(0, 0, 0);
  }

  private ensureRing(id: EntityId, innerR: number, outerR: number): RingEntry {
    const existing = this.rings.get(id);
    if (existing && existing.innerR === innerR && existing.outerR === outerR) {
      return existing;
    }
    existing?.mesh.material?.dispose();
    existing?.mesh.dispose();

    const mesh = buildAnnulusMesh(`selection_ring_${id}`, innerR, outerR, this.scene);
    mesh.isPickable = false;
    mesh.renderingGroupId = 1;

    const mat = new StandardMaterial(`selection_ring_mat_${id}`, this.scene);
    mat.diffuseColor = new Color3(0.1, 0.98, 0.35);
    mat.emissiveColor = new Color3(0.12, 0.6, 0.22);
    mat.specularColor = Color3.Black();
    mat.alpha = 0.88;
    mat.disableLighting = true;
    mat.backFaceCulling = false;
    mat.transparencyMode = Material.MATERIAL_ALPHABLEND;
    mat.disableDepthWrite = true;
    mat.zOffset = -6;
    mesh.material = mat;

    const entry: RingEntry = { mesh, innerR, outerR };
    this.rings.set(id, entry);
    return entry;
  }

  dispose(): void {
    for (const entry of this.rings.values()) {
      entry.mesh.material?.dispose();
      entry.mesh.dispose();
    }
    this.rings.clear();
  }
}
