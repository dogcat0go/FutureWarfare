import {
  MeshBuilder,
  StandardMaterial,
  Color3,
  Mesh,
  type Scene,
  type Mesh as MeshType,
} from '@babylonjs/core';
import type { ECSWorld } from '../ecs/ECSWorld';
import type { EntityId } from '../core/types';
import type { Vec3 } from '../core/types';
import { vec3Distance } from '../core/types';
import type { HitEvent } from '../systems/CombatSystem';
import {
  applySpread,
  muzzleOffset,
  sampleTrajectory,
  advanceHoming,
  ProjectileShape,
  ProjectileDelivery,
  type ProjectileProfile,
} from '../combat/ProjectileTypes';
import { getProjectileProfile } from '../combat/ProjectileProfiles';
import {
  hitResolutionForWeapon,
  HitResolution,
  resolveProjectileHit,
} from '../combat/ProjectileHitResolver';
import type { WeaponSpec } from '../components/Combat';
import { GameModeType } from '../core/types';
import type { TerrainProvider } from '../world/TerrainProvider';

const RTS_VISUAL_SCALE = 2.5;
const RTS_MIN_FLIGHT_TIME = 0.35;
const RTS_TRAIL_SCALE = 2.5;
const RTS_SHELL_MIN_FLIGHT_TIME = 0.85;
const EXPLOSION_DURATION_MS = 520;
const SPLASH_GROUND_OFFSET = 0.05;

interface PendingDamage {
  attackerId: EntityId;
  targetId: EntityId | null;
  weapon: WeaponSpec;
  rangeFactor: number;
}

interface ActiveExplosion {
  ringMesh: MeshType;
  discMesh: MeshType;
  startTime: number;
  durationMs: number;
  radius: number;
  groundY: number;
}

interface TrailSegment {
  mesh: MeshType;
  expireAt: number;
}

interface ActiveProjectile {
  profile: ProjectileProfile;
  mesh: MeshType;
  streak: MeshType | null;
  trail: TrailSegment[];
  origin: Vec3;
  target: Vec3;
  elapsed: number;
  /** Homing 时追踪的实体；FixedImpact 为 null */
  trackTargetId: EntityId | null;
  pending: PendingDamage | null;
}

/**
 * 弹体飞行、拖尾渲染与延迟伤害结算
 */
export class ProjectileSystem {
  private projectiles: ActiveProjectile[] = [];
  private explosions: ActiveExplosion[] = [];
  private hitEvents: HitEvent[] = [];
  private meshPool: MeshType[] = [];
  private trailPool: MeshType[] = [];
  private explosionPool: MeshType[] = [];
  private splashDiscPool: MeshType[] = [];
  private streakPool: MeshType[] = [];
  private nextId = 0;
  private visualMode: GameModeType = GameModeType.RTS;

  constructor(
    private scene: Scene,
    private terrain: TerrainProvider,
  ) {}

  /** 根据当前游戏模式调整弹道可见度（RTS 俯视需要更大、更慢） */
  setVisualMode(mode: GameModeType): void {
    this.visualMode = mode;
  }

  private get isRtsView(): boolean {
    return this.visualMode === GameModeType.RTS;
  }

  private get visualScale(): number {
    return this.isRtsView ? RTS_VISUAL_SCALE : 1;
  }

  private getMinFlightTime(profile: ProjectileProfile): number {
    if (!this.isRtsView) return 0;
    if (profile.shape === ProjectileShape.Shell) return RTS_SHELL_MIN_FLIGHT_TIME;
    return RTS_MIN_FLIGHT_TIME;
  }

  /** RTS / 自动攻击开火 */
  spawnAttackShot(
    world: ECSWorld,
    attackerId: EntityId,
    targetId: EntityId,
    weapon: WeaponSpec,
    rangeFactor: number,
  ): void {
    const attackerTransform = world.getComponent(attackerId, 'transform');
    const targetTransform = world.getComponent(targetId, 'transform');
    const attackerUnit = world.getComponent(attackerId, 'unit');
    const attackerBuilding = world.getComponent(attackerId, 'building');
    if (!attackerTransform || !targetTransform) return;

    const muzzleRadius = attackerUnit?.radius ?? attackerBuilding?.radius ?? 1;
    const profile = getProjectileProfile(weapon.projectileProfileId);
    const muzzleY = attackerTransform.position.y + muzzleOffset(muzzleRadius, profile);
    const origin: Vec3 = {
      x: attackerTransform.position.x,
      y: muzzleY,
      z: attackerTransform.position.z,
    };

    const targetUnit = world.getComponent(targetId, 'unit');
    const targetBuilding = world.getComponent(targetId, 'building');
    const targetHeight = targetUnit
      ? targetUnit.radius * 1.6
      : (targetBuilding?.radius ?? 1) * 1.2;
    const baseDir = {
      x: targetTransform.position.x - origin.x,
      y: targetTransform.position.y + targetHeight - origin.y,
      z: targetTransform.position.z - origin.z,
    };
    const travelDist = vec3Distance(origin, {
      x: targetTransform.position.x,
      y: targetTransform.position.y + targetHeight,
      z: targetTransform.position.z,
    });
    const dir = applySpread(baseDir, weapon.spread);
    const dirLen = Math.sqrt(dir.x ** 2 + dir.y ** 2 + dir.z ** 2) || 1;
    const target: Vec3 = {
      x: origin.x + (dir.x / dirLen) * travelDist,
      y: origin.y + (dir.y / dirLen) * travelDist,
      z: origin.z + (dir.z / dirLen) * travelDist,
    };

    this.spawnProjectile(origin, target, profile, {
      attackerId,
      targetId,
      weapon,
      rangeFactor,
    });
  }

  /** FPS 即时射击 */
  spawnInstantShot(
    world: ECSWorld,
    attackerId: EntityId,
    direction: Vec3,
    weapon: WeaponSpec,
    hitTargetId: EntityId | null,
    hitDistance: number,
    rangeFactor: number,
    muzzleOriginOverride?: Vec3,
  ): void {
    const attackerTransform = world.getComponent(attackerId, 'transform');
    const attackerUnit = world.getComponent(attackerId, 'unit');
    if (!attackerTransform || !attackerUnit) return;

    const profile = getProjectileProfile(weapon.projectileProfileId);
    const origin: Vec3 = muzzleOriginOverride ?? {
      x: attackerTransform.position.x,
      y: attackerTransform.position.y + muzzleOffset(attackerUnit.radius, profile),
      z: attackerTransform.position.z,
    };

    const dir = applySpread(direction, weapon.spread);
    const target: Vec3 = {
      x: origin.x + dir.x * hitDistance,
      y: origin.y + dir.y * hitDistance,
      z: origin.z + dir.z * hitDistance,
    };

    const pending = hitTargetId != null
      ? { attackerId, targetId: hitTargetId, weapon, rangeFactor }
      : null;

    this.spawnProjectile(origin, target, profile, pending);
  }

  private spawnProjectile(
    origin: Vec3,
    target: Vec3,
    profile: ProjectileProfile,
    pending: PendingDamage | null,
  ): void {
    const mesh = this.acquireProjectileMesh(profile, `proj_${this.nextId++}`);
    mesh.setEnabled(true);
    mesh.position.set(origin.x, origin.y, origin.z);
    this.applyProjectileScale(mesh, profile);
    this.alignMeshToDirection(mesh, origin, target);

    const streak = this.isRtsView && profile.shape !== ProjectileShape.Shell
      ? this.acquireStreakMesh(profile)
      : null;
    if (streak) {
      streak.setEnabled(true);
      this.updateStreak(streak, origin, origin, profile);
    }

    this.projectiles.push({
      profile,
      mesh,
      streak,
      trail: [],
      origin: { ...origin },
      target: { ...target },
      elapsed: 0,
      trackTargetId: profile.delivery === ProjectileDelivery.Homing && pending?.targetId != null
        ? pending.targetId
        : null,
      pending,
    });
  }

  private refreshHomingTarget(world: ECSWorld, proj: ActiveProjectile): void {
    if (proj.profile.delivery !== ProjectileDelivery.Homing || proj.trackTargetId == null) return;

    const targetTransform = world.getComponent(proj.trackTargetId, 'transform');
    const targetUnit = world.getComponent(proj.trackTargetId, 'unit');
    const targetHealth = world.getComponent(proj.trackTargetId, 'health');
    if (!targetTransform || !targetUnit || !targetHealth || targetHealth.isDead) return;

    const targetHeight = targetUnit.radius * 1.6;
    proj.target = {
      x: targetTransform.position.x,
      y: targetTransform.position.y + targetHeight,
      z: targetTransform.position.z,
    };
  }

  private resolveImpact(
    world: ECSWorld,
    proj: ActiveProjectile,
    impactPosition: Vec3,
  ): void {
    if (!proj.pending) return;

    const { attackerId, targetId, weapon, rangeFactor } = proj.pending;
    resolveProjectileHit({
      world,
      attackerId,
      weapon,
      rangeFactor,
      impactPosition,
      targetId,
    }, this.hitEvents);

    if (hitResolutionForWeapon(weapon) === HitResolution.Explosion) {
      const radius = weapon.explosionRadius ?? 0;
      if (radius > 0) {
        this.spawnExplosionEffect(impactPosition, radius);
      }
    }
  }

  update(world: ECSWorld, dt: number): void {
    this.hitEvents = [];
    const now = performance.now();

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const proj = this.projectiles[i];
      proj.elapsed += dt;

      this.refreshHomingTarget(world, proj);

      const currentPos = {
        x: proj.mesh.position.x,
        y: proj.mesh.position.y,
        z: proj.mesh.position.z,
      };
      const sample = proj.profile.delivery === ProjectileDelivery.Homing
        ? advanceHoming(proj.profile, currentPos, proj.target, dt)
        : sampleTrajectory(
            proj.profile,
            proj.origin,
            proj.target,
            proj.elapsed,
            this.getMinFlightTime(proj.profile),
          );
      proj.mesh.position.set(sample.position.x, sample.position.y, sample.position.z);
      this.applyProjectileScale(proj.mesh, proj.profile);
      this.alignMeshToDirection(proj.mesh, sample.position, proj.target);

      if (proj.streak) {
        this.updateStreak(proj.streak, proj.origin, sample.position, proj.profile);
      }

      this.emitTrail(proj, sample.position, now);

      if (sample.arrived) {
        this.resolveImpact(world, proj, sample.position);
        this.releaseProjectile(proj);
        this.projectiles.splice(i, 1);
      }
    }

    this.updateTrailFade(now);
    this.updateExplosionEffects(now);
  }

  private applyProjectileScale(mesh: MeshType, profile: ProjectileProfile): void {
    const s = this.visualScale;
    mesh.scaling.set(
      profile.size[0] * s,
      profile.size[1] * s,
      profile.size[2] * s,
    );
  }

  private emitTrail(proj: ActiveProjectile, position: Vec3, now: number): void {
    if (proj.profile.trailSegments <= 0) return;

    const trailMesh = this.acquireTrailMesh(proj.profile);
    trailMesh.setEnabled(true);
    trailMesh.position.set(position.x, position.y, position.z);
    const trailScale = this.isRtsView ? RTS_TRAIL_SCALE : 1;
    trailMesh.scaling.set(
      proj.profile.size[0] * 1.2 * trailScale,
      proj.profile.size[1] * 1.2 * trailScale,
      proj.profile.size[2] * 0.6 * trailScale,
    );

    proj.trail.push({
      mesh: trailMesh,
      expireAt: now + proj.profile.trailLifetimeMs,
    });

    while (proj.trail.length > proj.profile.trailSegments) {
      const old = proj.trail.shift()!;
      this.recycleTrailMesh(old.mesh);
    }
  }

  private updateTrailFade(now: number): void {
    for (const proj of this.projectiles) {
      for (let i = proj.trail.length - 1; i >= 0; i--) {
        const seg = proj.trail[i];
        if (now >= seg.expireAt) {
          this.recycleTrailMesh(seg.mesh);
          proj.trail.splice(i, 1);
        } else {
          const mat = seg.mesh.material as StandardMaterial;
          const lifeLeft = (seg.expireAt - now) / proj.profile.trailLifetimeMs;
          mat.alpha = Math.max(0.1, lifeLeft * 0.7);
        }
      }
    }
  }

  private updateStreak(
    streak: MeshType,
    from: Vec3,
    to: Vec3,
    profile: ProjectileProfile,
  ): void {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 0.05) {
      streak.setEnabled(false);
      return;
    }

    streak.setEnabled(true);
    streak.position.set(
      (from.x + to.x) / 2,
      (from.y + to.y) / 2,
      (from.z + to.z) / 2,
    );
    streak.scaling.set(1, 1, len);
    this.alignMeshToDirection(streak, from, to);
  }

  private acquireStreakMesh(profile: ProjectileProfile): MeshType {
    const pooled = this.streakPool.pop();
    if (pooled) return pooled;

    const mesh = MeshBuilder.CreateCylinder(
      `streak_${Math.random()}`,
      { height: 1, diameter: 0.12, tessellation: 6 },
      this.scene,
    );
    mesh.rotation.x = Math.PI / 2;
    const mat = new StandardMaterial(`streak_mat_${Math.random()}`, this.scene);
    mat.diffuseColor = new Color3(profile.color[0], profile.color[1], profile.color[2]);
    mat.emissiveColor = new Color3(
      profile.emissive[0] * 1.2,
      profile.emissive[1] * 1.2,
      profile.emissive[2] * 1.2,
    );
    mat.alpha = 0.55;
    mat.disableLighting = true;
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.renderingGroupId = 2;
    return mesh;
  }

  private recycleStreakMesh(mesh: MeshType): void {
    mesh.setEnabled(false);
    this.streakPool.push(mesh);
  }

  private alignMeshToDirection(mesh: MeshType, from: Vec3, to: Vec3): void {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-4) return;

    const yaw = Math.atan2(dx, dz);
    const pitch = Math.asin(Math.max(-1, Math.min(1, dy / len)));
    mesh.rotation.y = yaw;
    mesh.rotation.x = -pitch;
  }

  private acquireProjectileMesh(profile: ProjectileProfile, name: string): MeshType {
    const pooled = this.meshPool.pop();
    if (pooled) return pooled;

    const [w, h, l] = profile.size;
    let mesh: MeshType;

    switch (profile.shape) {
      case ProjectileShape.Slug:
      case ProjectileShape.Tracer:
        mesh = MeshBuilder.CreateCylinder(
          name,
          { height: l, diameter: Math.max(w, h) * 2, tessellation: 8 },
          this.scene,
        );
        mesh.rotation.x = Math.PI / 2;
        break;
      case ProjectileShape.Plasma:
        mesh = MeshBuilder.CreateSphere(
          name,
          { diameter: Math.max(w, h, l) * 2, segments: 8 },
          this.scene,
        );
        break;
      case ProjectileShape.Shell:
        mesh = MeshBuilder.CreateSphere(
          name,
          { diameter: Math.max(w, h, l) * 2, segments: 10 },
          this.scene,
        );
        break;
      case ProjectileShape.Lightning:
        mesh = MeshBuilder.CreateCylinder(
          name,
          { height: l, diameterTop: 0.02, diameterBottom: Math.max(w, h) * 2.5, tessellation: 4 },
          this.scene,
        );
        mesh.rotation.x = Math.PI / 2;
        break;
      default:
        mesh = MeshBuilder.CreateSphere(
          name,
          { diameter: Math.max(w, h) * 2, segments: 6 },
          this.scene,
        );
        break;
    }

    const mat = new StandardMaterial(`${name}_mat`, this.scene);
    mat.diffuseColor = new Color3(profile.color[0], profile.color[1], profile.color[2]);
    mat.emissiveColor = new Color3(profile.emissive[0], profile.emissive[1], profile.emissive[2]);
    mat.disableLighting = true;
    mat.specularColor = new Color3(0, 0, 0);
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.renderingGroupId = 2;
    return mesh;
  }

  private acquireTrailMesh(profile: ProjectileProfile): MeshType {
    const pooled = this.trailPool.pop();
    if (pooled) return pooled;

    const mesh = MeshBuilder.CreateSphere(
      `trail_${Math.random()}`,
      { diameter: 0.08, segments: 4 },
      this.scene,
    );
    const mat = new StandardMaterial(`trail_mat_${Math.random()}`, this.scene);
    mat.diffuseColor = new Color3(profile.color[0], profile.color[1], profile.color[2]);
    mat.emissiveColor = new Color3(
      profile.emissive[0] * 0.6,
      profile.emissive[1] * 0.6,
      profile.emissive[2] * 0.6,
    );
    mat.alpha = 0.55;
    mat.disableLighting = true;
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.renderingGroupId = 2;
    return mesh;
  }

  private recycleTrailMesh(mesh: MeshType): void {
    mesh.setEnabled(false);
    const mat = mesh.material as StandardMaterial;
    mat.alpha = 0.55;
    this.trailPool.push(mesh);
  }

  private releaseProjectile(proj: ActiveProjectile): void {
    for (const seg of proj.trail) {
      this.recycleTrailMesh(seg.mesh);
    }
    proj.trail.length = 0;
    if (proj.streak) {
      this.recycleStreakMesh(proj.streak);
      proj.streak = null;
    }
    proj.mesh.setEnabled(false);
    this.meshPool.push(proj.mesh);
  }

  private spawnExplosionEffect(center: Vec3, weaponRadius: number): void {
    const groundY = this.terrain.getSurfaceHeight(center.x, center.z) + SPLASH_GROUND_OFFSET;
    const ringMesh = this.acquireSplashRingMesh();
    const discMesh = this.acquireSplashDiscMesh();

    ringMesh.setEnabled(true);
    discMesh.setEnabled(true);
    ringMesh.position.set(center.x, groundY, center.z);
    discMesh.position.set(center.x, groundY, center.z);

    const diameter = weaponRadius * 2;
    ringMesh.scaling.set(diameter, diameter, diameter);
    discMesh.scaling.set(weaponRadius, 1, weaponRadius);

    this.explosions.push({
      ringMesh,
      discMesh,
      startTime: performance.now(),
      durationMs: EXPLOSION_DURATION_MS,
      radius: weaponRadius,
      groundY,
    });
  }

  private updateExplosionEffects(now: number): void {
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const exp = this.explosions[i];
      const elapsed = now - exp.startTime;
      const t = elapsed / exp.durationMs;

      if (t >= 1) {
        this.recycleSplashRingMesh(exp.ringMesh);
        this.recycleSplashDiscMesh(exp.discMesh);
        this.explosions.splice(i, 1);
        continue;
      }

      const fade = 1 - t;
      exp.ringMesh.position.y = exp.groundY;
      exp.discMesh.position.y = exp.groundY;

      const ringMat = exp.ringMesh.material as StandardMaterial;
      ringMat.alpha = 0.85 * fade;

      const discMat = exp.discMesh.material as StandardMaterial;
      discMat.alpha = 0.35 * fade;
    }
  }

  private acquireSplashRingMesh(): MeshType {
    const pooled = this.explosionPool.pop();
    if (pooled) return pooled;

    const mesh = MeshBuilder.CreateTorus(
      `splash_ring_${Math.random()}`,
      { diameter: 1, thickness: 0.06, tessellation: 48, sideOrientation: Mesh.DOUBLESIDE },
      this.scene,
    );
    mesh.rotation.x = Math.PI / 2;
    const mat = new StandardMaterial(`splash_ring_mat_${Math.random()}`, this.scene);
    mat.diffuseColor = new Color3(1, 0.75, 0.2);
    mat.emissiveColor = new Color3(0.95, 0.55, 0.05);
    mat.alpha = 0.85;
    mat.disableLighting = true;
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.renderingGroupId = 2;
    return mesh;
  }

  private recycleSplashRingMesh(mesh: MeshType): void {
    mesh.setEnabled(false);
    const mat = mesh.material as StandardMaterial;
    mat.alpha = 0.85;
    this.explosionPool.push(mesh);
  }

  private acquireSplashDiscMesh(): MeshType {
    const pooled = this.splashDiscPool.pop();
    if (pooled) return pooled;

    const mesh = MeshBuilder.CreateDisc(
      `splash_disc_${Math.random()}`,
      { radius: 1, tessellation: 48, sideOrientation: Mesh.DOUBLESIDE },
      this.scene,
    );
    mesh.rotation.x = Math.PI / 2;
    const mat = new StandardMaterial(`splash_disc_mat_${Math.random()}`, this.scene);
    mat.diffuseColor = new Color3(1, 0.6, 0.15);
    mat.emissiveColor = new Color3(0.7, 0.25, 0.05);
    mat.alpha = 0.35;
    mat.disableLighting = true;
    mat.backFaceCulling = false;
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.renderingGroupId = 2;
    return mesh;
  }

  private recycleSplashDiscMesh(mesh: MeshType): void {
    mesh.setEnabled(false);
    const mat = mesh.material as StandardMaterial;
    mat.alpha = 0.35;
    this.splashDiscPool.push(mesh);
  }

  getHitEvents(): HitEvent[] {
    return this.hitEvents;
  }

  dispose(): void {
    for (const proj of this.projectiles) {
      proj.mesh.dispose();
      proj.streak?.dispose();
      for (const seg of proj.trail) seg.mesh.dispose();
    }
    for (const exp of this.explosions) {
      exp.ringMesh.dispose();
      exp.discMesh.dispose();
    }
    for (const mesh of this.meshPool) mesh.dispose();
    for (const mesh of this.trailPool) mesh.dispose();
    for (const mesh of this.streakPool) mesh.dispose();
    for (const mesh of this.explosionPool) mesh.dispose();
    for (const mesh of this.splashDiscPool) mesh.dispose();
    this.projectiles = [];
    this.explosions = [];
    this.meshPool = [];
    this.trailPool = [];
    this.streakPool = [];
    this.explosionPool = [];
    this.splashDiscPool = [];
  }
}
