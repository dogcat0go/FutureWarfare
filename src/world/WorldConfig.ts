/** 区块坐标（整数网格） */
export interface ChunkCoord {
  cx: number;
  cz: number;
}

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function worldToChunk(wx: number, wz: number, chunkSize: number): ChunkCoord {
  return {
    cx: Math.floor(wx / chunkSize),
    cz: Math.floor(wz / chunkSize),
  };
}

export function chunkToWorldOrigin(cx: number, cz: number, chunkSize: number): { x: number; z: number } {
  return {
    x: cx * chunkSize,
    z: cz * chunkSize,
  };
}

/** 世界地图配置 */
export interface WorldConfig {
  /** 单块边长 (m) */
  chunkSize: number;
  /** 视距：相机周围加载的区块半径（块数） */
  viewDistance: number;
  /** 世界总半径（块数），超出视为边界 */
  worldRadiusInChunks: number;
  /** 地块高度噪声缩放 */
  terrainScale: number;
}

export const DEFAULT_WORLD_CONFIG: WorldConfig = {
  chunkSize: 64,
  viewDistance: 3,
  worldRadiusInChunks: 32,
  terrainScale: 0.04,
};
