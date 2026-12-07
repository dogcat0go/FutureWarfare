import type { EntityId, Faction, Vec3 } from './math';
import { vec3 } from './math';

export type TargetDomain = 'ground' | 'air';
export type UnitCategory = 'infantry' | 'tank' | 'aircraft';
export type BuildingType = 'hq' | 'barracks' | 'anti_air';
export type OrderKind = 'idle' | 'move' | 'attack' | 'attackMove';

export interface Waypoint {
  x: number;
  z: number;
  attackMove: boolean;
}

export enum DamageType {
  Kinetic = 'kinetic',
  Explosive = 'explosive',
  Energy = 'energy',
}

export interface WeaponSpec {
  id: string;
  name: string;
  damage: number;
  damageType: DamageType;
  fireRate: number;
  range: number;
  spread: number;
  armorPenetration: number;
  projectileProfileId: string;
  explosionRadius?: number;
  canTargetGround?: boolean;
  canTargetAir?: boolean;
  damageMultipliers?: Partial<Record<UnitCategory | 'building', number>>;
}

export interface Transform {
  position: Vec3;
  yaw: number;
}

export interface Movement {
  velocity: Vec3;
  angularVelocity: number;
  acceleration: Vec3;
  angularAcceleration: number;
  maxSpeed: number;
  maxAcceleration: number;
  maxAngularSpeed: number;
  maxAngularAcceleration: number;
  linearDamping: number;
  angularDamping: number;
  moveTarget: Vec3 | null;
  faceTarget: Vec3 | null;
}

export interface MovementProfile {
  maxSpeed: number;
  maxAcceleration: number;
  maxAngularSpeed: number;
  maxAngularAcceleration: number;
  linearDamping: number;
  angularDamping: number;
}

export interface Health {
  current: number;
  max: number;
  armor: number;
  isDead: boolean;
}

export interface Combat {
  weapon: WeaponSpec;
  lastFireTime: number;
  cooldown: number;
  targetId: EntityId | null;
}

export interface Unit {
  definitionId: string;
  displayName: string;
  faction: Faction;
  category: UnitCategory;
  targetDomain: TargetDomain;
  flightAltitude: number;
  radius: number;
  capsuleHalfHeight: number;
  mass: number;
  aggroRange: number;
  /** 仅客户端选中高亮使用，模拟不读取。 */
  selected: boolean;
}

export interface Building {
  type: BuildingType;
  faction: Faction;
  displayName: string;
  radius: number;
}

export interface Orders {
  kind: OrderKind;
  queue: Waypoint[];
  /** 攻击移动交战时暂存的队形槽位，脱战后接着走。 */
  holdX: number | null;
  holdZ: number | null;
}

export interface ComponentMap {
  transform: Transform;
  movement: Movement;
  health: Health;
  combat: Combat;
  unit: Unit;
  building: Building;
  orders: Orders;
}

export type ComponentName = keyof ComponentMap;

export function createTransform(x = 0, y = 0, z = 0, yaw = 0): Transform {
  return { position: { x, y, z }, yaw };
}

export function forwardFromYaw(yaw: number): Vec3 {
  return { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) };
}

export function createMovement(opts: MovementProfile): Movement {
  return {
    velocity: vec3(),
    angularVelocity: 0,
    acceleration: vec3(),
    angularAcceleration: 0,
    maxSpeed: opts.maxSpeed,
    maxAcceleration: opts.maxAcceleration,
    maxAngularSpeed: opts.maxAngularSpeed,
    maxAngularAcceleration: opts.maxAngularAcceleration,
    linearDamping: opts.linearDamping,
    angularDamping: opts.angularDamping,
    moveTarget: null,
    faceTarget: null,
  };
}

export function createHealth(max: number, armor = 0): Health {
  return { current: max, max, armor, isDead: false };
}

export function createCombat(weapon: WeaponSpec): Combat {
  return {
    weapon,
    lastFireTime: -1e12,
    cooldown: 0,
    targetId: null,
  };
}

export function createUnit(
  definitionId: string,
  displayName: string,
  faction: Faction,
  radius: number,
  mass: number,
  capsuleHalfHeight: number,
  category: UnitCategory,
  targetDomain: TargetDomain,
  flightAltitude: number,
  aggroRange: number,
): Unit {
  return {
    definitionId,
    displayName,
    faction,
    category,
    targetDomain,
    flightAltitude,
    radius,
    capsuleHalfHeight,
    mass,
    aggroRange,
    selected: false,
  };
}

export function createOrders(): Orders {
  return { kind: 'idle', queue: [], holdX: null, holdZ: null };
}

export function createBuilding(
  type: BuildingType,
  faction: Faction,
  displayName: string,
  radius: number,
): Building {
  return { type, faction, displayName, radius };
}

export function dampForDt(dampingPerFrameAt60: number, dt: number): number {
  return Math.pow(dampingPerFrameAt60, dt * 60);
}

export function resetFrameAcceleration(m: Movement): void {
  m.acceleration = vec3();
  m.angularAcceleration = 0;
}

export function applyAcceleration(m: Movement, accel: Vec3): void {
  m.acceleration.x += Math.max(-m.maxAcceleration, Math.min(m.maxAcceleration, accel.x));
  m.acceleration.y += Math.max(-m.maxAcceleration, Math.min(m.maxAcceleration, accel.y));
  m.acceleration.z += Math.max(-m.maxAcceleration, Math.min(m.maxAcceleration, accel.z));
}

export function applyAngularAcceleration(m: Movement, alpha: number): void {
  const clamped = Math.max(-m.maxAngularAcceleration, Math.min(m.maxAngularAcceleration, alpha));
  m.angularAcceleration += clamped;
}

export function canFire(combat: Combat, nowMs: number): boolean {
  const interval = 1000 / combat.weapon.fireRate;
  return nowMs - combat.lastFireTime >= interval && combat.cooldown <= 0;
}

export function markFired(combat: Combat, nowMs: number): void {
  combat.lastFireTime = nowMs;
}
