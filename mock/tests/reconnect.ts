import { startGatewayProxy } from '../gateway-proxy.ts';
import {
  PROXY_DELAY_MS,
  RECONNECT_GAP_MS,
  TEST_PROXY_WS_PORT,
  TEST_RECONNECT_GAME_PORT,
} from '../constants.ts';
import {
  connectWs, fail, joinWithTicket, send, sleep, spawnTsx, until, waitHttp,
} from './helpers.ts';

function playerResources(snap: Record<string, unknown> | null): number {
  return (snap?.resources as { player: number } | undefined)?.player ?? -1;
}

function playerUnits(snap: Record<string, unknown> | null): number {
  const entities = (snap?.entities as Array<{ kind: string; faction: string }> | undefined) ?? [];
  return entities.filter((e) => e.kind === 'unit' && e.faction === 'player').length;
}

export async function runReconnect(): Promise<void> {
  const gamePort = TEST_RECONNECT_GAME_PORT;
  const server = spawnTsx('packages/server/src/index.ts', { PORT: String(gamePort) });
  const proxy = await startGatewayProxy({
    port: TEST_PROXY_WS_PORT,
    upstream: `ws://127.0.0.1:${gamePort}`,
    rules: { delayMs: 0, dropNext: 0, disconnectAfter: '', mutate: null },
  });
  try {
    await waitHttp(`http://127.0.0.1:${gamePort}/health`);
    await waitHttp(`http://127.0.0.1:${TEST_PROXY_WS_PORT}/health`);
    const url = `ws://127.0.0.1:${TEST_PROXY_WS_PORT}`;
    const ticketBase = `ws://127.0.0.1:${gamePort}`;
    const a = await connectWs(url);
    const b = await connectWs(url);
    await joinWithTicket(a, ticketBase, 'RCN1');
    await until(() => a.welcome, 4000, '甲方未进房');
    await joinWithTicket(b, ticketBase, 'RCN1');
    await until(() => b.welcome, 4000, '乙方未进房');
    const blue = a.welcome?.seat === 'player' ? a : b;
    const red = blue === a ? b : a;
    await until(() => blue.latest?.phase === 'playing' ? blue.latest : null, 4000, '对局未开始');

    proxy.setRules({ delayMs: PROXY_DELAY_MS, dropNext: 0, disconnectAfter: '', mutate: null });
    const beforeUnits = playerUnits(blue.latest);
    const sentAt = Date.now();
    send(blue, { t: 'command', seq: 11, command: { type: 'produce', kind: 'infantry' } });
    await until(() => blue.acks.find((ack) => ack.seq === 11) ?? null, PROXY_DELAY_MS + 4000, '延迟生产没有回包');
    if (Date.now() - sentAt < PROXY_DELAY_MS - 200) fail('代理没有注入约定延迟');
    await until(() => playerUnits(blue.latest) === beforeUnits + 1 ? blue.latest : null, 3000, '延迟后生产未生效');
    const afterProduceRes = playerResources(blue.latest);
    const afterProduceUnits = playerUnits(blue.latest);

    proxy.setRules({ delayMs: 0, dropNext: 0, disconnectAfter: '', mutate: null });
    const token = String(blue.welcome?.token ?? '');
    const roomId = String(blue.welcome?.roomId ?? '');
    blue.ws.close();
    await sleep(RECONNECT_GAP_MS);
    const again = await connectWs(url);
    send(again, { t: 'join', roomCode: roomId, token });
    await until(() => again.welcome, 4000, '重连失败');
    await until(() => again.latest, 2000, '重连没有快照');
    if (playerUnits(again.latest) !== afterProduceUnits) fail('重连后单位数与断线前不一致');
    if (Math.abs(playerResources(again.latest) - afterProduceRes) > 8) {
      fail('重连后资源与断线前偏差过大');
    }

    send(again, { t: 'command', seq: 11, command: { type: 'produce', kind: 'infantry' } });
    await until(() => again.acks.find((ack) => ack.seq === 11) ?? null, 2000, '重连后重放无回包');
    if (again.acks.find((ack) => ack.seq === 11)?.ok !== false) fail('重连后重放应拒绝');
    await sleep(250);
    if (playerUnits(again.latest) !== afterProduceUnits) fail('重连重放导致重复发兵');

    again.ws.close();
    red.ws.close();
    console.log('通过: 延迟、断线重连与重放保护');
  } finally {
    await proxy.close();
    server.kill('SIGTERM');
  }
}
