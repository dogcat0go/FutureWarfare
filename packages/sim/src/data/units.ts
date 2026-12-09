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
  linearDamping: 0.88, angularDamping: 0.82,
};
const enemyInfantryMove: MovementProfile = {
  maxSpeed: 4.5, maxAcceleration: 15, maxAngularSpeed: 3.5, maxAngularAcceleration: 10,
  linearDamping: 0.88, angularDamping: 0.82,
};
const tankMove: MovementProfile = {
  maxSpeed: 2.8, maxAcceleration: 6, maxAngularSpeed: 1.8, maxAngularAcceleration: 5,
  linearDamping: 0.92, angularDamping: 0.88,
};
const enemyTankMove: MovementProfile = {
  maxSpeed: 2.6, maxAcceleration: 5.5, maxAngularSpeed: 1.6, maxAngularAcceleration: 4.5,
  linearDamping: 0.92, angularDamping: 0.88,
};
const airMove: MovementProfile = {
  maxSpeed: 9, maxAcceleration: 14, maxAngularSpeed: 3.5, maxAngularAcceleration: 10,
  linearDamping: 0.9, angularDamping: 0.85,
};
const enemyAirMove: MovementProfile = {
  maxSpeed: 8.5, maxAcceleration: 13, maxAngularSpeed: 3.2, maxAngularAcceleration: 9,
  linearDamping: 0.9, angularDamping: 0.85,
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
  aircraft: {
    id: 'aircraft', displayName: '战机', category: 'aircraft', targetDomain: 'air',
    flightAltitude: 6, heightScale: 0.8, movement: airMove,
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
  enemy_aircraft: {
    id: 'enemy_aircraft', displayName: '敌方战机', category: 'aircraft', targetDomain: 'air',
    flightAltitude: 6, heightScale: 0.8, movement: enemyAirMove,
    health: 130, armor: 10, radius: 0.7, mass: 120, aggroRange: 46,
    weapon: {
      id: 'em_wave', name: '电磁波', damage: 26, damageType: DamageType.Energy,
      fireRate: 1.1, range: 48, spread: 0.006, armorPenetration: 0.45,
      projectileProfileId: 'em_wave', canTargetGround: true, canTargetAir: true,
      damageMultipliers: emMultipliers,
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

export function definitionIdForProduction(kind: 'tank' | 'infantry' | 'aircraft', enemy: boolean): string {
  if (!enemy) return kind;
  if (kind === 'tank') return 'enemy_tank';
  if (kind === 'infantry') return 'enemy_infantry';
  return 'enemy_aircraft';
}
