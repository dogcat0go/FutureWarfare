import { ECSWorld } from './ecs/ECSWorld';
import { Faction, clamp, quant } from './math';
import { SeededRng } from './rng';
import {
  CAPTURE_POINTS,
  CAPTURE_RADIUS,
  CAPTURE_SECONDS,
  DEFAULT_TICK_HZ,
  INITIAL_RESOURCES,
  MAX_UNITS_PER_FACTION,
  MOVE_LIMIT,
  PRODUCTION_COSTS,
  RESOURCE_INCOME_PER_SEC,
  type ProductionKind,
} from './constants';
import {
  createBuilding,
  createCombat,
  createHealth,
  createMovement,
  createOrders,
  createTransform,
  createUnit,
  type WeaponSpec,
} from './components';
import { BUILDING_DEFINITIONS } from './data/buildings';
import { definitionIdForProduction, getUnitDefinition, unitCapsuleHalfHeight } from './data/units';
import { sampleTerrainHeight } from './terrain';
import { SpatialGrid } from './spatial';
import { planFormation, type FormBody } from './formation';
import {
  ProjectileBook,
  attackMoveThink,
  autoTarget,
  combatOrders,
  fireWeapons,
  integrateMovement,
  rebuildGrid,
  setMovePoint,
  toSpawn,
} from './systems';
import type { CapturePointSnap, CapturePresence, ClientCommand, CommandResult, EndReason, MatchSummary, ProjectileSpawn, Snapshot, SnapshotEntity } from './protocol';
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
  endReason: EndReason | null = null;
  /** 结束时的 tick。进行中为 0。 */
  matchTicks = 0;
  readonly kills = { player: 0, enemy: 0 };
  readonly losses = { player: 0, enemy: 0 };
  readonly produced = { player: 0, enemy: 0 };
  readonly gathered = { player: 0, enemy: 0 };
  readonly points: CapturePointSnap[] = CAPTURE_POINTS.map((def) => ({
    id: def.id,
    owner: Faction.Neutral,
    holder: Faction.Neutral,
    presence: 'none' as CapturePresence,
    progress: 0,
  }));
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

  summary(): MatchSummary {
    const ticks = this.matchTicks || this.tick;
    return {
      winner: this.winner,
      reason: this.endReason,
      seconds: Math.round(ticks / this.tickHz),
      kills: { ...this.kills },
      losses: { ...this.losses },
      produced: { ...this.produced },
      pointsOwned: {
        player: this.points.filter((point) => point.owner === Faction.Player).length,
        enemy: this.points.filter((point) => point.owner === Faction.Enemy).length,
      },
      gathered: {
        player: Math.round(this.gathered.player),
        enemy: Math.round(this.gathered.enemy),
      },
    };
  }

  incomePerSec(faction: Faction): number {
    const bonus = this.points.reduce((sum, point) => (
      point.owner === faction && point.progress >= 1 ? sum + (CAPTURE_POINTS[point.id]?.income ?? 0) : sum
    ), 0);
    return RESOURCE_INCOME_PER_SEC + bonus;
  }

  /** 断线超时等非指令原因判负。已经结束则不变。 */
  forfeit(faction: Faction, reason: EndReason): void {
    if (this.phase !== 'playing') return;
    const winner = faction === Faction.Player ? Faction.Enemy : Faction.Player;
    this.finish(winner, reason);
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
    rebuildGrid(this.world, this.grid);
    this.updatePoints();
    this.payIncome();
    autoTarget(this.world, this.grid);
    attackMoveThink(this.world, this.grid);
    combatOrders(this.world);
    integrateMovement(this.world, this.dt, this.grid);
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
        entities.push(entitySnap(id, 'unit', unit.definitionId, unit.faction, transform, health, combat?.targetId ?? null));
      } else if (building) {
        entities.push(entitySnap(id, 'building', building.type, building.faction, transform, health, combat?.targetId ?? null));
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
      points: this.points.map((point) => ({ ...point })),
      entities,
      projectiles: this.book.items.map(toSpawn).map(quantizeSpawn),
      events: this.recentSpawns.map(quantizeSpawn),
    };
  }

  private validate(faction: Faction, command: ClientCommand): CommandResult {
    if (command.type === 'surrender') return { ok: true };
    if (command.type === 'produce') return this.validateProduce(faction, command.kind);
    if (command.type === 'move' || command.type === 'attackMove' || command.type === 'stop') {
      if (!command.unitIds.some((id) => this.ownsUnit(faction, id))) {
        return { ok: false, reason: '不能命令这些单位' };
      }
      return { ok: true };
    }
    if (command.type !== 'attack') return { ok: false, reason: '无法识别的指令' };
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

  private validateProduce(faction: Faction, kind: ProductionKind): CommandResult {
    if (kind === 'infantry') {
      const alive = faction === Faction.Player ? this.playerBarracksAlive : this.enemyBarracksAlive;
      if (!alive) return { ok: false, reason: '兵营已被摧毁，无法生产步兵' };
    }
    const cost = PRODUCTION_COSTS[kind];
    if (this.resourcesOf(faction) < cost) return { ok: false, reason: `资源不足（需要 ${cost}）` };
    if (this.countUnits(faction) >= MAX_UNITS_PER_FACTION) {
      return { ok: false, reason: '单位数量已达上限' };
    }
    return { ok: true };
  }

  private apply(faction: Faction, command: ClientCommand): void {
    if (command.type === 'surrender') {
      this.forfeit(faction, 'surrender');
      return;
    }
    if (command.type === 'produce') {
      this.applyProduce(faction, command.kind);
      return;
    }
    if (command.type === 'stop') {
      for (const id of command.unitIds) this.stopUnit(faction, id);
      return;
    }
    if (command.type === 'move' || command.type === 'attackMove') {
      this.applyGroupMove(faction, command.unitIds, command.x, command.z, command.type === 'attackMove', command.queue === true);
      return;
    }
    if (command.type !== 'attack') return;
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
      if (orders) {
        orders.kind = 'attack';
        orders.queue = [];
        orders.holdX = null;
        orders.holdZ = null;
      }
    }
  }

  private applyGroupMove(
    faction: Faction,
    unitIds: number[],
    x: number,
    z: number,
    attackMove: boolean,
    queue: boolean,
  ): void {
    const owned = unitIds.filter((id) => this.ownsUnit(faction, id));
    const append = queue && owned.length > 0 && owned.every((id) => this.busy(id));
    const bodies: FormBody[] = owned.map((id) => {
      const transform = this.world.getComponent(id, 'transform')!;
      const spot = append ? this.projected(id) : { x: transform.position.x, z: transform.position.z };
      const unit = this.world.getComponent(id, 'unit')!;
      return { id, x: spot.x, z: spot.z, radius: unit.radius, yaw: transform.yaw };
    });
    const tx = clamp(x, -MOVE_LIMIT, MOVE_LIMIT);
    const tz = clamp(z, -MOVE_LIMIT, MOVE_LIMIT);
    for (const slot of planFormation(bodies, { x: tx, z: tz })) {
      const orders = this.world.getComponent(slot.id, 'orders');
      const movement = this.world.getComponent(slot.id, 'movement');
      const combat = this.world.getComponent(slot.id, 'combat');
      if (!orders || !movement) continue;
      if (append) {
        orders.queue.push({ x: slot.x, z: slot.z, attackMove });
        if (orders.queue.length > 16) orders.queue.shift();
        continue;
      }
      orders.queue = [];
      orders.kind = attackMove ? 'attackMove' : 'move';
      orders.holdX = slot.x;
      orders.holdZ = slot.z;
      setMovePoint(this.world, slot.id, slot.x, slot.z);
      movement.velocity = { x: 0, y: 0, z: 0 };
      if (!attackMove && combat) combat.targetId = null;
    }
  }

  private stopUnit(faction: Faction, id: number): void {
    if (!this.ownsUnit(faction, id)) return;
    const orders = this.world.getComponent(id, 'orders');
    const movement = this.world.getComponent(id, 'movement');
    const combat = this.world.getComponent(id, 'combat');
    if (orders) {
      orders.kind = 'idle';
      orders.queue = [];
      orders.holdX = null;
      orders.holdZ = null;
    }
    if (movement) {
      movement.moveTarget = null;
      movement.faceTarget = null;
      movement.velocity = { x: movement.velocity.x * 0.2, y: 0, z: movement.velocity.z * 0.2 };
    }
    if (combat) combat.targetId = null;
  }

  private busy(id: number): boolean {
    const orders = this.world.getComponent(id, 'orders');
    if (!orders || (orders.kind !== 'move' && orders.kind !== 'attackMove')) return false;
    const movement = this.world.getComponent(id, 'movement');
    return movement?.moveTarget != null || orders.queue.length > 0 || orders.holdX != null;
  }

  private projected(id: number): { x: number; z: number } {
    const orders = this.world.getComponent(id, 'orders');
    const last = orders?.queue[orders.queue.length - 1];
    if (last) return { x: last.x, z: last.z };
    if (orders?.holdX != null && orders.holdZ != null) return { x: orders.holdX, z: orders.holdZ };
    const movement = this.world.getComponent(id, 'movement');
    if (movement?.moveTarget) return { x: movement.moveTarget.x, z: movement.moveTarget.z };
    const transform = this.world.getComponent(id, 'transform')!;
    return { x: transform.position.x, z: transform.position.z };
  }

  private applyProduce(faction: Faction, kind: ProductionKind): void {
    const cost = PRODUCTION_COSTS[kind];
    if (faction === Faction.Player) {
      this.playerResources -= cost;
      this.produced.player += 1;
    } else {
      this.enemyResources -= cost;
      this.produced.enemy += 1;
    }
    const enemy = faction === Faction.Enemy;
    const defId = definitionIdForProduction(kind, enemy);
    const base = faction === Faction.Player ? { x: -33, z: 0 } : { x: 33, z: 0 };
    const x = base.x + (this.rng.next() - 0.5) * 8;
    const z = base.z + (this.rng.next() - 0.5) * 8;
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
    this.world.addComponent(id, 'orders', createOrders());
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
      const unit = this.world.getComponent(id, 'unit');
      const victim = building?.faction ?? unit?.faction;
      if (victim === Faction.Player || victim === Faction.Enemy) this.noteDeath(victim);
      if (building?.type === 'hq' && this.phase === 'playing') {
        this.finish(building.faction === Faction.Player ? Faction.Enemy : Faction.Player, 'hq');
      }
      if (building?.type === 'barracks') {
        if (id === this.playerBarracksId) this.playerBarracksAlive = false;
        if (id === this.enemyBarracksId) this.enemyBarracksAlive = false;
      }
      doomed.push(id);
    }
    for (const id of doomed) this.world.destroyEntity(id);
    if (this.phase === 'playing') this.maybeWipe();
  }

  private finish(winner: Faction, reason: EndReason): void {
    if (this.phase !== 'playing') return;
    this.winner = winner;
    this.endReason = reason;
    this.matchTicks = this.tick;
    this.phase = 'finished';
  }

  private noteDeath(victim: Faction): void {
    if (victim === Faction.Player) {
      this.losses.player += 1;
      this.kills.enemy += 1;
    } else {
      this.losses.enemy += 1;
      this.kills.player += 1;
    }
  }

  private maybeWipe(): void {
    const alive = { player: 0, enemy: 0 };
    for (const id of this.world.query('health')) {
      const health = this.world.getComponent(id, 'health')!;
      if (health.isDead) continue;
      const faction = this.world.getComponent(id, 'unit')?.faction
        ?? this.world.getComponent(id, 'building')?.faction;
      if (faction === Faction.Player) alive.player += 1;
      else if (faction === Faction.Enemy) alive.enemy += 1;
    }
    if (alive.player === 0 && alive.enemy > 0) this.finish(Faction.Enemy, 'wipe');
    else if (alive.enemy === 0 && alive.player > 0) this.finish(Faction.Player, 'wipe');
  }

  private payIncome(): void {
    const player = this.incomePerSec(Faction.Player) * this.dt;
    const enemy = this.incomePerSec(Faction.Enemy) * this.dt;
    this.playerResources += player;
    this.enemyResources += enemy;
    this.gathered.player += player;
    this.gathered.enemy += enemy;
  }

  private updatePoints(): void {
    const present = this.pointPresence();
    const step = this.dt / CAPTURE_SECONDS;
    for (let i = 0; i < this.points.length; i++) {
      const point = this.points[i];
      const here = present[i];
      point.presence = here;
      if (here === 'both' || here === 'none') continue;
      const side = here === 'player' ? Faction.Player : Faction.Enemy;
      if (point.holder !== Faction.Neutral && point.holder !== side && point.progress > 0) {
        point.progress = Math.max(0, point.progress - step);
        if (point.progress > 0) continue;
        point.holder = Faction.Neutral;
        point.owner = Faction.Neutral;
      }
      point.holder = side;
      point.progress = Math.min(1, point.progress + step);
      if (point.progress >= 1) point.owner = side;
    }
  }

  private pointPresence(): CapturePresence[] {
    const flags = CAPTURE_POINTS.map(() => ({ player: false, enemy: false }));
    for (const id of this.world.query('unit', 'transform', 'health')) {
      const unit = this.world.getComponent(id, 'unit')!;
      const health = this.world.getComponent(id, 'health')!;
      if (health.isDead || unit.targetDomain === 'air') continue;
      const transform = this.world.getComponent(id, 'transform')!;
      for (let i = 0; i < CAPTURE_POINTS.length; i++) {
        const def = CAPTURE_POINTS[i];
        const dx = transform.position.x - def.x;
        const dz = transform.position.z - def.z;
        if (dx * dx + dz * dz > CAPTURE_RADIUS * CAPTURE_RADIUS) continue;
        if (unit.faction === Faction.Player) flags[i].player = true;
        else if (unit.faction === Faction.Enemy) flags[i].enemy = true;
      }
    }
    return flags.map((flag) => {
      if (flag.player && flag.enemy) return 'both';
      if (flag.player) return 'player';
      if (flag.enemy) return 'enemy';
      return 'none';
    });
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
