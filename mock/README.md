# 本地 Mock 测试环境

本仓库是 HTML5 + JSON/WebSocket 的 1v1 RTS，协议字段见 `packages/sim/src/protocol.ts`。这套环境按页游常见的三层拆开：CDN 静态资源、协议网关、玩法与容错用例。开发默认流程 `npm run dev` 不受影响。

## 1. CDN 静态资源

打包线上同构目录到 `data/fw_cdn_mock/`：

```
data/fw_cdn_mock/
  version.json
  client/            # index.html 与打包后的 JS
  models/            # 客户端当前使用的模型路径
  assets/config/     # 单位、建筑、弹道、生产配置表
  assets/models/
```

```bash
npm run mock:pack
npm run mock:cdn
```

浏览器打开 http://127.0.0.1:8080/client/ 。页面会先拉 `/version.json`，再按 SHA-256 与大小校验清单内文件。开发服对未知路径回 HTML，或没有这份清单时跳过校验。Mock 打包默认把客户端连到 `ws://127.0.0.1:2568`，也可用 `?ws=ws://127.0.0.1:2567` 改连真实对局服。

异常注入：改 `mock/config/cdn-faults.json`，或对运行中的服务 `POST /__mock/cdn`。

```json
{
  "block": ["/assets/config/units.json"],
  "status": { "/assets/config/units.json": 503 },
  "delayMs": {},
  "rangeAbort": [],
  "corrupt": []
}
```

- `block` / `status`：指定路径返回 503 或其他状态码
- `rangeAbort`：响应写到一半断开，模拟 Range 断流
- `corrupt`：翻转文件首字节，客户端哈希校验应失败并停在大厅提示

也可用 `mock/nginx.conf` 做同等静态映射（需本机 Nginx，root 改成实际目录）。

## 2. 协议与网关 Mock

本项目没有 `.proto`，上下行是 JSON 文本帧。Mock 网关按现有 `join` / `command` / `ping` 回 `welcome` / `ack` / `snapshot`。

```bash
npm run mock:gateway
```

开发客户端：

```bash
VITE_WS_URL=ws://127.0.0.1:2568 npm run dev:client
```

打包页也可以直接打开 `http://127.0.0.1:8080/client/?ws=ws://127.0.0.1:2568`。

`mock/config/gateway.json` 的 `mode` 可切换：

| mode | 行为 |
|------|------|
| ok | 按内存快照扣资源、加单位 |
| insufficient | 回「资源不足」 |
| invalid | 回「道具 ID 非法」 |
| cooldown | 回「冷却中」 |
| old_version | 进房时 reject「版本过旧」 |
| duplicate | 回「重复请求」 |

运行中也可 `POST http://127.0.0.1:2568/__mock/gateway`，body `{"mode":"insufficient"}`。

弱网代理（背后仍是真实对局服）：

```bash
npm run dev:server
npm run mock:proxy
```

客户端改连 `ws://127.0.0.1:2569`。规则在 `mock/config/proxy.json`：`delayMs`、`dropNext`、`disconnectAfter`（如 `produce`）、`mutate`（覆盖上行 command 字段）。

一次拉起 CDN + Mock 网关：

```bash
npm run mock:pack
npm run mock
```

## 3. 自动化用例

```bash
npm run mock:test
```

覆盖：

1. 热更与资源完整性：清单哈希、Range 206、配置表 503、改字节不改清单
2. 散布与生产落点：固定种子与即时种子各抽样，校验可复现与落点范围
3. 防篡改与重放：非法兵种、移动敌方单位、同一 `seq` 重放、资源不足；Mock 网关错误码
4. 弱网与重连：代理延迟 3000ms、断线后用原凭证拉快照、重连后重放同一 `seq`
5. 协议破解版客户端：不用官方页面，脚本直连对局服。无票、过期票、同一账号双开、只发心跳不操作、冷却未到就生产，都应被服务端拒绝

真实对局服进房需要 `POST /ticket` 领取的短时凭证。每个座位记录已处理的 `seq`，重复请求直接拒绝。生产有服务端冷却。客户端生产按钮在收到对应 ack 前锁定，超时后解锁。
