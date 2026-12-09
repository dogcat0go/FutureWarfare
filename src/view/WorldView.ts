import {
  BUILDING_DEFINITIONS,
  createBuilding,
  createCombat,
  createHealth,
  createTransform,
  createUnit,
  getUnitDefinition,
  lerpAngle,
  unitCapsuleHalfHeight,
  type BuildingType,
  type SnapshotEntity,
} from '@fw/sim';
import type { ECSWorld } from '../ecs/ECSWorld';
import type { SelectionManager } from '../input/InputManager';
import type { UnitFactory } from '../units/UnitFactory';
import type { BuildingFactory } from '../buildings/BuildingFactory';
import type { RenderSample } from '../net/InterpBuffer';

export class WorldView {
  constructor(
    private world: ECSWorld,
    private units: UnitFactory,
    private buildings: BuildingFactory,
    private selection: SelectionManager,
  ) {}

  apply(sample: RenderSample): void {
    const from = new Map(sample.from.entities.map((entity) => [entity.id, entity]));
    const to = new Map(sample.to.entities.map((entity) => [entity.id, entity]));
    const alive = new Set<number>();

    for (const entity of sample.state.entities) {
      alive.add(entity.id);
      const previous = from.get(entity.id) ?? entity;
      const next = to.get(entity.id) ?? previous;
      const t = sample.alpha;
      const extra = sample.extrapolateSec;
      this.upsert(entity, {
        x: previous.x + (next.x - previous.x) * t + entity.vx * extra,
        y: previous.y + (next.y - previous.y) * t,
        z: previous.z + (next.z - previous.z) * t + entity.vz * extra,
        yaw: lerpAngle(previous.yaw, next.yaw, t),
      });
    }

    for (const id of this.world.getAllEntities()) {
      if (!alive.has(id)) this.remove(id);
    }
  }

  private upsert(entity: SnapshotEntity, pose: { x: number; y: number; z: number; yaw: number }): void {
    if (!this.world.hasEntity(entity.id)) this.world.adoptEntity(entity.id);
    let transform = this.world.getComponent(entity.id, 'transform');
    if (!transform) {
      transform = createTransform(pose.x, pose.y, pose.z, pose.yaw);
      this.world.addComponent(entity.id, 'transform', transform);
    } else {
      transform.position.x = pose.x;
      transform.position.y = pose.y;
      transform.position.z = pose.z;
      transform.yaw = pose.yaw;
    }

    let health = this.world.getComponent(entity.id, 'health');
    if (!health) {
      health = createHealth(entity.maxHp, 0);
      this.world.addComponent(entity.id, 'health', health);
    }
    health.current = entity.hp;
    health.max = entity.maxHp;
    health.isDead = entity.hp <= 0;

    if (entity.kind === 'unit') {
      if (!this.world.hasComponent(entity.id, 'unit')) {
        const def = getUnitDefinition(entity.defId);
        const capsule = unitCapsuleHalfHeight(def.radius, def.heightScale);
        this.world.addComponent(entity.id, 'unit', createUnit(
          def.id,
          def.displayName,
          entity.faction,
          def.radius,
          def.mass,
          capsule,
          def.category,
          def.targetDomain,
          def.flightAltitude,
          def.aggroRange,
        ));
        const weapon = { ...def.weapon };
        if ((weapon.explosionRadius ?? 0) > 0) weapon.explosionRadius = def.radius * 2;
        this.world.addComponent(entity.id, 'combat', createCombat(weapon));
        void this.units.ensureVisual(entity.id, entity.defId);
      }
      const combat = this.world.getComponent(entity.id, 'combat');
      if (combat) combat.targetId = entity.targetId;
    } else if (!this.world.hasComponent(entity.id, 'building')) {
      const type = entity.defId as BuildingType;
      const def = BUILDING_DEFINITIONS[type];
      if (!def) return;
      this.world.addComponent(entity.id, 'building', createBuilding(type, entity.faction, def.displayName, def.radius));
      if (def.weapon) this.world.addComponent(entity.id, 'combat', createCombat({ ...def.weapon }));
      this.buildings.ensureVisual(entity.id, type, entity.faction);
    } else {
      const combat = this.world.getComponent(entity.id, 'combat');
      if (combat) combat.targetId = entity.targetId;
    }
  }

  private remove(id: number): void {
    const renderable = this.world.getComponent(id, 'renderable');
    renderable?.root?.dispose(false, true);
    const unit = this.world.getComponent(id, 'unit');
    if (unit) unit.selected = false;
    this.selection.selected.delete(id);
    this.world.destroyEntity(id);
  }
}
