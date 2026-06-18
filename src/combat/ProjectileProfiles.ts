import {
  ProjectileShape,
  TrajectoryType,
  type ProjectileProfile,
} from './ProjectileTypes';

/** 全局弹体配置表：武器通过 projectileProfileId 引用 */
export const PROJECTILE_PROFILES: Record<string, ProjectileProfile> = {
  rifle_tracer: {
    id: 'rifle_tracer',
    displayName: '步枪曳光弹',
    trajectory: TrajectoryType.Hitscan,
    shape: ProjectileShape.Tracer,
    speed: 480,
    gravity: 0,
    size: [0.04, 0.04, 0.28],
    color: [1, 0.92, 0.55],
    emissive: [0.9, 0.65, 0.15],
    trailSegments: 4,
    trailLifetimeMs: 80,
    muzzleHeightFactor: 2.2,
  },
  smg_bullet: {
    id: 'smg_bullet',
    displayName: '冲锋枪弹',
    trajectory: TrajectoryType.Linear,
    shape: ProjectileShape.Bullet,
    speed: 360,
    gravity: 0,
    size: [0.035, 0.035, 0.12],
    color: [0.75, 0.95, 0.65],
    emissive: [0.2, 0.55, 0.15],
    trailSegments: 2,
    trailLifetimeMs: 50,
    muzzleHeightFactor: 2.0,
  },
  lmg_slug: {
    id: 'lmg_slug',
    displayName: '机枪重弹',
    trajectory: TrajectoryType.Ballistic,
    shape: ProjectileShape.Slug,
    speed: 180,
    gravity: 12,
    size: [0.07, 0.07, 0.35],
    color: [1, 0.55, 0.2],
    emissive: [0.6, 0.25, 0.05],
    trailSegments: 6,
    trailLifetimeMs: 120,
    muzzleHeightFactor: 2.4,
  },
  enemy_tracer: {
    id: 'enemy_tracer',
    displayName: '敌方曳光弹',
    trajectory: TrajectoryType.Linear,
    shape: ProjectileShape.Tracer,
    speed: 400,
    gravity: 0,
    size: [0.04, 0.04, 0.24],
    color: [1, 0.45, 0.35],
    emissive: [0.7, 0.15, 0.1],
    trailSegments: 3,
    trailLifetimeMs: 70,
    muzzleHeightFactor: 2.2,
  },
};

export function getProjectileProfile(id: string): ProjectileProfile {
  const profile = PROJECTILE_PROFILES[id];
  if (!profile) throw new Error(`Unknown projectile profile: ${id}`);
  return profile;
}

export const DEFAULT_PROJECTILE_PROFILE_ID = 'rifle_tracer';
