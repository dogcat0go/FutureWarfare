import { Faction, SeededRng, Simulation, applySpread } from '../../packages/sim/src/index.ts';
import {
  HALF_SPLIT_TOLERANCE,
  RNG_FIXED_SEED,
  RNG_SAMPLE_COUNT,
  SPAWN_BASE_X,
  SPAWN_JITTER,
  SPREAD_MEAN_TOLERANCE,
  SPREAD_RAD,
} from '../constants.ts';
import { fail } from './helpers.ts';

function sampleSpread(seed: number, count: number): number[] {
  const rng = new SeededRng(seed);
  const yaws: number[] = [];
  for (let i = 0; i < count; i++) {
    const dir = applySpread({ x: 0, y: 0, z: 1 }, SPREAD_RAD, rng);
    yaws.push(Math.atan2(dir.x, dir.z));
  }
  return yaws;
}

function assertSpread(yaws: number[], label: string): void {
  const mean = yaws.reduce((sum, n) => sum + n, 0) / yaws.length;
  if (Math.abs(mean) > SPREAD_RAD * SPREAD_MEAN_TOLERANCE) {
    fail(`${label} 散布均值偏离 ${mean}`);
  }
  const left = yaws.filter((n) => n < 0).length / yaws.length;
  if (Math.abs(left - 0.5) > HALF_SPLIT_TOLERANCE) {
    fail(`${label} 左右分布偏离 ${left}`);
  }
  if (yaws.some((n) => Math.abs(n) > SPREAD_RAD + 1e-9)) {
    fail(`${label} 出现超出配置散布角的样本`);
  }
}

export async function runRngCheck(): Promise<void> {
  const fixedA = sampleSpread(RNG_FIXED_SEED, RNG_SAMPLE_COUNT);
  const fixedB = sampleSpread(RNG_FIXED_SEED, RNG_SAMPLE_COUNT);
  if (fixedA.some((n, i) => n !== fixedB[i])) fail('固定种子应复现同一散布序列');
  assertSpread(fixedA, '固定种子');

  const liveSeed = (Date.now() >>> 0) || 1;
  const live = sampleSpread(liveSeed, RNG_SAMPLE_COUNT);
  assertSpread(live, '即时种子');
  if (live.every((n, i) => n === fixedA[i])) fail('不同种子不应打出同一序列');

  const sim = new Simulation(RNG_FIXED_SEED);
  sim.setupMatch();
  sim.startMatch();
  const before = sim.snapshot().entities.filter((e) => e.kind === 'unit' && e.faction === Faction.Player).length;
  for (let i = 0; i < 4; i++) {
    const result = sim.submit(Faction.Player, { type: 'produce', kind: 'infantry' });
    if (!result.ok) fail(result.reason ?? '生产失败');
  }
  const spawned = sim.snapshot().entities.filter((e) => e.kind === 'unit' && e.faction === Faction.Player);
  if (spawned.length !== before + 4) fail('生产数量与扣费次数不一致');
  for (const unit of spawned.slice(before)) {
    if (Math.abs(unit.x - SPAWN_BASE_X) > SPAWN_JITTER + 0.01) fail(`生产落点 x 越界 ${unit.x}`);
    if (Math.abs(unit.z) > SPAWN_JITTER + 0.01) fail(`生产落点 z 越界 ${unit.z}`);
  }

  const replay = new Simulation(RNG_FIXED_SEED);
  replay.setupMatch();
  replay.startMatch();
  for (let i = 0; i < 4; i++) replay.submit(Faction.Player, { type: 'produce', kind: 'infantry' });
  const a = sim.snapshot().entities.map((e) => `${e.id}:${e.x}:${e.z}`).join('|');
  const b = replay.snapshot().entities.map((e) => `${e.id}:${e.x}:${e.z}`).join('|');
  if (a !== b) fail('同一一种子下生产落点应可复现');

  console.log(`通过: 散布 ${RNG_SAMPLE_COUNT} 次与生产落点可复现`);
}
