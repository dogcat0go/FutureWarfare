import type { EntityId } from './math';

/** 均匀网格，把寻敌和溅射从全表扫描收成邻格查询。 */
export class SpatialGrid {
  private cells = new Map<string, EntityId[]>();

  constructor(private cellSize = 8) {}

  clear(): void {
    this.cells.clear();
  }

  insert(id: EntityId, x: number, z: number): void {
    const key = this.key(x, z);
    let bucket = this.cells.get(key);
    if (!bucket) {
      bucket = [];
      this.cells.set(key, bucket);
    }
    bucket.push(id);
  }

  query(x: number, z: number, radius: number): EntityId[] {
    const minX = Math.floor((x - radius) / this.cellSize);
    const maxX = Math.floor((x + radius) / this.cellSize);
    const minZ = Math.floor((z - radius) / this.cellSize);
    const maxZ = Math.floor((z + radius) / this.cellSize);
    const out: EntityId[] = [];
    for (let cx = minX; cx <= maxX; cx++) {
      for (let cz = minZ; cz <= maxZ; cz++) {
        const bucket = this.cells.get(`${cx},${cz}`);
        if (bucket) out.push(...bucket);
      }
    }
    return out;
  }

  private key(x: number, z: number): string {
    return `${Math.floor(x / this.cellSize)},${Math.floor(z / this.cellSize)}`;
  }
}
