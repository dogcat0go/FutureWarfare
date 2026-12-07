/** 默认模拟频率。服务器可用 TICK_HZ 覆盖，但 dt 必须固定。 */
export const DEFAULT_TICK_HZ = 20;

/** 非榴弹的最短飞行时间（秒）。玩法规格，不是渲染常数。 */
export const MIN_FLIGHT_TIME_SEC = 0.35;

/** 炮弹（Shell）最短飞行时间，让抛物线在俯视下可读，同时推迟伤害。 */
export const MIN_SHELL_FLIGHT_TIME_SEC = 0.85;

/** 客户端相对服务器渲染时间的插值延迟。 */
export const INTERP_DELAY_MS = 100;

/** 直射命中半径 = 目标碰撞半径 + 这一小段，盖住静止目标的散布，盖不住明显走位。 */
export const DIRECT_HIT_PADDING = 0.35;

export const INITIAL_RESOURCES = 200;
export const RESOURCE_INCOME_PER_SEC = 8;
export const MAX_UNITS_PER_FACTION = 60;
export const MOVE_LIMIT = 160;
/** 每个座位每秒最多接受的指令数。一条群组移动只算一次。 */
export const COMMANDS_PER_SEC = 20;
export const COMMAND_MEMORY = 96;

export const PRODUCTION_COSTS = {
  tank: 100,
  infantry: 30,
  aircraft: 150,
} as const;

export type ProductionKind = keyof typeof PRODUCTION_COSTS;

export const TERRAIN_SCALE = 0.04;
