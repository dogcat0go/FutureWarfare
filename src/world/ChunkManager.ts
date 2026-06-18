import {
  Mesh,
  MeshBuilder,
  StandardMaterial,
  Color3,
  VertexData,
  type Scene,
} from '@babylonjs/core';
import type { ChunkCoord } from './WorldConfig';
import {
  chunkKey,
  chunkToWorldOrigin,
  DEFAULT_WORLD_CONFIG,
  worldToChunk,
  type WorldConfig,
} from './WorldConfig';

/** 单个地图区块 */
export class Chunk {
  readonly coord: ChunkCoord;
  readonly key: string;
  groundMesh: Mesh | null = null;
  loaded = false;

  constructor(cx: number, cz: number) {
    this.coord = { cx, cz };
    this.key = chunkKey(cx, cz);
  }
}

/**
 * 简易地形高度函数（可替换为噪声/高度图）
 * 返回地表 Y 高度
 */
export function sampleTerrainHeight(x: number, z: number, scale: number): number {
  const n1 = Math.sin(x * scale) * Math.cos(z * scale * 0.9) * 2;
  const n2 = Math.sin(x * scale * 2.3 + 1.5) * Math.sin(z * scale * 1.7) * 0.8;
  return n1 + n2;
}

export class ChunkManager {
  private chunks = new Map<string, Chunk>();
  private config: WorldConfig;

  constructor(
    private scene: Scene,
    config: Partial<WorldConfig> = {},
  ) {
    this.config = { ...DEFAULT_WORLD_CONFIG, ...config };
  }

  getConfig(): WorldConfig {
    return this.config;
  }

  /** 根据相机/焦点位置更新加载的区块 */
  updateLoadedChunks(focusX: number, focusZ: number): void {
    const { cx, cz } = worldToChunk(focusX, focusZ, this.config.chunkSize);
    const r = this.config.viewDistance;
    const needed = new Set<string>();

    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        const ncx = cx + dx;
        const ncz = cz + dz;
        if (!this.isInWorldBounds(ncx, ncz)) continue;
        needed.add(chunkKey(ncx, ncz));
        this.ensureLoaded(ncx, ncz);
      }
    }

    for (const [key, chunk] of this.chunks) {
      if (!needed.has(key) && chunk.loaded) {
        this.unloadChunk(chunk);
      }
    }
  }

  private isInWorldBounds(cx: number, cz: number): boolean {
    const r = this.config.worldRadiusInChunks;
    return Math.abs(cx) <= r && Math.abs(cz) <= r;
  }

  private ensureLoaded(cx: number, cz: number): void {
    const key = chunkKey(cx, cz);
    let chunk = this.chunks.get(key);
    if (!chunk) {
      chunk = new Chunk(cx, cz);
      this.chunks.set(key, chunk);
    }
    if (!chunk.loaded) {
      this.buildChunkMesh(chunk);
      chunk.loaded = true;
    }
  }

  private buildChunkMesh(chunk: Chunk): void {
    const size = this.config.chunkSize;
    const subdivisions = 16;
    const origin = chunkToWorldOrigin(chunk.coord.cx, chunk.coord.cz, size);

    const positions: number[] = [];
    const indices: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];

    const vertsPerRow = subdivisions + 1;
    const scale = this.config.terrainScale;

    for (let iz = 0; iz <= subdivisions; iz++) {
      for (let ix = 0; ix <= subdivisions; ix++) {
        const lx = (ix / subdivisions) * size;
        const lz = (iz / subdivisions) * size;
        const wx = origin.x + lx;
        const wz = origin.z + lz;
        const wy = sampleTerrainHeight(wx, wz, scale);

        positions.push(wx, wy, wz);
        uvs.push(ix / subdivisions, iz / subdivisions);
      }
    }

    for (let iz = 0; iz < subdivisions; iz++) {
      for (let ix = 0; ix < subdivisions; ix++) {
        const a = iz * vertsPerRow + ix;
        const b = a + 1;
        const c = a + vertsPerRow;
        const d = c + 1;
        // 法线朝上，从上方可见
        indices.push(a, b, c, b, d, c);
      }
    }

    VertexData.ComputeNormals(positions, indices, normals);

    const mesh = new Mesh(`chunk_${chunk.key}`, this.scene);
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.normals = normals;
    data.uvs = uvs;
    data.applyToMesh(mesh);

    const mat = new StandardMaterial(`chunk_mat_${chunk.key}`, this.scene);
    const hash = (chunk.coord.cx * 73856093) ^ (chunk.coord.cz * 19349663);
    const g = 0.28 + ((hash & 0xff) / 255) * 0.08;
    mat.diffuseColor = new Color3(0.18, g, 0.14);
    mat.specularColor = new Color3(0.05, 0.05, 0.05);
    mat.backFaceCulling = false;
    mesh.material = mat;
    mesh.sideOrientation = Mesh.DOUBLESIDE;
    mesh.isPickable = true;
    mesh.receiveShadows = true;
    mesh.renderingGroupId = 0;

    chunk.groundMesh = mesh;
  }

  private unloadChunk(chunk: Chunk): void {
    chunk.groundMesh?.dispose();
    chunk.groundMesh = null;
    chunk.loaded = false;
  }

  getHeightAt(wx: number, wz: number): number {
    return sampleTerrainHeight(wx, wz, this.config.terrainScale);
  }

  getLoadedChunkCount(): number {
    let n = 0;
    for (const c of this.chunks.values()) {
      if (c.loaded) n++;
    }
    return n;
  }
}
