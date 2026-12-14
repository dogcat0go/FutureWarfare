export {
  Faction,
  clamp,
  lerpAngle,
  normalizeAngle,
  quant,
  vec3,
  vec3Distance,
  vec3DistXZ,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
} from './math';
export type { EntityId, Vec3 } from './math';

export { SeededRng } from './rng';
export {
  DEFAULT_TICK_HZ,
  DIRECT_HIT_PADDING,
  INITIAL_RESOURCES,
  INTERP_DELAY_MS,
  COMMAND_MEMORY,
  COMMANDS_PER_SEC,
  MAX_UNITS_PER_FACTION,
  MIN_FLIGHT_TIME_SEC,
  MIN_SHELL_FLIGHT_TIME_SEC,
  MOVE_LIMIT,
  PRODUCTION_COSTS,
  CAPTURE_POINTS,
  CAPTURE_RADIUS,
  CAPTURE_SECONDS,
  RESOURCE_INCOME_PER_SEC,
  TERRAIN_SCALE,
} from './constants';
export type { CaptureRole, ProductionKind } from './constants';

export { sampleTerrainHeight } from './terrain';
export { ECSWorld } from './ecs/ECSWorld';
export {
  DamageType,
  applyAcceleration,
  applyAngularAcceleration,
  canFire,
  createBuilding,
  createCombat,
  createHealth,
  createMovement,
  createOrders,
  createTransform,
  createUnit,
  dampForDt,
  forwardFromYaw,
  markFired,
  resetFrameAcceleration,
} from './components';
export type {
  Building,
  BuildingType,
  Combat,
  ComponentMap,
  ComponentName,
  Health,
  Movement,
  MovementProfile,
  OrderKind,
  Orders,
  TargetDomain,
  Waypoint,
  Transform,
  Unit,
  UnitCategory,
  WeaponSpec,
} from './components';

export {
  aimPoint,
  applyCategoryDamageMultiplier,
  applySpread,
  canWeaponTargetDomain,
  computeDamage,
  directHitRadius,
  getEntityFaction,
  getTargetDomain,
  getUnitCategory,
  isValidCombatTarget,
  resolveImpact,
} from './combat';

export {
  ProjectileDelivery,
  ProjectileShape,
  TrajectoryType,
  getProjectileProfile,
  sampleTrajectoryFraction,
  PROJECTILE_PROFILES,
} from './data/projectiles';
export type { ProjectileProfile } from './data/projectiles';

export {
  UNIT_DEFINITIONS,
  definitionIdForProduction,
  getUnitDefinition,
  unitCapsuleHalfHeight,
} from './data/units';
export type { UnitDefinition } from './data/units';

export { BUILDING_DEFINITIONS } from './data/buildings';
export type { BuildingDefinition } from './data/buildings';

export { SpatialGrid } from './spatial';
export { Simulation } from './Simulation';
export { planFormation } from './formation';
export type { FormBody, FormSlot } from './formation';
export { CommandLog } from './commandLog';
export type { LoggedCommand } from './commandLog';
export { decodePacket, encodeDelta, encodeKeyframe, peekPacket } from './codec';
export type { DecodedPacket } from './codec';
export { SnapshotBuffer } from './snapshotBuffer';
export type { PacketStatus } from './snapshotBuffer';
export { parseCommand, readClientTick, readSeq } from './protocol';
export type {
  CapturePointSnap,
  CapturePresence,
  ClientCommand,
  ClientMessage,
  CommandResult,
  EndReason,
  MatchSummary,
  MoveCommand,
  ProjectileSpawn,
  ServerMessage,
  Snapshot,
  SnapshotEntity,
} from './protocol';
