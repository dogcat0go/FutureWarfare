import type { EntityId } from '@fw/sim';
import type { Building, Combat, Health, Transform, Unit } from '@fw/sim';
import type { Renderable } from '../components/Renderable';

export interface ComponentMap {
  transform: Transform;
  health: Health;
  combat: Combat;
  unit: Unit;
  building: Building;
  renderable: Renderable;
}

export type ComponentName = keyof ComponentMap;

/** 客户端视图世界。实体 ID 与服务器一致，不在本地推进模拟。 */
export class ECSWorld {
  private nextId = 1;
  private entities = new Set<EntityId>();
  private stores = new Map<ComponentName, Map<EntityId, ComponentMap[ComponentName]>>();

  adoptEntity(id: EntityId): void {
    if (this.entities.has(id)) return;
    this.entities.add(id);
    if (id >= this.nextId) this.nextId = id + 1;
  }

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

  removeComponent(id: EntityId, name: ComponentName): void {
    this.stores.get(name)?.delete(id);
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
