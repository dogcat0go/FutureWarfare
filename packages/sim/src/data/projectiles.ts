import type { Vec3 } from '../math';
import { sampleTerrainHeight } from '../terrain';

export enum TrajectoryType {
  Hitscan = 'hitscan',
  Linear = 'linear',
  Ballistic = 'ballistic',
}

export enum ProjectileShape {
  Tracer = 'tracer',
  Bullet = 'bullet',
  Slug = 'slug',
  Plasma = 'plasma',
  Shell = 'shell',
  Lightning = 'lightning',
}

export enum ProjectileDelivery {
  FixedImpact = 'fixed_impact',
  Homing = 'homing',
}

export interface ProjectileProfile {
  id: string;
  displayName: string;
  trajectory: TrajectoryType;
  delivery: ProjectileDelivery;
  shape: ProjectileShape;
  speed: number;
  gravity: number;
  size: [number, number, number];
  color: [number, number, number];
  emissive: [number, number, number];
  trailSegments: number;
  trailLifetimeMs: number;
  muzzleHeightFactor: number;
}

export const PROJECTILE_PROFILES: Record<string, ProjectileProfile> = {
  infantry_bullet: {
    id: 'infantry_bullet',
    displayName: '步枪弹',
    trajectory: TrajectoryType.Linear,
    delivery: ProjectileDelivery.FixedImpact,
    shape: ProjectileShape.Bullet,
    speed: 95,
    gravity: 0,
    size: [0.06, 0.06, 0.22],
    color: [1, 1, 1],
    emissive: [0.95, 0.95, 1],
    trailSegments: 0,
    trailLifetimeMs: 0,
    muzzleHeightFactor: 1.6,
  },
  enemy_bullet: {
    id: 'enemy_bullet',
    displayName: '敌方步枪弹',
    trajectory: TrajectoryType.Linear,
    delivery: ProjectileDelivery.FixedImpact,
    shape: ProjectileShape.Bullet,
    speed: 90,
    gravity: 0,
    size: [0.06, 0.06, 0.22],
    color: [1, 0.95, 0.9],
    emissive: [1, 0.85, 0.75],
    trailSegments: 0,
    trailLifetimeMs: 0,
    muzzleHeightFactor: 1.6,
  },
  tank_shell: {
    id: 'tank_shell',
    displayName: '坦克炮弹',
    trajectory: TrajectoryType.Ballistic,
    delivery: ProjectileDelivery.FixedImpact,
    shape: ProjectileShape.Shell,
    speed: 26,
    gravity: 10,
    size: [0.18, 0.18, 0.18],
    color: [1, 0.88, 0.25],
    emissive: [0.95, 0.75, 0.1],
    trailSegments: 0,
    trailLifetimeMs: 0,
    muzzleHeightFactor: 1.6,
  },
  aa_shell: {
    id: 'aa_shell',
    displayName: '防空炮弹',
    trajectory: TrajectoryType.Linear,
    delivery: ProjectileDelivery.FixedImpact,
    shape: ProjectileShape.Tracer,
    speed: 420,
    gravity: 0,
    size: [0.05, 0.05, 0.22],
    color: [1, 0.85, 0.35],
    emissive: [0.8, 0.5, 0.1],
    trailSegments: 3,
    trailLifetimeMs: 60,
    muzzleHeightFactor: 1.8,
  },
  em_wave: {
    id: 'em_wave',
    displayName: '电磁波',
    trajectory: TrajectoryType.Hitscan,
    delivery: ProjectileDelivery.FixedImpact,
    shape: ProjectileShape.Lightning,
    speed: 900,
    gravity: 0,
    size: [0.08, 0.08, 0.5],
    color: [0.35, 0.65, 1],
    emissive: [0.25, 0.55, 1],
    trailSegments: 5,
    trailLifetimeMs: 120,
    muzzleHeightFactor: 1.2,
  },
};

export function getProjectileProfile(id: string): ProjectileProfile {
  const profile = PROJECTILE_PROFILES[id];
  if (!profile) throw new Error(`Unknown projectile profile: ${id}`);
  return profile;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function arcHeight(originY: number, targetY: number, flatDist: number, progress: number): number {
  const peak = Math.max(originY, targetY) + flatDist * 0.12;
  const base = lerp(originY, targetY, progress);
  const arch = 4 * progress * (1 - progress);
  return lerp(base, peak, arch * 0.65);
}

/** 按 0~1 进度采样。飞行时长由 impactTick 决定，这里不再套最小飞行时间。 */
export function sampleTrajectoryFraction(
  profile: ProjectileProfile,
  origin: Vec3,
  target: Vec3,
  fraction: number,
): Vec3 {
  const t = Math.max(0, Math.min(1, fraction));
  if (profile.trajectory === TrajectoryType.Ballistic) {
    const flatDist = Math.hypot(target.x - origin.x, target.z - origin.z);
    return {
      x: lerp(origin.x, target.x, t),
      y: arcHeight(origin.y, target.y, flatDist, t),
      z: lerp(origin.z, target.z, t),
    };
  }
  return {
    x: lerp(origin.x, target.x, t),
    y: lerp(origin.y, target.y, t),
    z: lerp(origin.z, target.z, t),
  };
}

function groundAt(x: number, z: number): Vec3 {
  return { x, y: sampleTerrainHeight(x, z), z };
}

/** 弹道中间点是否还在地表之上。终点本身贴地，不参与这次检查。 */
function arcClearsTerrain(profile: ProjectileProfile, origin: Vec3, end: Vec3): boolean {
  for (let i = 1; i < 16; i++) {
    const point = sampleTrajectoryFraction(profile, origin, end, i / 16);
    if (point.y < sampleTerrainHeight(point.x, point.z) - 0.05) return false;
  }
  return true;
}

/**
 * 把瞄准点收到地形上。
 * 炮弹沿抛物线落到瞄准的水平位置；如果中途埋进山坡，就停在还能飞过的最远落点。
 * 直线和 hitscan 若先撞上地面，落点改到交点，否则仍是原瞄准点。
 */
export function landOnTerrain(profile: ProjectileProfile, origin: Vec3, aim: Vec3): Vec3 {
  if (profile.trajectory !== TrajectoryType.Ballistic) {
    const steps = 32;
    let previous = origin;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const point = {
        x: origin.x + (aim.x - origin.x) * t,
        y: origin.y + (aim.y - origin.y) * t,
        z: origin.z + (aim.z - origin.z) * t,
      };
      const ground = sampleTerrainHeight(point.x, point.z);
      if (point.y <= ground) {
        const prevGround = sampleTerrainHeight(previous.x, previous.z);
        const above = previous.y - prevGround;
        const below = ground - point.y;
        const denom = above + below;
        const u = denom > 1e-6 ? above / denom : 1;
        const x = previous.x + (point.x - previous.x) * u;
        const z = previous.z + (point.z - previous.z) * u;
        return groundAt(x, z);
      }
      previous = point;
    }
    return aim;
  }

  const dx = aim.x - origin.x;
  const dz = aim.z - origin.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.25) return groundAt(aim.x, aim.z);
  const yaw = Math.atan2(dx, dz);
  const at = (distance: number) => groundAt(
    origin.x + Math.sin(yaw) * distance,
    origin.z + Math.cos(yaw) * distance,
  );
  let best = at(0.25);
  if (!arcClearsTerrain(profile, origin, best)) return best;
  let lo = 0.25;
  let hi = dist;
  for (let n = 0; n < 10; n++) {
    const mid = (lo + hi) / 2;
    const end = at(mid);
    if (arcClearsTerrain(profile, origin, end)) {
      best = end;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return best;
}
