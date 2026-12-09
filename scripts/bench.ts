import { Buffer } from 'node:buffer';
import {
  BUILDING_DEFINITIONS,
  Faction,
  ProjectileShape,
  Simulation,
  getProjectileProfile,
  landOnTerrain,
  sampleTerrainHeight,
  sampleTrajectoryFraction,
  type EntityId,
} from '@fw/sim';

function fail(message: string): never {
  console.error('FAIL', message);
  process.exit(1);
}

function assert(cond: unknown, message: string): void {
  if (!cond) fail(message);
}

function byDef(sim: Simulation, defId: string): EntityId[] {
  return sim.world.query('unit').filter((id) => sim.world.getComponent(id, 'unit')!.definitionId === defId);
}

function place(sim: Simulation, id: EntityId, x: number, z: number): void {
  const transform = sim.world.getComponent(id, 'transform');
  if (!transform) return;
  const unit = sim.world.getComponent(id, 'unit');
  const building = sim.world.getComponent(id, 'building');
  const surface = sampleTerrainHeight(x, z);
  transform.position.x = x;
  transform.position.z = z;
  if (unit) {
    transform.position.y = unit.targetDomain === 'air'
      ? surface + unit.flightAltitude
      : surface + unit.capsuleHalfHeight;
  } else if (building) {
    transform.position.y = surface + BUILDING_DEFINITIONS[building.type].height * 0.5;
  }
  const combat = sim.world.getComponent(id, 'combat');
  if (combat) combat.targetId = null;
  const orders = sim.world.getComponent(id, 'orders');
  if (orders) orders.kind = 'idle';
  const movement = sim.world.getComponent(id, 'movement');
  if (movement) {
    movement.moveTarget = null;
    movement.faceTarget = null;
    movement.velocity = { x: 0, y: 0, z: 0 };
  }
}

function parkOthers(sim: Simulation, keep: EntityId[]): void {
  const stay = new Set(keep);
  for (const id of sim.world.getAllEntities()) {
    if (!stay.has(id)) place(sim, id, 500, 400);
  }
}

function hp(sim: Simulation, id: EntityId): number {
  return sim.world.getComponent(id, 'health')!.current;
}

assert(getProjectileProfile('infantry_bullet').shape === ProjectileShape.Bullet, 'infantry_bullet 应为 Bullet');
assert(getProjectileProfile('enemy_bullet').shape === ProjectileShape.Bullet, 'enemy_bullet 应为 Bullet');
assert(getProjectileProfile('tank_shell').shape === ProjectileShape.Shell, 'tank_shell 仍为 Shell');

function fresh(): Simulation {
  const sim = new Simulation(7);
  sim.setupMatch();
  sim.startMatch();
  return sim;
}

{
  const sim = fresh();
  const player = byDef(sim, 'infantry')[0];
  const enemy = byDef(sim, 'enemy_infantry')[0];
  parkOthers(sim, [player, enemy]);
  place(sim, player, 0, 0);
  place(sim, enemy, 8, 0);
  sim.step();
  assert(sim.world.getComponent(player, 'combat')!.targetId === enemy, '己方步兵应自动锁定敌人');
  assert(sim.world.getComponent(enemy, 'combat')!.targetId === player, '敌方步兵应自动锁定己方');
}

{
  const sim = fresh();
  const player = byDef(sim, 'infantry')[0];
  const enemy = byDef(sim, 'enemy_infantry')[0];
  parkOthers(sim, [player, enemy]);
  place(sim, player, 0, 0);
  place(sim, enemy, 8, 0);
  const orders = sim.world.getComponent(player, 'orders')!;
  const combat = sim.world.getComponent(player, 'combat')!;
  orders.kind = 'attack';
  combat.targetId = enemy;
  sim.world.getComponent(enemy, 'orders')!.kind = 'move';
  sim.step();
  const shot = sim.snapshot().events.find((event) => event.profileId === 'infantry_bullet');
  assert(shot, '步兵应在开火 tick 生成弹道事件');
  assert(shot.impactTick > shot.spawnTick, '非 hitscan 的命中 tick 晚于开火');
  const before = hp(sim, enemy);
  place(sim, enemy, 80, 0);
  while (sim.tick < shot.impactTick) sim.step();
  assert(hp(sim, enemy) === before, '目标在飞行期间走开应判定为未命中');
}

{
  const sim = fresh();
  assert(sim.submit(Faction.Player, { type: 'produce', kind: 'infantry' }).ok, '应能生产第二名步兵');
  sim.step();
  const infantry = byDef(sim, 'infantry');
  assert(infantry.length >= 2, '生产后应有两名己方步兵');
  const tank = byDef(sim, 'enemy_tank')[0];
  const target = infantry[0];
  const bystander = infantry[1];
  parkOthers(sim, [tank, target, bystander]);
  place(sim, tank, -12, 0);
  place(sim, target, 0, 0);
  place(sim, bystander, 0.4, 0);
  sim.world.getComponent(tank, 'orders')!.kind = 'attack';
  sim.world.getComponent(tank, 'combat')!.targetId = target;
  sim.step();
  const shell = sim.snapshot().events.find((event) => event.profileId === 'tank_shell');
  assert(shell && shell.explosionRadius > 0, '坦克炮应带溅射半径');
  const targetHp = hp(sim, target);
  const bystanderHp = hp(sim, bystander);
  place(sim, target, 60, 0);
  sim.world.getComponent(target, 'orders')!.kind = 'move';
  sim.world.getComponent(bystander, 'orders')!.kind = 'move';
  sim.world.getComponent(tank, 'orders')!.kind = 'move';
  sim.world.getComponent(tank, 'combat')!.targetId = null;
  while (sim.tick < shell.impactTick) sim.step();
  assert(hp(sim, target) === targetHp, '原目标走开后不应吃到这发炮弹');
  assert(hp(sim, bystander) < bystanderHp, '留在落点旁的单位应受到溅射');
}

{
  const sim = fresh();
  assert(sim.submit(Faction.Player, { type: 'produce', kind: 'aircraft' }).ok, '应能生产战机');
  sim.step();
  const plane = byDef(sim, 'aircraft')[0];
  const tank = byDef(sim, 'enemy_tank')[0];
  parkOthers(sim, [plane, tank]);
  place(sim, plane, 0, 0);
  place(sim, tank, 15, 0);
  const before = hp(sim, tank);
  sim.world.getComponent(plane, 'orders')!.kind = 'attack';
  sim.world.getComponent(plane, 'combat')!.targetId = tank;
  sim.step();
  const wave = sim.snapshot().events.find((event) => event.profileId === 'em_wave');
  assert(wave, '电磁波应生成事件');
  assert(wave.spawnTick === wave.impactTick, 'hitscan 在开火 tick 结算');
  assert(!sim.snapshot().projectiles.some((p) => p.profileId === 'em_wave'), 'hitscan 不应留在飞行列表');
  assert(hp(sim, tank) < before, 'hitscan 应在同一 tick 造成伤害');
}

{
  const sim = fresh();
  const tank = byDef(sim, 'tank')[0];
  const enemy = byDef(sim, 'enemy_infantry')[0];
  parkOthers(sim, [tank, enemy]);
  place(sim, tank, -20, 6);
  place(sim, enemy, 0, 6);
  sim.world.getComponent(tank, 'combat')!.weapon.spread = 0;
  sim.world.getComponent(tank, 'orders')!.kind = 'attack';
  sim.world.getComponent(tank, 'combat')!.targetId = enemy;
  sim.world.getComponent(enemy, 'orders')!.kind = 'move';
  const before = hp(sim, enemy);
  sim.step();
  const shell = sim.snapshot().events.find((event) => event.profileId === 'tank_shell');
  assert(shell, '地形测试应打出炮弹');
  const ground = sampleTerrainHeight(shell.ix, shell.iz);
  assert(Math.abs(shell.iy - ground) < 0.08, `炮弹落点应贴地，落差 ${shell.iy - ground}`);
  const profile = getProjectileProfile('tank_shell');
  const origin = { x: shell.ox, y: shell.oy, z: shell.oz };
  const impact = { x: shell.ix, y: shell.iy, z: shell.iz };
  for (let step = 1; step < 8; step++) {
    const point = sampleTrajectoryFraction(profile, origin, impact, step / 8);
    assert(point.y >= sampleTerrainHeight(point.x, point.z) - 0.08, '炮弹飞行中途不应穿过地形');
  }
  while (sim.tick < shell.impactTick) sim.step();
  assert(hp(sim, enemy) < before, '站在落点上的单位应被贴地溅射命中');
}

{
  const profile = getProjectileProfile('infantry_bullet');
  let blocked = false;
  for (let x = -40; x <= 20 && !blocked; x += 4) {
    for (let z = -40; z <= 40 && !blocked; z += 4) {
      const origin = { x, y: sampleTerrainHeight(x, z) + 0.15, z };
      const aim = { x: x + 40, y: origin.y, z };
      const hit = landOnTerrain(profile, origin, aim);
      const aimDist = 40;
      const hitDist = Math.hypot(hit.x - origin.x, hit.z - origin.z);
      blocked = hitDist < aimDist - 2 && Math.abs(hit.y - sampleTerrainHeight(hit.x, hit.z)) < 0.08;
    }
  }
  assert(blocked, '应能找到一段被山坡挡住的直线弹道');
}

{
  const sim = fresh();
  const id = byDef(sim, 'infantry')[0];
  const health = sim.world.getComponent(id, 'health')!;
  health.current = 0;
  health.isDead = true;
  sim.step();
  assert(!sim.world.hasEntity(id), '死亡实体应被 destroyEntity 移除');
}

const sim = new Simulation(42);
sim.setupMatch();
sim.startMatch();
const tickMs: number[] = [];
let maxEntities = 0;
let maxBytes = 0;
let maxProjectiles = 0;
let snaps = 0;
const horizon = sim.tickHz * 30;

for (let i = 0; i < horizon && sim.phase === 'playing'; i++) {
  if (i % 100 === 0) {
    for (const faction of [Faction.Player, Faction.Enemy]) {
      const ids = sim.world.query('unit', 'health').filter((id) => {
        const unit = sim.world.getComponent(id, 'unit')!;
        const health = sim.world.getComponent(id, 'health')!;
        return unit.faction === faction && !health.isDead;
      });
      const hq = faction === Faction.Player ? sim.enemyHqId : sim.playerHqId;
      if (hq != null && ids.length) sim.submit(faction, { type: 'attack', entityIds: ids, targetId: hq });
      const resources = faction === Faction.Player ? sim.playerResources : sim.enemyResources;
      const barracks = faction === Faction.Player ? sim.playerBarracksAlive : sim.enemyBarracksAlive;
      const kind = resources >= 220 ? 'bomber' : resources >= 150 ? 'fighter' : resources >= 120 ? 'helicopter' : resources >= 100 ? 'tank' : barracks ? 'infantry' : null;
      if (kind && resources >= (kind === 'bomber' ? 220 : kind === 'fighter' ? 150 : kind === 'helicopter' ? 120 : kind === 'tank' ? 100 : 30)) {
        sim.submit(faction, { type: 'produce', kind });
      }
    }
  }
  const t0 = performance.now();
  sim.step();
  tickMs.push(performance.now() - t0);
  if (sim.tick % 2 === 0) {
    const snap = sim.snapshot();
    const bytes = Buffer.byteLength(JSON.stringify(snap));
    maxBytes = Math.max(maxBytes, bytes);
    maxEntities = Math.max(maxEntities, snap.entities.length);
    maxProjectiles = Math.max(maxProjectiles, snap.projectiles.length);
    snaps += 1;
  }
}

const sorted = [...tickMs].sort((a, b) => a - b);
const avg = tickMs.reduce((sum, n) => sum + n, 0) / tickMs.length;
const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
const report = {
  ticks: tickMs.length,
  tickHz: sim.tickHz,
  avgTickMs: Number(avg.toFixed(4)),
  p95TickMs: Number(p95.toFixed(4)),
  maxTickMs: Number(sorted[sorted.length - 1].toFixed(4)),
  snapshots: snaps,
  maxSnapshotBytes: maxBytes,
  maxEntities,
  endEntities: sim.snapshot().entities.length,
  maxInFlightProjectiles: maxProjectiles,
  phase: sim.phase,
  winner: sim.winner,
};
console.log(JSON.stringify(report, null, 2));
assert(avg < 20, `单 tick 平均耗时过高: ${avg.toFixed(2)}ms`);
assert(maxEntities >= 12, '实体数量异常');
assert(maxBytes > 200 && maxBytes < 256_000, `快照大小异常: ${maxBytes}`);
