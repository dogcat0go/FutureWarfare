import {
  TEST_ABUSE_GAME_PORT,
  TEST_EXPIRE_WAIT_MS,
  TEST_IDLE_MS,
  TEST_IDLE_WAIT_MS,
  TEST_PRODUCE_COOLDOWN_MS,
  TEST_TICKET_TTL_MS,
} from '../constants.ts';
import {
  connectWs,
  fail,
  issueTicket,
  joinWithTicket,
  send,
  sleep,
  spawnTsx,
  until,
  waitHttp,
  type TestClient,
} from './helpers.ts';

async function expectReject(client: TestClient, label: string): Promise<string> {
  await until(() => client.reject ?? (client.closed ? { reason: 'closed' } : null), 3000, label);
  return String(client.reject?.reason ?? 'closed');
}

export async function runProtocolAbuse(): Promise<void> {
  const server = spawnTsx('packages/server/src/index.ts', {
    PORT: String(TEST_ABUSE_GAME_PORT),
    TICKET_TTL_MS: String(TEST_TICKET_TTL_MS),
    IDLE_MS: String(TEST_IDLE_MS),
    PRODUCE_COOLDOWN_MS: String(TEST_PRODUCE_COOLDOWN_MS),
    COMMAND_GAP_MS: '0',
  });
  const url = `ws://127.0.0.1:${TEST_ABUSE_GAME_PORT}`;
  try {
    await waitHttp(`http://127.0.0.1:${TEST_ABUSE_GAME_PORT}/health`);

    const noTicket = await connectWs(url);
    send(noTicket, { t: 'join', roomCode: 'NOPE' });
    const noTicketReason = await expectReject(noTicket, '无票进房没有被拒绝');
    if (!noTicketReason.includes('凭证') && noTicketReason !== 'closed') {
      fail(`无票进房原因不对: ${noTicketReason}`);
    }
    noTicket.ws.close();

    const expired = await issueTicket(url, 'acct-expire');
    await sleep(TEST_EXPIRE_WAIT_MS);
    const expiredClient = await connectWs(url);
    send(expiredClient, { t: 'join', roomCode: 'EXP1', ticket: expired.ticket });
    const expiredReason = await expectReject(expiredClient, '过期票没有被拒绝');
    if (!/过期|无效|凭证/.test(expiredReason) && expiredReason !== 'closed') {
      fail(`过期票原因不对: ${expiredReason}`);
    }
    expiredClient.ws.close();

    const first = await connectWs(url);
    await joinWithTicket(first, url, 'DUP1', 'acct-dual');
    await until(() => first.welcome, 3000, '双开测试第一连接未进房');
    const secondTicket = await issueTicket(url, 'acct-dual');
    const second = await connectWs(url);
    send(second, { t: 'join', roomCode: 'DUP2', ticket: secondTicket.ticket });
    const dualReason = await expectReject(second, '双开没有被拒绝');
    if (!dualReason.includes('已在线') && dualReason !== 'closed') {
      fail(`双开原因不对: ${dualReason}`);
    }
    first.ws.close();
    second.ws.close();

    const a = await connectWs(url);
    const b = await connectWs(url);
    await joinWithTicket(a, url, 'IDL1', 'acct-idle-a');
    await until(() => a.welcome, 3000, '挂机测试甲方未进房');
    await joinWithTicket(b, url, 'IDL1', 'acct-idle-b');
    await until(() => b.welcome, 3000, '挂机测试乙方未进房');
    const idle = a.welcome?.seat === 'player' ? a : b;
    const other = idle === a ? b : a;
    await until(() => idle.latest?.phase === 'playing' ? idle.latest : null, 3000, '挂机测试对局未开始');

    const pingUntil = Date.now() + TEST_IDLE_WAIT_MS;
    while (Date.now() < pingUntil && !idle.closed && !idle.reject) {
      send(idle, { t: 'ping', clientTime: Date.now() });
      await sleep(150);
    }
    if (!idle.closed && !idle.reject) {
      send(idle, { t: 'command', seq: 1, command: { type: 'produce', kind: 'infantry' } });
      await until(
        () => idle.acks.find((ack) => ack.seq === 1) ?? idle.reject ?? (idle.closed ? true : null),
        3000,
        '只心跳后指令没有被拒绝',
      );
    }
    const idleAck = idle.acks.find((ack) => ack.seq === 1);
    if (idleAck?.ok === true) fail('只心跳不操作后生产不应成功');
    if (idleAck && idleAck.ok === false && idleAck.reason !== '长时间无操作') {
      fail(`只心跳拒绝原因不对: ${String(idleAck.reason)}`);
    }
    if (!idle.closed && !idle.reject && idleAck?.reason !== '长时间无操作') {
      fail('只心跳不操作应被判定为长时间无操作');
    }
    idle.ws.close();
    other.ws.close();

    const c = await connectWs(url);
    const d = await connectWs(url);
    await joinWithTicket(c, url, 'CD01', 'acct-cd-a');
    await until(() => c.welcome, 3000, '冷却测试甲方未进房');
    await joinWithTicket(d, url, 'CD01', 'acct-cd-b');
    await until(() => d.welcome, 3000, '冷却测试乙方未进房');
    const actor = c.welcome?.seat === 'player' ? c : d;
    await until(() => actor.latest?.phase === 'playing' ? actor.latest : null, 3000, '冷却测试对局未开始');
    send(actor, { t: 'command', seq: 21, command: { type: 'produce', kind: 'infantry' } });
    await until(() => actor.acks.find((ack) => ack.seq === 21) ?? null, 2000, '冷却测试首次生产无回包');
    if (actor.acks.find((ack) => ack.seq === 21)?.ok !== true) fail('冷却测试首次生产应成功');
    send(actor, { t: 'command', seq: 22, command: { type: 'produce', kind: 'infantry' } });
    await until(() => actor.acks.find((ack) => ack.seq === 22) ?? null, 2000, '冷却未到的第二次生产无回包');
    const cooled = actor.acks.find((ack) => ack.seq === 22);
    if (cooled?.ok !== false || cooled.reason !== '冷却中') fail('冷却未到应拒绝领取/生产');
    c.ws.close();
    d.ws.close();

    console.log('通过: 无票、过期票、双开、只心跳、冷却未到均被服务端拒绝');
  } finally {
    server.kill('SIGTERM');
  }
}
