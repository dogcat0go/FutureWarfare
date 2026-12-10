import { Buffer } from 'node:buffer';
import {
  BUILDING_DEFINITIONS,
  CommandLog,
  Faction,
  ProjectileShape,
  CAPTURE_POINTS,
  Simulation,
  createCombat,
  createHealth,
  createMovement,
  createOrders,
  createTransform,
  createUnit,
  SnapshotBuffer,
  decodePacket,
  encodeDelta,
  encodeKeyframe,
  getProjectileProfile,
  getUnitDefinition,
  planFormation,
  sampleTerrainHeight,
  unitCapsuleHalfHeight,
  type EntityId,
  type Snapshot,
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
  const id = byDef(sim, 'infantry')[0];
  const health = sim.world.getComponent(id, 'health')!;
  health.current = 0;
  health.isDead = true;
  sim.step();
  assert(!sim.world.hasEntity(id), '死亡实体应被 destroyEntity 移除');
}

{
  const sim = fresh();
  const player = byDef(sim, 'infantry')[0];
  const enemy = byDef(sim, 'enemy_infantry')[0];
  parkOthers(sim, [player, enemy]);
  place(sim, player, 0, 0);
  place(sim, enemy, 5, 0);
  assert(sim.submit(Faction.Player, { type: 'move', unitIds: [player], x: 24, z: 0 }).ok, '纯移动应被接受');
  for (let i = 0; i < 40; i++) sim.step();
  assert(sim.world.getComponent(player, 'combat')!.targetId == null, '纯移动不应锁定敌人');
  assert(sim.world.getComponent(player, 'orders')!.kind === 'move', '纯移动在到达前保持 move');
  assert(sim.world.getComponent(player, 'transform')!.position.x > 2, '纯移动应继续朝目标走');
}

{
  const sim = fresh();
  const player = byDef(sim, 'infantry')[0];
  const enemy = byDef(sim, 'enemy_infantry')[0];
  parkOthers(sim, [player, enemy]);
  place(sim, player, 0, 0);
  place(sim, enemy, 8, 0);
  assert(sim.submit(Faction.Player, {
    type: 'attackMove', unitIds: [player], x: 4, z: 0,
  }).ok, '攻击移动应被接受');
  for (let i = 0; i < 8; i++) sim.step();
  assert(sim.world.getComponent(player, 'combat')!.targetId === enemy, '攻击移动应在射程内交战');
}

{
  const sim = fresh();
  const player = byDef(sim, 'infantry')[0];
  parkOthers(sim, [player]);
  place(sim, player, 0, 0);
  assert(sim.submit(Faction.Player, { type: 'move', unitIds: [player], x: 6, z: 0 }).ok, '第一段路点');
  assert(sim.submit(Faction.Player, { type: 'move', unitIds: [player], x: 12, z: 0, queue: true }).ok, '排队路点');
  assert(sim.world.getComponent(player, 'orders')!.queue.length === 1, '应记下后续路点');
  let sawFirst = false;
  for (let i = 0; i < 220 && sim.world.getComponent(player, 'orders')!.kind !== 'idle'; i++) {
    const x = sim.world.getComponent(player, 'transform')!.position.x;
    if (x > 4.5 && x < 8.5) sawFirst = true;
    sim.step();
  }
  assert(sawFirst, '排队移动应先经过第一段');
  assert(sim.world.getComponent(player, 'transform')!.position.x > 10, '排队移动应到达第二段');
}

{
  const sim = fresh();
  const player = byDef(sim, 'infantry')[0];
  parkOthers(sim, [player]);
  place(sim, player, 0, 0);
  sim.submit(Faction.Player, { type: 'move', unitIds: [player], x: 40, z: 0 });
  for (let i = 0; i < 12; i++) sim.step();
  const moved = sim.world.getComponent(player, 'transform')!.position.x;
  assert(sim.submit(Faction.Player, { type: 'stop', unitIds: [player] }).ok, '停止应被接受');
  assert(sim.world.getComponent(player, 'movement')!.moveTarget == null, '停止后没有移动目标');
  for (let i = 0; i < 20; i++) sim.step();
  assert(sim.world.getComponent(player, 'transform')!.position.x < moved + 1.2, '停止后不应再赶往远处');
}

{
  const sim = fresh();
  assert(sim.submit(Faction.Player, { type: 'produce', kind: 'infantry' }).ok, '再造一名步兵');
  sim.step();
  const infantry = byDef(sim, 'infantry');
  parkOthers(sim, infantry);
  place(sim, infantry[0], 0, 0);
  place(sim, infantry[1], 0.05, 0);
  for (let i = 0; i < 40; i++) sim.step();
  const a = sim.world.getComponent(infantry[0], 'transform')!.position;
  const b = sim.world.getComponent(infantry[1], 'transform')!.position;
  assert(Math.hypot(a.x - b.x, a.z - b.z) > 0.5, '重叠单位应被推开');
}

{
  const stacked = Array.from({ length: 9 }, (_, i) => ({ id: i + 1, x: 0, z: 0, radius: 0.4, yaw: 0 }));
  const slots = planFormation(stacked, { x: 10, z: -4 });
  let minGap = Infinity;
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      minGap = Math.min(minGap, Math.hypot(slots[i].x - slots[j].x, slots[i].z - slots[j].z));
    }
  }
  assert(minGap > 1.5, `挤在一起的编队应按网格/环形散开，最近 ${minGap.toFixed(2)}`);
}

{
  const log = new CommandLog();
  const now = 5_000;
  for (let i = 0; i < 20; i++) {
    assert(log.allow(now + i), '频率窗口内应接受指令');
    log.note(i + 1, 8, 7, { ok: true }, now + i);
  }
  assert(!log.allow(now + 20), '超过每秒上限应拒绝');
  assert(log.recall(3)?.tick === 8 && log.recall(3)?.clientTick === 7, '相同序号应能取回第一次的结果');
  assert(log.allow(now + 1200), '一秒钟后应恢复接受');
}

{
  const base: Snapshot = {
    tick: 2,
    tickHz: 20,
    phase: 'playing',
    winner: null,
    resources: { player: 20, enemy: 18 },
    barracks: { player: true, enemy: false },
    entities: [{
      id: 4, kind: 'unit', defId: 'tank', faction: Faction.Player,
      x: 1, y: 0.5, z: -2, yaw: 0.4, hp: 300, maxHp: 320, targetId: null,
    }],
    projectiles: [],
    events: [],
  };
  const next: Snapshot = {
    ...base,
    tick: 6,
    entities: [{ ...base.entities[0], x: 2.4, z: -1.2, yaw: 1.1, hp: 280 }],
  };
  const key = decodePacket(encodeKeyframe(base), null);
  assert(key?.keyframe && key.snapshot.entities.length === 1, '关键帧应能还原');
  assert(Math.abs(key.snapshot.entities[0].x - 1) < 0.03, '位置量化误差应小于 0.05m');
  const delta = decodePacket(encodeDelta(base, next), key.snapshot);
  assert(delta != null && !delta.keyframe && delta.snapshot.tick === 6, '增量应相对已确认的帧');
  assert(Math.abs(delta.snapshot.entities[0].x - 2.4) < 0.03, '增量应更新变化的坐标');
  assert(delta.snapshot.entities[0].hp === 280, '增量应更新生命值');
  const removed = decodePacket(encodeDelta(next, { ...next, tick: 8, entities: [] }), delta.snapshot);
  assert(removed != null && removed.snapshot.entities.length === 0, '增量应带上移除的实体');
}

{
  const seed: Snapshot = {
    tick: 0,
    tickHz: 20,
    phase: 'playing',
    winner: null,
    resources: { player: 10, enemy: 10 },
    barracks: { player: true, enemy: true },
    entities: [{
      id: 1, kind: 'unit', defId: 'infantry', faction: Faction.Player,
      x: 0, y: 1, z: 0, yaw: 0, hp: 80, maxHp: 80, targetId: null,
    }],
    projectiles: [],
    events: [],
  };
  const frames = Array.from({ length: 6 }, (_, i) => ({
    ...seed,
    tick: i * 2,
    entities: [{ ...seed.entities[0], x: i * 1.5 }],
  }));
  const buffer = new SnapshotBuffer();
  let rejected = 0;
  const opened = buffer.apply(encodeKeyframe(frames[0]));
  assert(opened.status === 'applied', '第一帧关键帧应写入缓冲');
  for (let i = 1; i < frames.length; i++) {
    const base = frames[Math.max(0, i - 3)];
    const result = buffer.apply(encodeDelta(base, frames[i]));
    if (result.status === 'missing-base') rejected += 1;
    assert(result.status === 'applied', `确认落后时 tick ${frames[i].tick} 的增量应能解码`);
    if (result.status === 'applied') {
      assert(Math.abs(result.snapshot.entities[0].x - i * 1.5) < 0.03, '滞后增量的坐标应跟上');
    }
  }
  assert(rejected === 0, '确认落后 1–3 个快照时不应请求关键帧');
  assert(buffer.apply(encodeDelta(frames[0], frames[1])).status === 'stale', '比最新帧更旧的包应丢掉');

  const shot = {
    id: 9,
    profileId: 'infantry_bullet',
    ox: 0, oy: 1, oz: 0, ix: 6, iy: 1, iz: 0,
    spawnTick: 4,
    impactTick: 14,
    explosionRadius: 0,
  };
  const flying = (tick: number): Snapshot => ({
    ...seed,
    tick,
    entities: [{ ...seed.entities[0], x: 8 }],
    projectiles: [shot],
    events: [shot],
  });
  const landed: Snapshot = { ...flying(20), projectiles: [], events: [shot] };
  const firstShot = buffer.apply(encodeDelta(frames[0], flying(12)));
  assert(firstShot.status === 'applied' && firstShot.status === 'applied' && firstShot.snapshot.projectiles.some((item) => item.id === 9), '新弹道应进入在途列表');
  const replay = buffer.apply(encodeDelta(frames[0], flying(13)));
  assert(replay.status === 'applied' && replay.snapshot.projectiles.filter((item) => item.id === 9).length === 1, '旧基准重发的弹道只能留一份');
  assert(buffer.duplicateDraws === 0, '重发的弹道不能再画一次');
  const quiet = decodePacket(encodeDelta(flying(12), landed), flying(12));
  assert(quiet != null && quiet.snapshot.projectiles.length === 0 && quiet.snapshot.events.length === 0, '增量不应再带上基准之前就发射的弹');
  const expired = buffer.apply(encodeDelta(frames[2], landed));
  assert(expired.status === 'applied' && expired.snapshot.projectiles.every((item) => item.id !== 9), '到命中 tick 后应从在途列表拿掉');
}

function wireUnderAckLag(snaps: Snapshot[], mode: 'immediate' | 'lag-bug' | 'lag-fixed') {
  const ackLag = mode === 'immediate' ? 0 : 3;
  const buffer = new SnapshotBuffer();
  let clientTick = -1;
  let acked = -1;
  let wantKeyframe = true;
  const pending: { tick: number; at: number }[] = [];
  const byTick = new Map(snaps.map((snap) => [snap.tick, snap]));
  let bytes = 0;
  let keyframes = 0;
  let deltas = 0;
  let rejected = 0;
  for (let i = 0; i < snaps.length; i++) {
    const snap = snaps[i];
    while (pending.length > 0 && pending[0].at <= snap.tick) {
      acked = pending.shift()!.tick;
      wantKeyframe = false;
    }
    const base = byTick.get(acked) ?? null;
    const periodic = (i + 1) % 20 === 0;
    const keyframe = wantKeyframe || !base || periodic || base.tick === snap.tick;
    if (!keyframe && mode === 'lag-bug' && base.tick !== clientTick) {
      bytes += encodeDelta(base, snap).length;
      deltas += 1;
      rejected += 1;
      clientTick = -1;
      wantKeyframe = true;
      continue;
    }
    const packet = keyframe ? encodeKeyframe(snap) : encodeDelta(base!, snap);
    bytes += packet.length;
    if (keyframe) keyframes += 1;
    else deltas += 1;
    const applied = mode !== 'lag-fixed'
      || buffer.apply(packet).status === 'applied';
    if (mode === 'lag-fixed' && !applied) {
      rejected += 1;
      wantKeyframe = true;
      continue;
    }
    if (keyframe || base == null || mode === 'lag-fixed' || base.tick === clientTick) {
      clientTick = snap.tick;
      pending.push({ tick: snap.tick, at: snap.tick + ackLag });
    }
  }
  const seconds = snaps.length / 10;
  return {
    bytesPerSec: Math.round(bytes / seconds),
    keyframes,
    deltas,
    rejected,
  };
}

function spawnInfantry(sim: Simulation, faction: Faction, x: number, z: number): void {
  const def = getUnitDefinition(faction === Faction.Enemy ? 'enemy_infantry' : 'infantry');
  const id = sim.world.createEntity();
  const capsule = unitCapsuleHalfHeight(def.radius, def.heightScale);
  const y = sampleTerrainHeight(x, z) + capsule;
  const weapon = {
    ...def.weapon,
    damageMultipliers: def.weapon.damageMultipliers ? { ...def.weapon.damageMultipliers } : undefined,
  };
  sim.world.addComponent(id, 'transform', createTransform(x, y, z, faction === Faction.Player ? Math.PI / 2 : -Math.PI / 2));
  sim.world.addComponent(id, 'movement', createMovement(def.movement));
  sim.world.addComponent(id, 'health', createHealth(def.health, def.armor));
  sim.world.addComponent(id, 'combat', createCombat(weapon));
  sim.world.addComponent(id, 'unit', createUnit(
    def.id, def.displayName, faction, def.radius, def.mass, capsule,
    def.category, def.targetDomain, def.flightAltitude, def.aggroRange,
  ));
  sim.world.addComponent(id, 'orders', createOrders());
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
      const kind = resources >= 150 ? 'aircraft' : resources >= 100 ? 'tank' : barracks ? 'infantry' : null;
      if (kind && resources >= (kind === 'aircraft' ? 150 : kind === 'tank' ? 100 : 30)) {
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

{
  const crowd = new Simulation(42);
  crowd.setupMatch();
  crowd.startMatch();
  for (const faction of [Faction.Player, Faction.Enemy]) {
    const have = crowd.world.query('unit').filter((id) => crowd.world.getComponent(id, 'unit')!.faction === faction).length;
    const sign = faction === Faction.Player ? -1 : 1;
    for (let i = have; i < 60; i++) {
      const col = i % 10;
      const row = Math.floor(i / 10);
      spawnInfantry(crowd, faction, sign * (18 + col * 2.4), -14 + row * 2.4);
    }
  }
  const idsOf = (faction: Faction) => crowd.world.query('unit', 'health').filter((id) => {
    const unit = crowd.world.getComponent(id, 'unit')!;
    const health = crowd.world.getComponent(id, 'health')!;
    return unit.faction === faction && !health.isDead;
  });
  assert(idsOf(Faction.Player).length === 60 && idsOf(Faction.Enemy).length === 60, '每边应有 60 个单位');
  crowd.submit(Faction.Player, { type: 'move', unitIds: idsOf(Faction.Player), x: -30, z: 36 });
  crowd.submit(Faction.Enemy, { type: 'move', unitIds: idsOf(Faction.Enemy), x: 30, z: 36 });

  const tickTimes: number[] = [];
  let jsonBytes = 0;
  const snaps: Snapshot[] = [];
  const horizonTicks = crowd.tickHz * 8;
  for (let i = 0; i < horizonTicks; i++) {
    const t0 = performance.now();
    crowd.step();
    tickTimes.push(performance.now() - t0);
    if (crowd.tick % 2 !== 0) continue;
    const snap = crowd.snapshot();
    snaps.push(snap);
    jsonBytes += Buffer.byteLength(JSON.stringify(snap));
  }
  const sortedTicks = [...tickTimes].sort((a, b) => a - b);
  const avgTick = tickTimes.reduce((sum, n) => sum + n, 0) / tickTimes.length;
  const p95Tick = sortedTicks[Math.floor(sortedTicks.length * 0.95)];
  const seconds = snaps.length / 10;
  const immediate = wireUnderAckLag(snaps, 'immediate');
  const lagBug = wireUnderAckLag(snaps, 'lag-bug');
  const lagFixed = wireUnderAckLag(snaps, 'lag-fixed');
  const march = {
    unitsPerSide: 60,
    seconds,
    avgTickMs: Number(avgTick.toFixed(4)),
    p95TickMs: Number(p95Tick.toFixed(4)),
    maxTickMs: Number(sortedTicks[sortedTicks.length - 1].toFixed(4)),
    jsonBytesPerSec: Math.round(jsonBytes / seconds),
    immediate,
    lagBug,
    lagFixed,
    endEntities: crowd.snapshot().entities.length,
  };
  console.log(JSON.stringify({ march }, null, 2));
  assert(avgTick < 8, `60 单位行军 tick 过慢: ${avgTick.toFixed(2)}ms`);
  assert(lagFixed.rejected === 0, '150ms 确认延迟下增量不应退回关键帧');
  assert(lagFixed.bytesPerSec < lagBug.bytesPerSec, '修复后带宽应低于关键帧回退');
  assert(lagFixed.bytesPerSec < 80_000, `增量带宽过高: ${lagFixed.bytesPerSec}`);

  const fight = new Simulation(7);
  fight.setupMatch();
  fight.startMatch();
  for (const faction of [Faction.Player, Faction.Enemy]) {
    const have = fight.world.query('unit').filter((id) => fight.world.getComponent(id, 'unit')!.faction === faction).length;
    const sign = faction === Faction.Player ? -1 : 1;
    for (let i = have; i < 60; i++) {
      spawnInfantry(fight, faction, sign * (8 + (i % 10) * 2.2), -10 + Math.floor(i / 10) * 2.2);
    }
  }
  const fightIds = (faction: Faction) => fight.world.query('unit', 'health').filter((id) => {
    const unit = fight.world.getComponent(id, 'unit')!;
    const health = fight.world.getComponent(id, 'health')!;
    return unit.faction === faction && !health.isDead;
  });
  fight.submit(Faction.Player, { type: 'attackMove', unitIds: fightIds(Faction.Player), x: 10, z: 0 });
  fight.submit(Faction.Enemy, { type: 'attackMove', unitIds: fightIds(Faction.Enemy), x: -10, z: 0 });
  const fightTimes: number[] = [];
  const fightSnaps: Snapshot[] = [];
  for (let i = 0; i < fight.tickHz * 6; i++) {
    const t0 = performance.now();
    fight.step();
    fightTimes.push(performance.now() - t0);
    if (fight.tick % 2 === 0) fightSnaps.push(fight.snapshot());
  }
  fightTimes.sort((a, b) => a - b);
  const fightAvg = fightTimes.reduce((sum, n) => sum + n, 0) / fightTimes.length;
  const fightReport = {
    unitsPerSide: 60,
    seconds: 6,
    avgTickMs: Number(fightAvg.toFixed(4)),
    p95TickMs: Number(fightTimes[Math.floor(fightTimes.length * 0.95)].toFixed(4)),
    maxTickMs: Number(fightTimes[fightTimes.length - 1].toFixed(4)),
    immediate: wireUnderAckLag(fightSnaps, 'immediate'),
    lagBug: wireUnderAckLag(fightSnaps, 'lag-bug'),
    lagFixed: wireUnderAckLag(fightSnaps, 'lag-fixed'),
    endEntities: fight.snapshot().entities.length,
  };
  assert(fightReport.lagFixed.rejected === 0, '交战快照在确认延迟下也应能解码');
  console.log(JSON.stringify({ fight: fightReport }, null, 2));
  assert(fightAvg < 8, `60 对 60 交战 tick 过慢: ${fightAvg.toFixed(2)}ms`);
}

{
  const sim = new Simulation(5);
  sim.setupMatch();
  sim.startMatch();
  const captor = byDef(sim, 'infantry')[0];
  parkOthers(sim, [captor]);
  const center = CAPTURE_POINTS.find((point) => point.role === 'center')!;
  sim.submit(Faction.Player, { type: 'move', unitIds: [captor], x: center.x, z: center.z });
  const snaps: Snapshot[] = [];
  for (let i = 0; i < sim.tickHz * 55; i++) {
    sim.step();
    if (sim.tick % 2 === 0) snaps.push(sim.snapshot());
  }
  const owned = sim.points.find((point) => point.id === center.id);
  assert(owned?.owner === Faction.Player && owned.progress >= 1, '步兵应占下中央矿');
  const live = wireUnderAckLag(snaps, 'immediate');
  const frozen = wireUnderAckLag(snaps.map((snap) => ({ ...snap, points: snaps[0].points })), 'immediate');
  const extra = live.bytesPerSec - frozen.bytesPerSec;
  console.log(JSON.stringify({
    points: {
      seconds: snaps.length / 10,
      withCaptureBytesPerSec: live.bytesPerSec,
      frozenPointsBytesPerSec: frozen.bytesPerSec,
      extraBytesPerSec: extra,
    },
  }, null, 2));
  assert(extra < 800, `矿点同步增加过多: ${extra} 字节/秒`);
}
