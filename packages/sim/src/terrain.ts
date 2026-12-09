import { TERRAIN_SCALE } from './constants';

/** 与客户端区块网格共用的高度函数。 */
export function sampleTerrainHeight(x: number, z: number, scale = TERRAIN_SCALE): number {
  const n1 = Math.sin(x * scale) * Math.cos(z * scale * 0.9) * 2;
  const n2 = Math.sin(x * scale * 2.3 + 1.5) * Math.sin(z * scale * 1.7) * 0.8;
  return n1 + n2;
}
