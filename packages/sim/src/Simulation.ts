import { ECSWorld } from './ecs/ECSWorld';
import { Faction, clamp, quant } from './math';
import { SeededRng } from './rng';
import {
  DEFAULT_TICK_HZ,
  INITIAL_RESOURCES,
  MAX_UNITS_PER_FACTION,
  MOVE_LIMIT,
  RESOURCE_INCOME_PER_SEC,
  normalizeProductionKind,
  productionOption,
  sanitizeLoadout,
  type ProductionKind,
} from './constants';
import {
  createBuilding,
  createCombat,
  createHealth,
  createMovement,
  createTransform,
  createUnit,
  type WeaponSpec,
} from './components';
import { BUILDING_DEFINITIONS } from './data/buildings';
import { definitionIdForProduction, getUnitDefinition, unitCapsuleHalfHeight } from './data/units';
import { sampleTerrainHeight } from './terrain';
import { SpatialGrid } from './spatial';
import {
  ProjectileBook,
  autoTarget,
  combatOrders,
  fireWeapons,
  integrateMovement,
  rebuildGrid,
  toSpawn,
} from './systems';
import type { ClientCommand, CommandResult, ProjectileSpawn, Snapshot, SnapshotEntity } from './protocol';
import { canWeaponTargetDomain, getEntityFaction, getTargetDomain } from './combat';

/**
 * 权威模拟。不读墙钟，只用固定 dt。房间之间不共享实例。
 */
export class Simulation {
  readonly world = new ECSWorld();
  readonly tickHz: number;
  readonly dt: number;
  readonly seed: number;

  tick = 0;
  phase: Snapshot['phase'] = 'waiting';
  winner: Faction | null = null;
  playerResources = INITIAL_RESOURCES;
  enemyResources = INITIAL_RESOURCES;
  playerBarracksAlive = true;
  enemyBarracksAlive = true;
  playerHqId: number | null = null;
  enemyHqId: number | null = null;

  private rng: SeededRng;
  private book = new ProjectileBook();
  private grid = new SpatialGrid(8);
  private recentSpawns: ProjectileSpawn[] = [];
  private playerBarracksId: number | null = null;
  private enemyBarracksId: number | null = null;
  private loadouts = new Map<Faction, ProductionKind[]>();

  constructor(seed: number, tickHz = DEFAULT_TICK_HZ) {
    this.seed = seed >>> 0;
    this.rng = new SeededRng(this.seed);
    this.tickHz = tickHz;
    this.dt = 1 / tickHz;
  }

  setupMatch(): void {
    const east = Math.PI / 2;
    const west = -Math.PI / 2;
    this.playerHqId = this.spawnBuilding('hq', Faction.Player, -35, 0);
    this.playerBarracksId = this.spawnBuilding('barracks', Faction.Player, -30, -8);
    this.spawnBuilding('anti_air', Faction.Player, -32, 7);
    this.spawnBuilding('anti_air', Faction.Player, -32, -7);
    this.spawnUnit('tank', Faction.Player, -28, 3, east);
    this.spawnUnit('infantry', Faction.Player, -26, -2, east);

    this.enemyHqId = this.spawnBuilding('hq', Faction.Enemy, 35, 0);
    this.enemyBarracksId = this.spawnBuilding('barracks', Faction.Enemy, 30, 8);
    this.spawnBuilding('anti_air', Faction.Enemy, 32, 7);
    this.spawnBuilding('anti_air', Faction.Enemy, 32, -7);
    this.spawnUnit('enemy_tank', Faction.Enemy, 28, -3, west);
    this.spawnUnit('enemy_infantry', Faction.Enemy, 26, 2, west);
  }

  startMatch(): void {
    if (this.phase === 'waiting') this.phase = 'playing';
  }

  setLoadout(faction: Faction, kinds: unknown): void {
    this.loadouts.set(faction, sanitizeLoadout(kinds));
  }

  submit(faction: Faction, command: ClientCommand): CommandResult {
    if (this.phase !== 'playing') {
      return { ok: false, reason: '对局尚未开始' };
    }
    const result = this.validate(faction, command);
    if (result.ok) this.apply(faction, command);
    return result;
  }

  step(): void {
    if (this.phase !== 'playing') return;
    this.tick += 1;
    this.playerResources += RESOURCE_INCOME_PER_SEC * this.dt;
    this.enemyResources += RESOURCE_INCOME_PER_SEC * this.dt;

    rebuildGrid(this.world, this.grid);
    autoTarget(this.world, this.grid);
    combatOrders(this.world);
    integrateMovement(this.world, this.dt);
    rebuildGrid(this.world, this.grid);
    const spawned = fireWeapons(this.world, this.tick, this.dt, this.rng, this.book);
    this.recentSpawns.push(...spawned);
    this.book.resolveDue(this.world, this.tick, this.grid);
    this.removeDead();
    this.pruneSpawns();
  }

  snapshot(): Snapshot {
    const entities: SnapshotEntity[] = [];
    for (const id of this.world.query('transform', 'health')) {
      const transform = this.world.getComponent(id, 'transform')!;
      const health = this.world.getComponent(id, 'health')!;
      if (health.isDead) continue;
      const unit = this.world.getComponent(id, 'unit');
      const building = this.world.getComponent(id, 'building');
      const combat = this.world.getComponent(id, 'combat');
      if (unit) {
        const movement = this.world.getComponent(id, 'movement');
        entities.push(entitySnap(id, 'unit', unit.definitionId, unit.faction, transform, health, combat?.targetId ?? null, movement?.velocity.x ?? 0, movement?.velocity.z ?? 0));
      } else if (building) {
        entities.push(entitySnap(id, 'building', building.type, building.faction, transform, health, combat?.targetId ?? null, 0, 0));
      }
    }
    entities.sort((a, b) => a.id - b.id);
    return {
      tick: this.tick,
      tickHz: this.tickHz,
      phase: this.phase,
      winner: this.winner,
      resources: {
        player: quant(this.playerResources),
        enemy: quant(this.enemyResources),
      },
      barracks: { player: this.playerBarracksAlive, enemy: this.enemyBarracksAlive },
      entities,
      projectiles: this.book.items.map(toSpawn).map(quantizeSpawn),
      events: this.recentSpawns.map(quantizeSpawn),
    };
  }

  private validate(faction: Faction, command: ClientCommand): CommandResult {
    if (command.type === 'produce') {
      const kind = normalizeProductionKind(command.kind);
      if (!kind) return { ok: false, reason: '无法生产该单位' };
      return this.validateProduce(faction, kind);
    }
    if (command.type === 'move') {
      if (!command.slots.some((slot) => this.ownsUnit(faction, slot.id))) {
        return { ok: false, reason: '不能移动这些单位' };
      }
      return { ok: true };
    }
    const targetHealth = this.world.getComponent(command.targetId, 'health');
    const targetFaction = getEntityFaction(this.world, command.targetId);
    if (!targetFaction || !targetHealth || targetHealth.isDead) {
      return { ok: false, reason: '目标已被摧毁' };
    }
    if (targetFaction === faction) return { ok: false, reason: '只能攻击敌方目标' };
    const domain = getTargetDomain(this.world, command.targetId);
    const any = command.entityIds.some((id) => {
      if (!this.ownsUnit(faction, id)) return false;
      const combat = this.world.getComponent(id, 'combat');
      return combat != null && canWeaponTargetDomain(combat.weapon, domain);
    });
    if (!any) return { ok: false, reason: '选中单位无法攻击该目标' };
    return { ok: true };
  }

  private allowedKinds(faction: Faction): ProductionKind[] {
    return this.loadouts.get(faction) ?? sanitizeLoadout(undefined);
  }

  private validateProduce(faction: Faction, kind: ProductionKind): CommandResult {
    if (!this.allowedKinds(faction).includes(kind)) {
      return { ok: false, reason: '该单位未编入出战配置' };
    }
    const option = productionOption(kind);
    if (option.requiresBarracks) {
      const alive = faction === Faction.Player ? this.playerBarracksAlive : this.enemyBarracksAlive;
      if (!alive) return { ok: false, reason: '兵营已被摧毁，无法生产步兵' };
    }
    const cost = option.cost;
    if (this.resourcesOf(faction) < cost) return { ok: false, reason: `资源不足（需要 ${cost}）` };
    if (this.countUnits(faction) >= MAX_UNITS_PER_FACTION) {
      return { ok: false, reason: '单位数量已达上限' };
    }
    return { ok: true };
  }

  private apply(faction: Faction, command: ClientCommand): void {
    if (command.type === 'produce') {
      const kind = normalizeProductionKind(command.kind);
      if (kind) this.applyProduce(faction, kind);
      return;
    }
    if (command.type === 'move') {
      for (const slot of command.slots) {
        if (!this.ownsUnit(faction, slot.id)) continue;
        const movement = this.world.getComponent(slot.id, 'movement')!;
        const unit = this.world.getComponent(slot.id, 'unit')!;
        const x = clamp(slot.x, -MOVE_LIMIT, MOVE_LIMIT);
        const z = clamp(slot.z, -MOVE_LIMIT, MOVE_LIMIT);
        const surface = sampleTerrainHeight(x, z);
        const y = unit.targetDomain === 'air' ? surface + unit.flightAltitude : surface + unit.capsuleHalfHeight;
        movement.moveTarget = { x, y, z };
        movement.faceTarget = { x, y, z };
        movement.velocity = { x: 0, y: 0, z: 0 };
        const combat = this.world.getComponent(slot.id, 'combat');
        if (combat) combat.targetId = null;
        const orders = this.world.getComponent(slot.id, 'orders');
        if (orders) orders.kind = 'move';
      }
      return;
    }
    const domain = getTargetDomain(this.world, command.targetId);
    for (const id of command.entityIds) {
      if (!this.ownsUnit(faction, id)) continue;
      const combat = this.world.getComponent(id, 'combat');
      const movement = this.world.getComponent(id, 'movement');
      const orders = this.world.getComponent(id, 'orders');
      if (!combat || !movement || !canWeaponTargetDomain(combat.weapon, domain)) continue;
      combat.targetId = command.targetId;
      movement.moveTarget = null;
      movement.faceTarget = null;
      if (orders) orders.kind = 'attack';
    }
  }

  private applyProduce(faction: Faction, kind: ProductionKind): void {
    const cost = productionOption(kind).cost;
    if (faction === Faction.Player) this.playerResources -= cost;
    else this.enemyResources -= cost;
    const enemy = faction === Faction.Enemy;
    const defId = definitionIdForProduction(kind, enemy);
    const air = getUnitDefinition(defId).targetDomain === 'air';
    const base = faction === Faction.Player ? { x: -33, z: 0 } : { x: 33, z: 0 };
    const back = air ? (faction === Faction.Player ? -10 : 10) : 0;
    const side = air ? (faction === Faction.Player ? 8 : -8) : 0;
    const x = base.x + back + (this.rng.next() - 0.5) * 4;
    const z = base.z + side + (this.rng.next() - 0.5) * 4;
    const yaw = faction === Faction.Player ? Math.PI / 2 : -Math.PI / 2;
    this.spawnUnit(defId, faction, x, z, yaw);
  }

  private ownsUnit(faction: Faction, id: number): boolean {
    const unit = this.world.getComponent(id, 'unit');
    const health = this.world.getComponent(id, 'health');
    return !!unit && unit.faction === faction && !!health && !health.isDead && this.world.hasComponent(id, 'movement');
  }

  private countUnits(faction: Faction): number {
    let n = 0;
    for (const id of this.world.query('unit', 'health')) {
      const unit = this.world.getComponent(id, 'unit')!;
      const health = this.world.getComponent(id, 'health')!;
      if (unit.faction === faction && !health.isDead) n++;
    }
    return n;
  }

  private resourcesOf(faction: Faction): number {
    return faction === Faction.Player ? this.playerResources : this.enemyResources;
  }

  private spawnUnit(defId: string, faction: Faction, x: number, z: number, yaw: number): number {
    const def = getUnitDefinition(defId);
    const id = this.world.createEntity();
    const capsule = unitCapsuleHalfHeight(def.radius, def.heightScale);
    const surface = sampleTerrainHeight(x, z);
    const y = def.targetDomain === 'air' ? surface + def.flightAltitude : surface + capsule;
    const weapon = cloneWeapon(def.weapon, def.radius);
    this.world.addComponent(id, 'transform', createTransform(x, y, z, yaw));
    this.world.addComponent(id, 'movement', createMovement(def.movement));
    this.world.addComponent(id, 'health', createHealth(def.health, def.armor));
    this.world.addComponent(id, 'combat', createCombat(weapon));
    this.world.addComponent(id, 'unit', createUnit(
      def.id, def.displayName, faction, def.radius, def.mass, capsule,
      def.category, def.targetDomain, def.flightAltitude, def.aggroRange,
    ));
    this.world.addComponent(id, 'orders', { kind: 'idle' });
    return id;
  }

  private spawnBuilding(type: keyof typeof BUILDING_DEFINITIONS, faction: Faction, x: number, z: number): number {
    const def = BUILDING_DEFINITIONS[type];
    const id = this.world.createEntity();
    const y = sampleTerrainHeight(x, z) + def.height * 0.5;
    this.world.addComponent(id, 'transform', createTransform(x, y, z, 0));
    this.world.addComponent(id, 'health', createHealth(def.health, def.armor));
    this.world.addComponent(id, 'building', createBuilding(type, faction, def.displayName, def.radius));
    if (def.weapon) this.world.addComponent(id, 'combat', createCombat({ ...def.weapon }));
    return id;
  }

  private removeDead(): void {
    const doomed: number[] = [];
    for (const id of this.world.query('health')) {
      const health = this.world.getComponent(id, 'health')!;
      if (!health.isDead) continue;
      const building = this.world.getComponent(id, 'building');
      if (building?.type === 'hq' && this.phase === 'playing') {
        this.winner = building.faction === Faction.Player ? Faction.Enemy : Faction.Player;
        this.phase = 'finished';
      }
      if (building?.type === 'barracks') {
        if (id === this.playerBarracksId) this.playerBarracksAlive = false;
        if (id === this.enemyBarracksId) this.enemyBarracksAlive = false;
      }
      doomed.push(id);
    }
    for (const id of doomed) this.world.destroyEntity(id);
  }

  private pruneSpawns(): void {
    const keepAfter = this.tick - this.tickHz * 2;
    if (this.recentSpawns.length > 80) {
      this.recentSpawns = this.recentSpawns.filter((spawn) => spawn.spawnTick >= keepAfter);
    }
  }
}

function cloneWeapon(weapon: WeaponSpec, radius: number): WeaponSpec {
  const copy: WeaponSpec = {
    ...weapon,
    damageMultipliers: weapon.damageMultipliers ? { ...weapon.damageMultipliers } : undefined,
  };
  if ((copy.explosionRadius ?? 0) > 0) copy.explosionRadius = radius * 2;
  return copy;
}

function entitySnap(
  id: number,
  kind: 'unit' | 'building',
  defId: string,
  faction: Faction,
  transform: { position: { x: number; y: number; z: number }; yaw: number },
  health: { current: number; max: number },
  targetId: number | null,
  vx: number,
  vz: number,
): SnapshotEntity {
  return {
    id,
    kind,
    defId,
    faction,
    x: quant(transform.position.x),
    y: quant(transform.position.y),
    z: quant(transform.position.z),
    yaw: quant(transform.yaw),
    vx: quant(vx),
    vz: quant(vz),
    hp: Math.round(health.current),
    maxHp: health.max,
    targetId,
  };
}

function quantizeSpawn(spawn: ProjectileSpawn): ProjectileSpawn {
  return {
    ...spawn,
    ox: quant(spawn.ox),
    oy: quant(spawn.oy),
    oz: quant(spawn.oz),
    ix: quant(spawn.ix),
    iy: quant(spawn.iy),
    iz: quant(spawn.iz),
    explosionRadius: quant(spawn.explosionRadius),
  };
}
