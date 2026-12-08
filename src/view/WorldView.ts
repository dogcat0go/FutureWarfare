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

interface ShownPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export class WorldView {
  private shown = new Map<number, ShownPose>();
  private leads = new Map<number, { x: number; z: number; speed: number }>();
  private lastNow = 0;

  constructor(
    private world: ECSWorld,
    private units: UnitFactory,
    private buildings: BuildingFactory,
    private selection: SelectionManager,
  ) {}

  /** 本方移动指令的本地提前量。画面先转向目的地，再把服务器位置平滑补进来。 */
  noteOrder(slots: { id: number; x: number; z: number; speed: number }[]): void {
    for (const slot of slots) this.leads.set(slot.id, { x: slot.x, z: slot.z, speed: slot.speed });
  }

  dropOrder(ids: number[]): void {
    for (const id of ids) this.leads.delete(id);
  }

  clear(): void {
    for (const id of [...this.world.getAllEntities()]) this.remove(id);
    this.shown.clear();
    this.leads.clear();
  }

  apply(sample: RenderSample, now = performance.now()): void {
    const dt = this.lastNow ? Math.min(0.05, (now - this.lastNow) / 1000) : 0.016;
    this.lastNow = now;
    const from = new Map(sample.from.entities.map((entity) => [entity.id, entity]));
    const to = new Map(sample.to.entities.map((entity) => [entity.id, entity]));
    const alive = new Set<number>();

    for (const entity of sample.state.entities) {
      alive.add(entity.id);
      const previous = from.get(entity.id);
      const next = to.get(entity.id) ?? previous ?? entity;
      const base = previous ?? next;
      const pose = this.blend(
        entity.id,
        this.pose(base, next, sample, previous != null && to.has(entity.id)),
        dt,
      );
      this.upsert(entity, pose);
    }

    for (const id of this.world.getAllEntities()) {
      if (!alive.has(id)) this.remove(id);
    }
  }

  private pose(previous: SnapshotEntity, next: SnapshotEntity, sample: RenderSample, both: boolean): ShownPose {
    const t = sample.alpha;
    let x = previous.x + (next.x - previous.x) * t;
    let y = previous.y + (next.y - previous.y) * t;
    let z = previous.z + (next.z - previous.z) * t;
    const yaw = lerpAngle(previous.yaw, next.yaw, t);
    if (both && sample.extrapolateMs > 0) {
      const dt = (sample.to.tick - sample.from.tick) / sample.to.tickHz;
      if (dt > 0.02 && dt < 0.6) {
        const extra = sample.extrapolateMs / 1000;
        let vx = (next.x - previous.x) / dt;
        let vz = (next.z - previous.z) / dt;
        const speed = Math.hypot(vx, vz);
        if (speed > 12) {
          vx *= 12 / speed;
          vz *= 12 / speed;
        }
        x += vx * extra;
        z += vz * extra;
      }
    }
    return { x, y, z, yaw };
  }

  private blend(id: number, server: ShownPose, dt: number): ShownPose {
    const lead = this.leads.get(id);
    let target = server;
    if (lead) {
      const dx = lead.x - server.x;
      const dz = lead.z - server.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.75) this.leads.delete(id);
      else {
        const step = Math.min(dist, lead.speed * 0.1);
        target = {
          x: server.x + (dx / dist) * step,
          y: server.y,
          z: server.z + (dz / dist) * step,
          yaw: Math.atan2(dx, dz),
        };
      }
    }
    const prev = this.shown.get(id);
    let shown = target;
    if (prev) {
      const err = Math.hypot(target.x - prev.x, target.z - prev.z);
      if (err > 16) shown = target;
      else {
        const k = 1 - Math.exp(-dt / 0.08);
        shown = {
          x: prev.x + (target.x - prev.x) * k,
          y: prev.y + (target.y - prev.y) * k,
          z: prev.z + (target.z - prev.z) * k,
          yaw: lerpAngle(prev.yaw, target.yaw, k),
        };
      }
    }
    this.shown.set(id, shown);
    return shown;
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
    this.shown.delete(id);
    this.leads.delete(id);
    this.world.destroyEntity(id);
  }
}
