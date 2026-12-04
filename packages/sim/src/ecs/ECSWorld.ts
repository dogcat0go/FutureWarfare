import type { EntityId } from '../math';
import type { ComponentMap, ComponentName } from '../components';

/**
 * 实体只是递增 ID，销毁后不复用，保证快照和指令里的 ID 稳定。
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

  hasEntity(id: EntityId): boolean {
    return this.entities.has(id);
  }

  destroyEntity(id: EntityId): void {
    if (!this.entities.has(id)) return;
    this.entities.delete(id);
    for (const store of this.stores.values()) store.delete(id);
  }

  addComponent<K extends ComponentName>(id: EntityId, name: K, data: ComponentMap[K]): void {
    if (!this.entities.has(id)) throw new Error(`Entity ${id} does not exist`);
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

  query(...names: ComponentName[]): EntityId[] {
    if (names.length === 0) return [...this.entities];
    const [first, ...rest] = names;
    const firstStore = this.stores.get(first);
    if (!firstStore) return [];
    const result: EntityId[] = [];
    for (const id of firstStore.keys()) {
      if (!this.entities.has(id)) continue;
      if (rest.every((n) => this.stores.get(n)?.has(id))) result.push(id);
    }
    return result;
  }

  getAllEntities(): EntityId[] {
    return [...this.entities];
  }
}
