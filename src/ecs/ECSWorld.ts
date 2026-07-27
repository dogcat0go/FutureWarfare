import type { EntityId } from '../core/types';

/** 组件类型标记 */
export type ComponentType = string;

/** 所有组件的联合类型在 components/index 中扩展 */
export interface ComponentMap {
  transform: import('../components/Transform').Transform;
  movement: import('../components/Movement').Movement;
  health: import('../components/Health').Health;
  combat: import('../components/Combat').Combat;
  unit: import('../components/Unit').Unit;
  building: import('../components/Building').Building;
  controllable: import('../components/Controllable').Controllable;
  renderable: import('../components/Renderable').Renderable;
  ai: import('../components/AI').AI;
}

export type ComponentName = keyof ComponentMap;

/**
 * 轻量 ECS 世界
 * - 实体仅是一个递增 ID
 * - 组件存于 Map，按类型分桶
 */
export class ECSWorld {
  private nextId = 1;
  private entities = new Set<EntityId>();
  private stores = new Map<ComponentName, Map<EntityId, ComponentMap[ComponentName]>>();

  createEntity(): EntityId {
    const id = this.nextId++;
    this.entities.add(id);
    return id;
  }

  destroyEntity(id: EntityId): void {
    if (!this.entities.has(id)) return;
    this.entities.delete(id);
    for (const store of this.stores.values()) {
      store.delete(id);
    }
  }

  addComponent<K extends ComponentName>(id: EntityId, name: K, data: ComponentMap[K]): void {
    if (!this.entities.has(id)) {
      throw new Error(`Entity ${id} does not exist`);
    }
    let store = this.stores.get(name);
    if (!store) {
      store = new Map();
      this.stores.set(name, store);
    }
    store.set(id, data);
  }

  getComponent<K extends ComponentName>(id: EntityId, name: K): ComponentMap[K] | undefined {
    return this.stores.get(name)?.get(id) as ComponentMap[K] | undefined;
  }

  hasComponent(id: EntityId, name: ComponentName): boolean {
    return this.stores.get(name)?.has(id) ?? false;
  }

  removeComponent(id: EntityId, name: ComponentName): void {
    this.stores.get(name)?.delete(id);
  }

  /** 查询拥有全部指定组件的实体 */
  query(...names: ComponentName[]): EntityId[] {
    if (names.length === 0) return [...this.entities];

    const [first, ...rest] = names;
    const firstStore = this.stores.get(first);
    if (!firstStore) return [];

    const result: EntityId[] = [];
    for (const id of firstStore.keys()) {
      if (!this.entities.has(id)) continue;
      if (rest.every((n) => this.stores.get(n)?.has(id))) {
        result.push(id);
      }
    }
    return result;
  }

  getAllEntities(): EntityId[] {
    return [...this.entities];
  }
}
