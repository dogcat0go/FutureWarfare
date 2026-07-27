import {

  ProjectileShape,

  TrajectoryType,

  ProjectileDelivery,

  type ProjectileProfile,

} from './ProjectileTypes';



/** 全局弹体配置表：武器通过 projectileProfileId 引用 */

export const PROJECTILE_PROFILES: Record<string, ProjectileProfile> = {

  infantry_bullet: {

    id: 'infantry_bullet',

    displayName: '步枪弹',

    trajectory: TrajectoryType.Linear,

    delivery: ProjectileDelivery.FixedImpact,

    shape: ProjectileShape.Shell,

    speed: 95,

    gravity: 0,

    size: [0.18, 0.18, 0.18],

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

    shape: ProjectileShape.Shell,

    speed: 90,

    gravity: 0,

    size: [0.18, 0.18, 0.18],

    color: [1, 1, 1],

    emissive: [0.95, 0.95, 1],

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



export const DEFAULT_PROJECTILE_PROFILE_ID = 'infantry_bullet';


