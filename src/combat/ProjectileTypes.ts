import type { Vec3 } from '../core/types';

/** 弹道运动类型 */
export enum TrajectoryType {
  /** 极高速直线曳光（视觉上几乎瞬达） */
  Hitscan = 'hitscan',
  /** 匀速直线飞行 */
  Linear = 'linear',
  /** 抛物线弹道（受重力/弧线影响） */
  Ballistic = 'ballistic',
}

/** 弹体外观形状 */
export enum ProjectileShape {
  /** 细长曳光弹 */
  Tracer = 'tracer',
  /** 标准步枪弹 */
  Bullet = 'bullet',
  /** 机枪重弹 */
  Slug = 'slug',
  /** 能量弹（预留） */
  Plasma = 'plasma',
  /** 坦克炮弹（球形） */
  Shell = 'shell',
  /** 电磁波/闪电 */
  Lightning = 'lightning',
}

/** 弹体落点/朝向策略（与 TrajectoryType 独立：轨迹形状 vs 是否追踪） */
export enum ProjectileDelivery {
  /** 发射时确定落点或初始弹道，飞行中不跟随目标 */
  FixedImpact = 'fixed_impact',
  /** 飞行中持续追踪目标实体（制导弹/无人机预留） */
  Homing = 'homing',
}

/** 弹体视觉与运动参数（与武器绑定，可被多兵种复用） */
export interface ProjectileProfile {
  id: string;
  displayName: string;
  trajectory: TrajectoryType;
  /** 落点策略：FixedImpact（坦克炮）或 Homing（制导预留） */
  delivery: ProjectileDelivery;
  shape: ProjectileShape;
  /** 飞行速度 (m/s) */
  speed: number;
  /** 抛物线重力 (m/s²)，仅 Ballistic 有效 */
  gravity: number;
  /** 弹体尺寸 (宽, 高, 长) */
  size: [number, number, number];
  color: [number, number, number];
  emissive: [number, number, number];
  /** 拖尾段数（0 = 无拖尾） */
  trailSegments: number;
  /** 拖尾每段存活时间 (ms) */
  trailLifetimeMs: number;
  /** 枪口高度 = 单位半径 × 该系数 */
  muzzleHeightFactor: number;
}

export interface TrajectorySample {
  position: Vec3;
  /** 是否已到达终点 */
  arrived: boolean;
  /** 当前飞行进度 0~1 */
  progress: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function flatDistance(a: Vec3, b: Vec3): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  return Math.sqrt(dx * dx + dz * dz);
}

function distance3D(a: Vec3, b: Vec3): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** 抛物线高度：在 originY 与 targetY 之间插入弧线顶点 */
function arcHeight(originY: number, targetY: number, flatDist: number, progress: number): number {
  const peak = Math.max(originY, targetY) + flatDist * 0.12;
  const base = lerp(originY, targetY, progress);
  const arch = 4 * progress * (1 - progress);
  return lerp(base, peak, arch * 0.65);
}

/**
 * 按弹道类型采样某一时刻的位置
 * @param minFlightTime 视觉最小飞行时间（RTS 俯视下便于看见弹道）
 */
export function sampleTrajectory(
  profile: ProjectileProfile,
  origin: Vec3,
  target: Vec3,
  elapsed: number,
  minFlightTime = 0,
): TrajectorySample {
  const totalDist = distance3D(origin, target);
  if (totalDist < 1e-4) {
    return { position: { ...target }, arrived: true, progress: 1 };
  }

  let flightTime = profile.trajectory === TrajectoryType.Hitscan
    ? Math.max(0.04, totalDist / profile.speed)
    : totalDist / profile.speed;

  if (minFlightTime > 0) {
    flightTime = Math.max(flightTime, minFlightTime);
  }

  const progress = Math.min(1, elapsed / flightTime);

  if (profile.trajectory === TrajectoryType.Ballistic) {
    const flatDist = flatDistance(origin, target);
    const x = lerp(origin.x, target.x, progress);
    const z = lerp(origin.z, target.z, progress);
    const y = arcHeight(origin.y, target.y, flatDist, progress);
    return {
      position: { x, y, z },
      arrived: progress >= 1,
      progress,
    };
  }

  // Hitscan / Linear：直线插值
  const position: Vec3 = {
    x: lerp(origin.x, target.x, progress),
    y: lerp(origin.y, target.y, progress),
    z: lerp(origin.z, target.z, progress),
  };

  return {
    position,
    arrived: progress >= 1,
    progress,
  };
}

/**
 * Homing 弹体：每帧朝当前目标位置推进（制导弹/无人机预留）
 */
export function advanceHoming(
  profile: ProjectileProfile,
  current: Vec3,
  target: Vec3,
  dt: number,
): TrajectorySample {
  const dx = target.x - current.x;
  const dy = target.y - current.y;
  const dz = target.z - current.z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

  if (dist < 0.25) {
    return { position: { ...target }, arrived: true, progress: 1 };
  }

  const step = Math.min(dist, profile.speed * dt);
  const inv = step / dist;
  const position: Vec3 = {
    x: current.x + dx * inv,
    y: current.y + dy * inv,
    z: current.z + dz * inv,
  };

  return {
    position,
    arrived: step >= dist - 0.05,
    progress: 0,
  };
}

/** 对射击方向施加随机散布（弧度） */
export function applySpread(
  direction: Vec3,
  spreadRad: number,
): Vec3 {
  if (spreadRad <= 0) {
    const len = Math.sqrt(direction.x ** 2 + direction.y ** 2 + direction.z ** 2) || 1;
    return { x: direction.x / len, y: direction.y / len, z: direction.z / len };
  }

  const yaw = Math.atan2(direction.x, direction.z);
  const pitch = Math.atan2(
    direction.y,
    Math.sqrt(direction.x ** 2 + direction.z ** 2),
  );
  const spreadYaw = yaw + (Math.random() - 0.5) * spreadRad * 2;
  const spreadPitch = pitch + (Math.random() - 0.5) * spreadRad * 2;
  const cosP = Math.cos(spreadPitch);
  return {
    x: Math.sin(spreadYaw) * cosP,
    y: Math.sin(spreadPitch),
    z: Math.cos(spreadYaw) * cosP,
  };
}

export function muzzleOffset(unitRadius: number, profile: ProjectileProfile): number {
  return unitRadius * profile.muzzleHeightFactor;
}
