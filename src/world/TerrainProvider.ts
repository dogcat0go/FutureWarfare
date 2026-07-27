import type { ChunkManager } from './ChunkManager';
import { sampleTerrainHeight } from './ChunkManager';
import { DEFAULT_WORLD_CONFIG } from './WorldConfig';

/**
 * 地形高度查询（逻辑层与渲染层共用同一高度函数）
 */
export class TerrainProvider {
  private terrainScale: number;

  constructor(
    private chunkManager: ChunkManager,
    terrainScale = DEFAULT_WORLD_CONFIG.terrainScale,
  ) {
    this.terrainScale = terrainScale;
  }

  /** 地表高度（世界 Y） */
  getSurfaceHeight(wx: number, wz: number): number {
    return sampleTerrainHeight(wx, wz, this.terrainScale);
  }

  /** 单位逻辑中心 Y：地表 + 胶囊半高（transform.position.y 贴地用） */
  getStandHeight(wx: number, wz: number, capsuleHalfHeight: number): number {
    return this.getSurfaceHeight(wx, wz) + capsuleHalfHeight;
  }

  /** 地表法线（用于后续斜坡移动 / 模型倾斜） */
  getSurfaceNormal(wx: number, wz: number, sampleDelta = 0.5): { x: number; y: number; z: number } {
    const hL = this.getSurfaceHeight(wx - sampleDelta, wz);
    const hR = this.getSurfaceHeight(wx + sampleDelta, wz);
    const hD = this.getSurfaceHeight(wx, wz - sampleDelta);
    const hU = this.getSurfaceHeight(wx, wz + sampleDelta);

    const nx = hL - hR;
    const nz = hD - hU;
    const ny = 2 * sampleDelta;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    return { x: nx / len, y: ny / len, z: nz / len };
  }

  getChunkManager(): ChunkManager {
    return this.chunkManager;
  }
}
