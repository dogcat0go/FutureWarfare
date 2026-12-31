import { CDN_PORT, GAME_WS_PORT, MOCK_WS_PORT, PROXY_WS_PORT } from './constants.ts';
import { startCdnServer } from './cdn-server.ts';
import { startMockGateway } from './gateway-mock.ts';
import { startGatewayProxy } from './gateway-proxy.ts';

const mode = process.argv[2] ?? 'all';

if (mode === 'cdn' || mode === 'all') await startCdnServer({ port: CDN_PORT });
if (mode === 'gateway' || mode === 'all') await startMockGateway({ port: MOCK_WS_PORT });
if (mode === 'proxy') {
  await startGatewayProxy({
    port: PROXY_WS_PORT,
    upstream: `ws://127.0.0.1:${GAME_WS_PORT}`,
  });
}

console.log(`[mock] 模式 ${mode} 已启动`);
console.log('客户端联调：VITE_WS_URL=ws://127.0.0.1:2568');
console.log('静态资源：先 npm run mock:pack，再打开 http://127.0.0.1:8080/client/');
