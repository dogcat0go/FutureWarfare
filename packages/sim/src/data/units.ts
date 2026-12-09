import { DamageType, type MovementProfile, type WeaponSpec } from '../components';
import type { TargetDomain, UnitCategory } from '../components';

export interface UnitDefinition {
  id: string;
  displayName: string;
  category: UnitCategory;
  targetDomain: TargetDomain;
  flightAltitude: number;
  heightScale: number;
  movement: MovementProfile;
  health: number;
  armor: number;
  radius: number;
  mass: number;
  weapon: WeaponSpec;
  aggroRange: number;
}

const infantryMove: MovementProfile = {
  maxSpeed: 5, maxAcceleration: 18, maxAngularSpeed: 4, maxAngularAcceleration: 12,
  linearDamping: 0.88, angularDamping: 0.82, maxClimbSlope: 0.35,
};
const enemyInfantryMove: MovementProfile = {
  maxSpeed: 4.5, maxAcceleration: 15, maxAngularSpeed: 3.5, maxAngularAcceleration: 10,
  linearDamping: 0.88, angularDamping: 0.82, maxClimbSlope: 0.35,
};
const tankMove: MovementProfile = {
  maxSpeed: 2.8, maxAcceleration: 6, maxAngularSpeed: 1.8, maxAngularAcceleration: 5,
  linearDamping: 0.92, angularDamping: 0.88, maxClimbSlope: 0.12,
};
const enemyTankMove: MovementProfile = {
  maxSpeed: 2.6, maxAcceleration: 5.5, maxAngularSpeed: 1.6, maxAngularAcceleration: 4.5,
  linearDamping: 0.92, angularDamping: 0.88, maxClimbSlope: 0.12,
};
const heliMove: MovementProfile = {
  maxSpeed: 6.5, maxAcceleration: 10, maxAngularSpeed: 2.4, maxAngularAcceleration: 7,
  linearDamping: 0.9, angularDamping: 0.86, maxClimbSlope: 99,
};
const enemyHeliMove: MovementProfile = {
  maxSpeed: 6, maxAcceleration: 9, maxAngularSpeed: 2.2, maxAngularAcceleration: 6,
  linearDamping: 0.9, angularDamping: 0.86, maxClimbSlope: 99,
};
const airMove: MovementProfile = {
  maxSpeed: 9, maxAcceleration: 14, maxAngularSpeed: 3.5, maxAngularAcceleration: 10,
  linearDamping: 0.9, angularDamping: 0.85, maxClimbSlope: 99,
};
const enemyAirMove: MovementProfile = {
  maxSpeed: 8.5, maxAcceleration: 13, maxAngularSpeed: 3.2, maxAngularAcceleration: 9,
  linearDamping: 0.9, angularDamping: 0.85, maxClimbSlope: 99,
};
const bomberMove: MovementProfile = {
  maxSpeed: 4.2, maxAcceleration: 5, maxAngularSpeed: 1.4, maxAngularAcceleration: 4,
  linearDamping: 0.92, angularDamping: 0.88, maxClimbSlope: 99,
};
const enemyBomberMove: MovementProfile = {
  maxSpeed: 3.8, maxAcceleration: 4.5, maxAngularSpeed: 1.2, maxAngularAcceleration: 3.5,
  linearDamping: 0.92, angularDamping: 0.88, maxClimbSlope: 99,
};

const emMultipliers = { infantry: 0.35, tank: 1.6, building: 1.8, aircraft: 1.0 };

export const UNIT_DEFINITIONS: Record<string, UnitDefinition> = {
  infantry: {
    id: 'infantry', displayName: '步兵', category: 'infantry', targetDomain: 'ground',
    flightAltitude: 0, heightScale: 0.35, movement: infantryMove,
    health: 80, armor: 5, radius: 0.4, mass: 70, aggroRange: 30,
    weapon: {
      id: 'rifle', name: '突击步枪', damage: 10, damageType: DamageType.Kinetic,
      fireRate: 0.55, range: 55, spread: 0.02, armorPenetration: 0.15,
      projectileProfileId: 'infantry_bullet', canTargetGround: true, canTargetAir: false,
    },
  },
  tank: {
    id: 'tank', displayName: '坦克', category: 'tank', targetDomain: 'ground',
    flightAltitude: 0, heightScale: 1.4, movement: tankMove,
    health: 320, armor: 45, radius: 0.85, mass: 280, aggroRange: 52,
    weapon: {
      id: 'tank_cannon', name: '坦克炮', damage: 48, damageType: DamageType.Explosive,
      fireRate: 0.55, range: 58, spread: 0.012, armorPenetration: 0.35,
      projectileProfileId: 'tank_shell', explosionRadius: 1.7,
      canTargetGround: true, canTargetAir: false,
    },
  },
  helicopter: {
    id: 'helicopter', displayName: '武装直升机', category: 'aircraft', targetDomain: 'air',
    flightAltitude: 3.2, heightScale: 0.7, movement: heliMove,
    health: 200, armor: 16, radius: 0.95, mass: 180, aggroRange: 40,
    weapon: {
      id: 'heli_rocket', name: '火箭巢', damage: 26, damageType: DamageType.Explosive,
      fireRate: 0.7, range: 42, spread: 0.03, armorPenetration: 0.2,
      projectileProfileId: 'tank_shell', explosionRadius: 1.2,
      canTargetGround: true, canTargetAir: false,
    },
  },
  aircraft: {
    id: 'aircraft', displayName: '高空战机', category: 'aircraft', targetDomain: 'air',
    flightAltitude: 7, heightScale: 0.8, movement: airMove,
    health: 140, armor: 12, radius: 0.7, mass: 120, aggroRange: 48,
    weapon: {
      id: 'em_wave', name: '电磁波', damage: 28, damageType: DamageType.Energy,
      fireRate: 1.2, range: 50, spread: 0.005, armorPenetration: 0.5,
      projectileProfileId: 'em_wave', canTargetGround: true, canTargetAir: true,
      damageMultipliers: emMultipliers,
    },
  },
  enemy_infantry: {
    id: 'enemy_infantry', displayName: '敌方步兵', category: 'infantry', targetDomain: 'ground',
    flightAltitude: 0, heightScale: 0.35, movement: enemyInfantryMove,
    health: 75, armor: 4, radius: 0.4, mass: 70, aggroRange: 28,
    weapon: {
      id: 'rifle', name: '突击步枪', damage: 9, damageType: DamageType.Kinetic,
      fireRate: 0.5, range: 50, spread: 0.025, armorPenetration: 0.12,
      projectileProfileId: 'enemy_bullet', canTargetGround: true, canTargetAir: false,
    },
  },
  enemy_tank: {
    id: 'enemy_tank', displayName: '敌方坦克', category: 'tank', targetDomain: 'ground',
    flightAltitude: 0, heightScale: 1.4, movement: enemyTankMove,
    health: 300, armor: 42, radius: 0.85, mass: 280, aggroRange: 50,
    weapon: {
      id: 'tank_cannon', name: '坦克炮', damage: 45, damageType: DamageType.Explosive,
      fireRate: 0.5, range: 56, spread: 0.015, armorPenetration: 0.3,
      projectileProfileId: 'tank_shell', explosionRadius: 1.7,
      canTargetGround: true, canTargetAir: false,
    },
  },
  bomber: {
    id: 'bomber', displayName: '高空轰炸机', category: 'aircraft', targetDomain: 'air',
    flightAltitude: 8, heightScale: 1.15, movement: bomberMove,
    health: 280, armor: 18, radius: 1.7, mass: 420, aggroRange: 36,
    weapon: {
      id: 'bomb_bay', name: '航空炸弹', damage: 70, damageType: DamageType.Explosive,
      fireRate: 0.28, range: 46, spread: 0.02, armorPenetration: 0.25,
      projectileProfileId: 'tank_shell', explosionRadius: 3,
      canTargetGround: true, canTargetAir: false,
      damageMultipliers: { infantry: 1.3, tank: 1.1, building: 1.6, aircraft: 0.2 },
    },
  },
  enemy_helicopter: {
    id: 'enemy_helicopter', displayName: '敌方武装直升机', category: 'aircraft', targetDomain: 'air',
    flightAltitude: 3.2, heightScale: 0.7, movement: enemyHeliMove,
    health: 180, armor: 14, radius: 0.95, mass: 180, aggroRange: 38,
    weapon: {
      id: 'heli_rocket', name: '火箭巢', damage: 24, damageType: DamageType.Explosive,
      fireRate: 0.65, range: 40, spread: 0.035, armorPenetration: 0.18,
      projectileProfileId: 'tank_shell', explosionRadius: 1.2,
      canTargetGround: true, canTargetAir: false,
    },
  },
  enemy_aircraft: {
    id: 'enemy_aircraft', displayName: '敌方高空战机', category: 'aircraft', targetDomain: 'air',
    flightAltitude: 7, heightScale: 0.8, movement: enemyAirMove,
    health: 130, armor: 10, radius: 0.7, mass: 120, aggroRange: 46,
    weapon: {
      id: 'em_wave', name: '电磁波', damage: 26, damageType: DamageType.Energy,
      fireRate: 1.1, range: 48, spread: 0.006, armorPenetration: 0.45,
      projectileProfileId: 'em_wave', canTargetGround: true, canTargetAir: true,
      damageMultipliers: emMultipliers,
    },
  },
  enemy_bomber: {
    id: 'enemy_bomber', displayName: '敌方高空轰炸机', category: 'aircraft', targetDomain: 'air',
    flightAltitude: 8, heightScale: 1.15, movement: enemyBomberMove,
    health: 250, armor: 16, radius: 1.7, mass: 420, aggroRange: 34,
    weapon: {
      id: 'bomb_bay', name: '航空炸弹', damage: 64, damageType: DamageType.Explosive,
      fireRate: 0.25, range: 44, spread: 0.025, armorPenetration: 0.22,
      projectileProfileId: 'tank_shell', explosionRadius: 3,
      canTargetGround: true, canTargetAir: false,
      damageMultipliers: { infantry: 1.3, tank: 1.1, building: 1.6, aircraft: 0.2 },
    },
  },
};

export function getUnitDefinition(id: string): UnitDefinition {
  const def = UNIT_DEFINITIONS[id];
  if (!def) throw new Error(`Unknown unit definition: ${id}`);
  return def;
}

export function unitCapsuleHalfHeight(radius: number, heightScale: number): number {
  return radius * heightScale * 0.5;
}

export function definitionIdForProduction(kind: string, enemy: boolean): string {
  const playerId = kind === 'fighter' || kind === 'aircraft' ? 'aircraft'
    : kind === 'helicopter' ? 'helicopter'
    : kind === 'bomber' ? 'bomber'
    : kind;
  if (!enemy) return playerId;
  return `enemy_${playerId}`;
}
