import type { WeaponSpec } from '../components/Combat';
import { DamageType } from '../combat/DamageTypes';
import type { Movement } from '../components/Movement';
import { createMovement } from '../components/Movement';
import type { UnitVisualProfile } from './UnitVisualProfile';

/** 兵种运动参数 */
export interface MovementProfile {
  maxSpeed: number;
  maxAcceleration: number;
  maxAngularSpeed: number;
  maxAngularAcceleration: number;
  linearDamping: number;
  angularDamping: number;
}

/** 兵种完整定义 */
export interface UnitDefinition {
  id: string;
  displayName: string;
  movement: MovementProfile;
  health: number;
  armor: number;
  radius: number;
  mass: number;
  weapon: WeaponSpec;
  aggroRange: number;
  /** 视觉/建模配置 */
  visual: UnitVisualProfile;
  /** @deprecated 使用 visual.color */
  color: [number, number, number];
}

export const UNIT_DEFINITIONS: Record<string, UnitDefinition> = {
  infantry: {
    id: 'infantry',
    displayName: '步兵',
    movement: {
      maxSpeed: 5,
      maxAcceleration: 18,
      maxAngularSpeed: 4,
      maxAngularAcceleration: 12,
      linearDamping: 0.88,
      angularDamping: 0.82,
    },
    health: 100,
    armor: 10,
    radius: 0.4,
    mass: 70,
    weapon: {
      id: 'rifle',
      name: '突击步枪',
      damage: 22,
      damageType: DamageType.Kinetic,
      fireRate: 6,
      range: 80,
      spread: 0.02,
      armorPenetration: 0.25,
      projectileProfileId: 'rifle_tracer',
    },
    aggroRange: 30,
    visual: {
      meshKind: 'capsule',
      heightScale: 3.2,
      widthScale: 0.55,
      color: [0.2, 0.55, 0.85],
      modelPath: '/models/Swat.glb',
      modelScale: 0.88,
      fpsModelScale: 0.15,
      rtsModelScale: 1,
      modelYawOffset: Math.PI,
    },
    color: [0.2, 0.55, 0.85],
  },
  heavy_infantry: {
    id: 'heavy_infantry',
    displayName: '重装步兵',
    movement: {
      maxSpeed: 3.2,
      maxAcceleration: 10,
      maxAngularSpeed: 2.5,
      maxAngularAcceleration: 8,
      linearDamping: 0.9,
      angularDamping: 0.88,
    },
    health: 180,
    armor: 35,
    radius: 0.55,
    mass: 110,
    weapon: {
      id: 'lmg',
      name: '轻机枪',
      damage: 18,
      damageType: DamageType.Kinetic,
      fireRate: 8,
      range: 70,
      spread: 0.04,
      armorPenetration: 0.15,
      projectileProfileId: 'lmg_slug',
    },
    aggroRange: 25,
    visual: {
      meshKind: 'capsule',
      heightScale: 3.0,
      widthScale: 0.75,
      color: [0.35, 0.4, 0.5],
      modelPath: '/models/Astronaut.glb',
      modelScale: 0.95,
      fpsModelScale: 0.18,
      rtsModelScale: 1,
      modelYawOffset: -Math.PI,
    },
    color: [0.35, 0.4, 0.5],
  },
  scout: {
    id: 'scout',
    displayName: '侦察兵',
    movement: {
      maxSpeed: 7.5,
      maxAcceleration: 22,
      maxAngularSpeed: 5.5,
      maxAngularAcceleration: 15,
      linearDamping: 0.85,
      angularDamping: 0.78,
    },
    health: 70,
    armor: 5,
    radius: 0.35,
    mass: 55,
    weapon: {
      id: 'smg',
      name: '冲锋枪',
      damage: 14,
      damageType: DamageType.Kinetic,
      fireRate: 10,
      range: 45,
      spread: 0.05,
      armorPenetration: 0.1,
      projectileProfileId: 'smg_bullet',
    },
    aggroRange: 35,
    visual: {
      meshKind: 'capsule',
      heightScale: 2.6,
      widthScale: 0.48,
      color: [0.3, 0.75, 0.45],
      modelPath: '/models/Swat.glb',
      modelScale: 0.9,
      fpsModelScale: 0.15,
      rtsModelScale: 1,
      modelYawOffset: Math.PI,
    },
    color: [0.3, 0.75, 0.45],
  },
  enemy_soldier: {
    id: 'enemy_soldier',
    displayName: '敌方士兵',
    movement: {
      maxSpeed: 4.5,
      maxAcceleration: 15,
      maxAngularSpeed: 3.5,
      maxAngularAcceleration: 10,
      linearDamping: 0.88,
      angularDamping: 0.82,
    },
    health: 90,
    armor: 8,
    radius: 0.4,
    mass: 70,
    weapon: {
      id: 'rifle',
      name: '突击步枪',
      damage: 20,
      damageType: DamageType.Kinetic,
      fireRate: 5,
      range: 75,
      spread: 0.025,
      armorPenetration: 0.2,
      projectileProfileId: 'enemy_tracer',
    },
    aggroRange: 28,
    visual: {
      meshKind: 'capsule',
      heightScale: 3.2,
      widthScale: 0.55,
      color: [0.85, 0.25, 0.2],
      // modelPath: '/models/Astronaut.glb',
      // modelScale: 0.92,
      // fpsModelScale: 0.18,
      // rtsModelScale: 0.2,
      // modelYawOffset: Math.PI,
    },
    color: [0.85, 0.25, 0.2],
  },
};

export function getUnitDefinition(id: string): UnitDefinition {
  const def = UNIT_DEFINITIONS[id];
  if (!def) throw new Error(`Unknown unit definition: ${id}`);
  return def;
}

export function movementFromProfile(profile: MovementProfile): Movement {
  return createMovement(profile);
}
