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
import { DamageCalculator } from '../combat/DamageCalculator';
import type { HitEvent } from '../systems/CombatSystem';
import {
  applySpread,
  muzzleOffset,
  sampleTrajectory,
  ProjectileShape,
  type ProjectileProfile,
} from '../combat/ProjectileTypes';
import { getProjectileProfile } from '../combat/ProjectileProfiles';
import type { WeaponSpec } from '../components/Combat';
import { GameModeType } from '../core/types';

const RTS_VISUAL_SCALE = 2.5;
const RTS_MIN_FLIGHT_TIME = 0.35;
const RTS_TRAIL_SCALE = 2.5;

interface PendingDamage {
  attackerId: EntityId;
  targetId: EntityId;
  weapon: WeaponSpec;
  rangeFactor: number;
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
  pending: PendingDamage | null;
}

/**
 * 弹体飞行、拖尾渲染与延迟伤害结算
 */
export class ProjectileSystem {
  private projectiles: ActiveProjectile[] = [];
  private hitEvents: HitEvent[] = [];
  private meshPool: MeshType[] = [];
  private trailPool: MeshType[] = [];
  private streakPool: MeshType[] = [];
  private nextId = 0;
  private visualMode: GameModeType = GameModeType.RTS;

  constructor(private scene: Scene) {}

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

  private get minFlightTime(): number {
    return this.isRtsView ? RTS_MIN_FLIGHT_TIME : 0;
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
    if (!attackerTransform || !targetTransform || !attackerUnit) return;

    const profile = getProjectileProfile(weapon.projectileProfileId);
    const muzzleY = attackerTransform.position.y + muzzleOffset(attackerUnit.radius, profile);
    const origin: Vec3 = {
      x: attackerTransform.position.x,
      y: muzzleY,
      z: attackerTransform.position.z,
    };

    const targetUnit = world.getComponent(targetId, 'unit');
    const targetHeight = targetUnit ? targetUnit.radius * 1.6 : attackerUnit.radius * 1.6;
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

    const streak = this.isRtsView ? this.acquireStreakMesh(profile) : null;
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
      pending,
    });
  }

  update(world: ECSWorld, dt: number): void {
    this.hitEvents = [];
    const now = performance.now();

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const proj = this.projectiles[i];
      proj.elapsed += dt;

      const sample = sampleTrajectory(
        proj.profile,
        proj.origin,
        proj.target,
        proj.elapsed,
        this.minFlightTime,
      );
      proj.mesh.position.set(sample.position.x, sample.position.y, sample.position.z);
      this.applyProjectileScale(proj.mesh, proj.profile);
      this.alignMeshToDirection(proj.mesh, sample.position, proj.target);

      if (proj.streak) {
        this.updateStreak(proj.streak, proj.origin, sample.position, proj.profile);
      }

      this.emitTrail(proj, sample.position, now);

      if (sample.arrived) {
        if (proj.pending) {
          this.applyDamage(world, proj.pending);
        }
        this.releaseProjectile(proj);
        this.projectiles.splice(i, 1);
      }
    }

    this.updateTrailFade(now);
  }

  private applyDamage(world: ECSWorld, pending: PendingDamage): void {
    const targetHealth = world.getComponent(pending.targetId, 'health');
    const targetTransform = world.getComponent(pending.targetId, 'transform');
    if (!targetHealth || targetHealth.isDead || !targetTransform) return;

    const result = DamageCalculator.compute({
      baseDamage: pending.weapon.damage,
      damageType: pending.weapon.damageType,
      armorPenetration: pending.weapon.armorPenetration,
      targetArmor: targetHealth.armor,
      rangeFactor: pending.rangeFactor,
    });

    targetHealth.current = Math.max(0, targetHealth.current - result.finalDamage);
    if (targetHealth.current <= 0) {
      targetHealth.isDead = true;
      targetHealth.current = 0;
    }

    this.hitEvents.push({
      attackerId: pending.attackerId,
      targetId: pending.targetId,
      damage: result.finalDamage,
      position: { ...targetTransform.position },
    });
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

  getHitEvents(): HitEvent[] {
    return this.hitEvents;
  }

  dispose(): void {
    for (const proj of this.projectiles) {
      proj.mesh.dispose();
      proj.streak?.dispose();
      for (const seg of proj.trail) seg.mesh.dispose();
    }
    for (const mesh of this.meshPool) mesh.dispose();
    for (const mesh of this.trailPool) mesh.dispose();
    for (const mesh of this.streakPool) mesh.dispose();
    this.projectiles = [];
    this.meshPool = [];
    this.trailPool = [];
    this.streakPool = [];
  }
}
