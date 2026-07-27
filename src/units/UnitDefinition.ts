import type { WeaponSpec } from '../components/Combat';

import { DamageType } from '../combat/DamageTypes';

import type { Movement } from '../components/Movement';

import { createMovement } from '../components/Movement';

import type { UnitVisualProfile } from './UnitVisualProfile';

import type { UnitCategory, TargetDomain } from '../components/Unit';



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

  category: UnitCategory;

  targetDomain: TargetDomain;

  flightAltitude: number;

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

/**
 * 爆炸溅射半径（米）：溅射直径 = 2×坦克直径，坦克直径 = 2×unit.radius，
 * 故 explosionRadius = 坦克直径 = 2×unit.radius。
 */
export function explosionRadiusFromFootprint(unitRadius: number): number {
  return 2 * unitRadius;
}

export const UNIT_DEFINITIONS: Record<string, UnitDefinition> = {

  infantry: {

    id: 'infantry',

    displayName: '步兵',

    category: 'infantry',

    targetDomain: 'ground',

    flightAltitude: 0,

    movement: {

      maxSpeed: 5,

      maxAcceleration: 18,

      maxAngularSpeed: 4,

      maxAngularAcceleration: 12,

      linearDamping: 0.88,

      angularDamping: 0.82,

    },

    health: 80,

    armor: 5,

    radius: 0.4,

    mass: 70,

    weapon: {

      id: 'rifle',

      name: '突击步枪',

      damage: 10,

      damageType: DamageType.Kinetic,

      fireRate: 0.55,

      range: 55,

      spread: 0.02,

      armorPenetration: 0.15,

      projectileProfileId: 'infantry_bullet',

      canTargetGround: true,

      canTargetAir: false,

    },

    aggroRange: 30,

    visual: {

      meshKind: 'cylinder',

      heightScale: 0.35,

      widthScale: 1.0,

      color: [0.2, 0.85, 0.9],

    },

    color: [0.2, 0.85, 0.9],

  },

  tank: {

    id: 'tank',

    displayName: '坦克',

    category: 'tank',

    targetDomain: 'ground',

    flightAltitude: 0,

    movement: {

      maxSpeed: 2.8,

      maxAcceleration: 6,

      maxAngularSpeed: 1.8,

      maxAngularAcceleration: 5,

      linearDamping: 0.92,

      angularDamping: 0.88,

    },

    health: 320,

    armor: 45,

    radius: 0.85,

    mass: 280,

    weapon: {

      id: 'tank_cannon',

      name: '坦克炮',

      damage: 48,

      damageType: DamageType.Explosive,

      fireRate: 0.55,

      range: 58,

      spread: 0.012,

      armorPenetration: 0.35,

      projectileProfileId: 'tank_shell',

      explosionRadius: 1.7,

      canTargetGround: true,

      canTargetAir: false,

    },

    aggroRange: 52,

    visual: {

      meshKind: 'box',

      heightScale: 1.4,

      widthScale: 1.1,

      color: [0.25, 0.72, 0.35],

    },

    color: [0.25, 0.72, 0.35],

  },

  aircraft: {

    id: 'aircraft',

    displayName: '战机',

    category: 'aircraft',

    targetDomain: 'air',

    flightAltitude: 6,

    movement: {

      maxSpeed: 9,

      maxAcceleration: 14,

      maxAngularSpeed: 3.5,

      maxAngularAcceleration: 10,

      linearDamping: 0.9,

      angularDamping: 0.85,

    },

    health: 140,

    armor: 12,

    radius: 0.7,

    mass: 120,

    weapon: {

      id: 'em_wave',

      name: '电磁波',

      damage: 28,

      damageType: DamageType.Energy,

      fireRate: 1.2,

      range: 50,

      spread: 0.005,

      armorPenetration: 0.5,

      projectileProfileId: 'em_wave',

      canTargetGround: true,

      canTargetAir: true,

      damageMultipliers: {

        infantry: 0.35,

        tank: 1.6,

        building: 1.8,

        aircraft: 1.0,

      },

    },

    aggroRange: 48,

    visual: {

      meshKind: 'triangle',

      heightScale: 0.8,

      widthScale: 1.2,

      color: [0.92, 0.94, 0.98],

      visualAltitudeOffset: 5,

    },

    color: [0.92, 0.94, 0.98],

  },

  enemy_infantry: {

    id: 'enemy_infantry',

    displayName: '敌方步兵',

    category: 'infantry',

    targetDomain: 'ground',

    flightAltitude: 0,

    movement: {

      maxSpeed: 4.5,

      maxAcceleration: 15,

      maxAngularSpeed: 3.5,

      maxAngularAcceleration: 10,

      linearDamping: 0.88,

      angularDamping: 0.82,

    },

    health: 75,

    armor: 4,

    radius: 0.4,

    mass: 70,

    weapon: {

      id: 'rifle',

      name: '突击步枪',

      damage: 9,

      damageType: DamageType.Kinetic,

      fireRate: 0.5,

      range: 50,

      spread: 0.025,

      armorPenetration: 0.12,

      projectileProfileId: 'enemy_bullet',

      canTargetGround: true,

      canTargetAir: false,

    },

    aggroRange: 28,

    visual: {

      meshKind: 'cylinder',

      heightScale: 0.35,

      widthScale: 1.0,

      color: [0.9, 0.3, 0.25],

    },

    color: [0.9, 0.3, 0.25],

  },

  enemy_tank: {

    id: 'enemy_tank',

    displayName: '敌方坦克',

    category: 'tank',

    targetDomain: 'ground',

    flightAltitude: 0,

    movement: {

      maxSpeed: 2.6,

      maxAcceleration: 5.5,

      maxAngularSpeed: 1.6,

      maxAngularAcceleration: 4.5,

      linearDamping: 0.92,

      angularDamping: 0.88,

    },

    health: 300,

    armor: 42,

    radius: 0.85,

    mass: 280,

    weapon: {

      id: 'tank_cannon',

      name: '坦克炮',

      damage: 45,

      damageType: DamageType.Explosive,

      fireRate: 0.5,

      range: 56,

      spread: 0.015,

      armorPenetration: 0.3,

      projectileProfileId: 'tank_shell',

      explosionRadius: 1.7,

      canTargetGround: true,

      canTargetAir: false,

    },

    aggroRange: 50,

    visual: {

      meshKind: 'box',

      heightScale: 1.4,

      widthScale: 1.1,

      color: [0.82, 0.22, 0.18],

    },

    color: [0.82, 0.22, 0.18],

  },

  enemy_aircraft: {

    id: 'enemy_aircraft',

    displayName: '敌方战机',

    category: 'aircraft',

    targetDomain: 'air',

    flightAltitude: 6,

    movement: {

      maxSpeed: 8.5,

      maxAcceleration: 13,

      maxAngularSpeed: 3.2,

      maxAngularAcceleration: 9,

      linearDamping: 0.9,

      angularDamping: 0.85,

    },

    health: 130,

    armor: 10,

    radius: 0.7,

    mass: 120,

    weapon: {

      id: 'em_wave',

      name: '电磁波',

      damage: 26,

      damageType: DamageType.Energy,

      fireRate: 1.1,

      range: 48,

      spread: 0.006,

      armorPenetration: 0.45,

      projectileProfileId: 'em_wave',

      canTargetGround: true,

      canTargetAir: true,

      damageMultipliers: {

        infantry: 0.35,

        tank: 1.6,

        building: 1.8,

        aircraft: 1.0,

      },

    },

    aggroRange: 46,

    visual: {

      meshKind: 'triangle',

      heightScale: 0.8,

      widthScale: 1.2,

      color: [0.95, 0.75, 0.7],

      visualAltitudeOffset: 5,

    },

    color: [0.95, 0.75, 0.7],

  },

};



/** 胶囊半高 = radius × heightScale / 2，与占位胶囊、站立高度一致 */

export function unitCapsuleHalfHeight(radius: number, heightScale: number): number {

  return radius * heightScale * 0.5;

}



export function getUnitDefinition(id: string): UnitDefinition {

  const def = UNIT_DEFINITIONS[id];

  if (!def) throw new Error(`Unknown unit definition: ${id}`);

  return def;

}



export function movementFromProfile(profile: MovementProfile): Movement {

  return createMovement(profile);

}


