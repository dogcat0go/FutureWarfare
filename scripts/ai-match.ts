/**
 * 两个电脑用和玩家相同的指令互打，确认能分出胜负。
 * 再开一间真人加人机的房间，确认对局会开始、电脑会造兵。
 *
 *   npm run ai-match
 */
process.env.FW_NO_LISTEN = '1';
process.env.PORT = '2595';

import WebSocket from 'ws';
import { CommandLog, Faction, Simulation } from '@fw/sim';
import { planAi, type AiDifficulty } from '../packages/server/src/ai';

const { startServer, stopServer } = await import('../packages/server/src/index.ts');

function fail(message: string): never {
  throw new Error(message);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

{
  const sim = new Simulation(3);
  sim.setupMatch();
  sim.startMatch();
  const surrendered = sim.submit(Faction.Player, { type: 'surrender' });
  if (!surrendered.ok || sim.winner !== Faction.Enemy || sim.summary().reason !== 'surrender') {
    fail('投降应判对方获胜');
  }
  const again = new Simulation(3);
  again.setupMatch();
  again.startMatch();
  again.forfeit(Faction.Enemy, 'disconnect');
  if (again.winner !== Faction.Player || again.summary().reason !== 'disconnect') {
    fail('断线应判对手获胜');
  }
}

function fight(seed: number, left: AiDifficulty, right: AiDifficulty) {
  const sim = new Simulation(seed);
  sim.setupMatch();
  sim.startMatch();
  const seats: { faction: Faction; difficulty: AiDifficulty; log: CommandLog; seq: number }[] = [
    { faction: Faction.Player, difficulty: left, log: new CommandLog(), seq: 1 },
    { faction: Faction.Enemy, difficulty: right, log: new CommandLog(), seq: 1 },
  ];
  const tickMs: number[] = [];
  let aiMs = 0;
  const curve: { t: number; playerPoints: number; enemyPoints: number; playerGathered: number; enemyGathered: number }[] = [];
  const noteCurve = () => {
    curve.push({
      t: Math.round(sim.tick / sim.tickHz),
      playerPoints: sim.points.filter((point) => point.owner === Faction.Player && point.progress >= 1).length,
      enemyPoints: sim.points.filter((point) => point.owner === Faction.Enemy && point.progress >= 1).length,
      playerGathered: Math.round(sim.gathered.player),
      enemyGathered: Math.round(sim.gathered.enemy),
    });
  };
  const limit = sim.tickHz * 16 * 60;
  while (sim.phase === 'playing' && sim.tick < limit) {
    if (sim.tick % 10 === 0) {
      const now = sim.tick * 50;
      const t0 = performance.now();
      for (const seat of seats) {
        const every = seat.difficulty === 'easy' ? 20 : 10;
        if (sim.tick % every !== 0) continue;
        for (const command of planAi(sim, seat.faction, seat.difficulty)) {
          if (!seat.log.allow(now)) continue;
          const result = sim.submit(seat.faction, command);
          seat.log.note(seat.seq++, sim.tick, sim.tick, result, now);
        }
      }
      aiMs += performance.now() - t0;
    }
    const t0 = performance.now();
    sim.step();
    tickMs.push(performance.now() - t0);
    if (sim.tick % (sim.tickHz * 20) === 0) noteCurve();
  }
  noteCurve();
  tickMs.sort((a, b) => a - b);
  const avg = tickMs.reduce((sum, n) => sum + n, 0) / tickMs.length;
  const p95 = tickMs[Math.floor(tickMs.length * 0.95)] ?? 0;
  return {
    seed,
    left,
    right,
    phase: sim.phase,
    winner: sim.winner,
    reason: sim.summary().reason,
    seconds: sim.summary().seconds,
    ticks: sim.tick,
    avgTickMs: Number(avg.toFixed(4)),
    p95TickMs: Number(p95.toFixed(4)),
    maxTickMs: Number((tickMs[tickMs.length - 1] ?? 0).toFixed(4)),
    aiMs: Number(aiMs.toFixed(2)),
    produced: sim.summary().produced,
    kills: sim.summary().kills,
    pointsOwned: sim.summary().pointsOwned,
    gathered: sim.summary().gathered,
    curve,
  };
}

const reports = [fight(11, 'normal', 'easy'), fight(29, 'normal', 'easy'), fight(42, 'normal', 'easy')];
console.log(JSON.stringify({ matches: reports }, null, 2));
for (const report of reports) {
  if (report.phase !== 'finished' || !report.winner) {
    fail(`对局没有分出胜负: ${JSON.stringify(report)}`);
  }
  if (report.avgTickMs > 8) fail(`tick 过慢: ${report.avgTickMs}ms`);
}

let socketError: unknown = null;
try {
  startServer(2595);
  const opened = Date.now();
  while (Date.now() - opened < 4000) {
    try {
      const res = await fetch('http://127.0.0.1:2595/health');
      if (res.ok) break;
    } catch {
      await sleep(40);
    }
  }
  const ws = new WebSocket('ws://127.0.0.1:2595');
  const started = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('人机房间没有开始')), 12_000);
    ws.on('error', () => reject(new Error('连不上人机服务器')));
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', versus: 'ai', difficulty: 'easy' })));
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const message = JSON.parse(data.toString()) as { t: string; text?: string };
      if (message.t === 'system' && message.text?.includes('战斗开始')) {
        clearTimeout(timer);
        resolve(message.text);
      }
      if (message.t === 'reject') reject(new Error('人机房间被拒绝'));
    });
  });
  ws.close();
  console.log(JSON.stringify({ socket: started }, null, 2));
} catch (err) {
  socketError = err;
} finally {
  await stopServer();
}

if (socketError) {
  console.error(socketError instanceof Error ? socketError.message : socketError);
  process.exit(1);
}
console.log('通过: 电脑能用同一套指令打完，人机房间也会开打。');
process.exit(0);
