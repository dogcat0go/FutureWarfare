/** CDN Mock 监听端口。 */
export const CDN_PORT = 8080;

/** 独立 Mock 网关端口，给客户端联调用。 */
export const MOCK_WS_PORT = 2568;

/** 弱网/断线注入代理端口，背后转发真实对局服。 */
export const PROXY_WS_PORT = 2569;

/** 真实对局服默认端口。 */
export const GAME_WS_PORT = 2567;

/** 自动化测试专用端口，避免撞上本地正在玩的进程。 */
export const TEST_CDN_PORT = 18080;
export const TEST_MOCK_WS_PORT = 12568;
export const TEST_PROXY_WS_PORT = 12569;
export const TEST_GAME_WS_PORT = 12567;
export const TEST_RECONNECT_GAME_PORT = 12577;
export const TEST_ABUSE_GAME_PORT = 12587;

export const TEST_TICKET_TTL_MS = 400;
export const TEST_IDLE_MS = 800;
export const TEST_PRODUCE_COOLDOWN_MS = 700;
export const TEST_IDLE_WAIT_MS = 1200;
export const TEST_EXPIRE_WAIT_MS = 600;

export const CDN_DIR = 'data/fw_cdn_mock';
export const CLIENT_BASE = '/client/';
export const VERSION_FILE = 'version.json';

export const ASSET_FETCH_RETRIES = 3;
export const ASSET_FETCH_TIMEOUT_MS = 8000;
export const ASSET_RETRY_GAP_MS = 200;

export const WS_MAX_PAYLOAD = 65536;
export const SEQ_HISTORY_LIMIT = 256;
export const PRODUCE_LOCK_TIMEOUT_MS = 4500;
export const PROXY_DELAY_MS = 3000;
export const RECONNECT_GAP_MS = 700;
export const SERVER_READY_TIMEOUT_MS = 15_000;
export const HEALTH_POLL_MS = 100;

export const RNG_SAMPLE_COUNT = 20_000;
export const RNG_FIXED_SEED = 42;
export const SPREAD_RAD = 0.02;
export const SPREAD_MEAN_TOLERANCE = 0.08;
export const HALF_SPLIT_TOLERANCE = 0.03;
export const SPAWN_JITTER = 4;
export const SPAWN_BASE_X = -33;

export const MOCK_TICK_HZ = 20;
export const MOCK_SNAPSHOT_HZ = 10;
export const MOCK_RECONNECT_MS = 20_000;
export const MOCK_START_RESOURCES = 200;
export const MOCK_PRODUCE_COST_INFANTRY = 30;
export const MOCK_PRODUCE_COST_TANK = 100;
export const MOCK_PRODUCE_COST_AIRCRAFT = 150;
export const MOCK_COOLDOWN_MS = 1500;
export const MOCK_TICKET_TTL_MS = 30_000;
export const MOCK_SNAPSHOT_MS = 200;

export const RANGE_PROBE_END = 15;
export const RANGE_ABORT_AFTER_BYTES = 32;
export const HTTP_OK = 200;
export const HTTP_REDIRECT = 302;
export const HTTP_PARTIAL = 206;
export const HTTP_NOT_FOUND = 404;
export const HTTP_UNAVAILABLE = 503;
export const HTTP_BAD_REQUEST = 400;
