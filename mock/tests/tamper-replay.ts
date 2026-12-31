import { startMockGateway } from '../gateway-mock.ts';
import { TEST_GAME_WS_PORT, TEST_MOCK_WS_PORT } from '../constants.ts';
import {
  connectWs, fail, joinWithTicket, send, sleep, spawnTsx, until, waitHttp,
} from './helpers.ts';

function resourcesOf(snap: Record<string, unknown> | null, side: 'player' | 'enemy'): number {
  const resources = snap?.resources as { player: number; enemy: number } | undefined;
  return resources?.[side] ?? -1;
}

function unitCount(snap: Record<string, unknown> | null, faction: string): number {
  const entities = (snap?.entities as Array<{ kind: string; faction: string }> | undefined) ?? [];
  return entities.filter((e) => e.kind === 'unit' && e.faction === faction).length;
}

async function pair(url: string, room: string) {
  const a = await connectWs(url);
  const b = await connectWs(url);
  await joinWithTicket(a, url, room);
  await until(() => a.welcome, 4000, '甲方未进入');
  await joinWithTicket(b, url, room);
  await until(() => b.welcome, 4000, '乙方未进入');
  const blue = a.welcome?.seat === 'player' ? a : b;
  const red = blue === a ? b : a;
  await until(() => (blue.latest?.phase === 'playing' ? blue.latest : null), 4000, '对局未开始');
  return { a, b, blue, red };
}

export async function runTamperReplay(): Promise<void> {
  const server = spawnTsx('packages/server/src/index.ts', { PORT: String(TEST_GAME_WS_PORT) });
  try {
    await waitHttp(`http://127.0.0.1:${TEST_GAME_WS_PORT}/health`);
    const url = `ws://127.0.0.1:${TEST_GAME_WS_PORT}`;
    const { a, b, blue } = await pair(url, 'TMP1');
    const startRes = resourcesOf(blue.latest, 'player');
    const startUnits = unitCount(blue.latest, 'player');

    send(blue, { t: 'command', seq: 1, command: { type: 'produce', kind: 'hack' } });
    await until(() => blue.acks.find((ack) => ack.seq === 1) ?? null, 2000, '非法兵种没有回包');
    const badKind = blue.acks.find((ack) => ack.seq === 1);
    if (badKind?.ok !== false) fail('非法兵种应被拒绝');

    const enemy = ((blue.latest?.entities as Array<{ id: number; faction: string; kind: string }>) ?? [])
      .find((e) => e.kind === 'unit' && e.faction === 'enemy');
    send(blue, {
      t: 'command',
      seq: 2,
      command: { type: 'move', slots: [{ id: enemy?.id ?? 9999, x: 0, z: 0 }] },
    });
    await until(() => blue.acks.find((ack) => ack.seq === 2) ?? null, 2000, '越权移动没有回包');
    if (blue.acks.find((ack) => ack.seq === 2)?.ok !== false) fail('移动敌方单位应被拒绝');

    send(blue, { t: 'command', seq: 3, command: { type: 'produce', kind: 'infantry' } });
    await until(() => blue.acks.find((ack) => ack.seq === 3)?.ok === true ? true : null, 2000, '合法生产失败');
    await until(() => unitCount(blue.latest, 'player') === startUnits + 1 ? blue.latest : null, 3000, '生产未入快照');
    const afterOne = resourcesOf(blue.latest, 'player');
    if (afterOne >= startRes) fail('合法生产应扣资源');

    send(blue, { t: 'command', seq: 3, command: { type: 'produce', kind: 'infantry' } });
    await until(() => blue.acks.filter((ack) => ack.seq === 3).length >= 2 ? true : null, 2000, '重放没有回包');
    const replay = blue.acks.filter((ack) => ack.seq === 3).at(-1);
    if (replay?.ok !== false) fail('重放同一 seq 应被拒绝');
    await sleep(300);
    if (unitCount(blue.latest, 'player') !== startUnits + 1) fail('重放导致重复发兵');
    if (resourcesOf(blue.latest, 'player') < afterOne - 1) fail('重放导致重复扣费');

    const poor = await pair(url, 'TMP2');
    send(poor.blue, { t: 'command', seq: 1, command: { type: 'produce', kind: 'aircraft' } });
    await until(() => poor.blue.acks.find((ack) => ack.seq === 1) ?? null, 2000, '战机生产无回包');
    send(poor.blue, { t: 'command', seq: 2, command: { type: 'produce', kind: 'aircraft' } });
    await until(() => poor.blue.acks.find((ack) => ack.seq === 2) ?? null, 2000, '第二次战机无回包');
    if (poor.blue.acks.find((ack) => ack.seq === 2)?.ok !== false) fail('资源不足应拒绝');
    if (resourcesOf(poor.blue.latest, 'player') < 0) fail('出现负资产');

    a.ws.close();
    b.ws.close();
    poor.a.ws.close();
    poor.b.ws.close();
  } finally {
    server.kill('SIGTERM');
  }

  const mock = await startMockGateway({ port: TEST_MOCK_WS_PORT, mode: 'ok' });
  try {
    const client = await connectWs(`ws://127.0.0.1:${TEST_MOCK_WS_PORT}`);
    send(client, { t: 'join' });
    await until(() => client.welcome, 2000, 'Mock 网关未欢迎');
    mock.setMode('insufficient');
    send(client, { t: 'command', seq: 1, command: { type: 'produce', kind: 'tank' } });
    await until(() => client.acks[0] ?? null, 2000, 'Mock 余额不足无回包');
    if (client.acks[0]?.reason !== '资源不足') fail('Mock 应返回余额不足');
    mock.setMode('invalid');
    send(client, { t: 'command', seq: 2, command: { type: 'produce', kind: 'tank' } });
    await until(() => client.acks[1] ?? null, 2000, 'Mock 非法 ID 无回包');
    if (client.acks[1]?.reason !== '道具 ID 非法') fail('Mock 应返回非法 ID');
    mock.setMode('duplicate');
    send(client, { t: 'command', seq: 3, command: { type: 'produce', kind: 'tank' } });
    await until(() => client.acks[2] ?? null, 2000, 'Mock 重复请求无回包');
    if (client.acks[2]?.reason !== '重复请求') fail('Mock 应返回重复请求');
    client.ws.close();
    console.log('通过: 篡改、重放与 Mock 错误码');
  } finally {
    await mock.close();
  }
}
