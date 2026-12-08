import {
  Color3,
  MeshBuilder,
  StandardMaterial,
  type Mesh,
  type Scene,
} from '@babylonjs/core';
import {
  ProjectileShape,
  getProjectileProfile,
  sampleTrajectoryFraction,
  type ProjectileSpawn,
  type Vec3,
} from '@fw/sim';
import type { TerrainProvider } from '../world/TerrainProvider';

interface LiveShot extends ProjectileSpawn {
  mesh: Mesh;
  exploded: boolean;
  expireTick: number;
}

interface Boom {
  mesh: Mesh;
  start: number;
}

const HITSCAN_TAIL_TICKS = 8;

export class ProjectileView {
  private shots = new Map<number, LiveShot>();
  private done = new Set<number>();
  private booms: Boom[] = [];

  constructor(
    private scene: Scene,
    private terrain: TerrainProvider,
  ) {}

  sync(events: ProjectileSpawn[], inflight: ProjectileSpawn[]): void {
    for (const spawn of [...inflight, ...events]) this.ensure(spawn);
  }

  update(renderTick: number, now: number): void {
    for (const shot of this.shots.values()) {
      if (renderTick < shot.spawnTick) {
        shot.mesh.setEnabled(false);
        continue;
      }
      const span = shot.impactTick - shot.spawnTick;
      const fraction = span <= 0 ? 1 : (renderTick - shot.spawnTick) / span;
      if (fraction < 1 || span <= 0) {
        const shown = span <= 0 ? 1 : Math.max(0, Math.min(1, fraction));
        this.place(shot, shown);
      }
      if (fraction >= 1 && !shot.exploded) {
        shot.exploded = true;
        if (shot.explosionRadius > 0) this.spawnBoom(shot, now);
      }
      const tail = span <= 0 ? HITSCAN_TAIL_TICKS : 1;
      if (renderTick > shot.impactTick + tail) this.drop(shot);
    }

    for (let i = this.booms.length - 1; i >= 0; i--) {
      const boom = this.booms[i];
      const t = (now - boom.start) / 520;
      if (t >= 1) {
        boom.mesh.dispose(false, true);
        this.booms.splice(i, 1);
        continue;
      }
      const mat = boom.mesh.material as StandardMaterial;
      mat.alpha = 0.85 * (1 - t);
    }
  }

  private ensure(spawn: ProjectileSpawn): void {
    if (this.shots.has(spawn.id) || this.done.has(spawn.id)) return;
    const profile = getProjectileProfile(spawn.profileId);
    const mesh = this.makeMesh(spawn.id, profile.shape, profile.color, profile.emissive);
    mesh.setEnabled(false);
    this.shots.set(spawn.id, { ...spawn, mesh, exploded: false, expireTick: spawn.impactTick });
  }

  private place(shot: LiveShot, fraction: number): void {
    const profile = getProjectileProfile(shot.profileId);
    const origin: Vec3 = { x: shot.ox, y: shot.oy, z: shot.oz };
    const impact: Vec3 = { x: shot.ix, y: shot.iy, z: shot.iz };
    const position = sampleTrajectoryFraction(profile, origin, impact, fraction);
    shot.mesh.setEnabled(true);
    shot.mesh.position.set(position.x, position.y, position.z);
    const dx = impact.x - position.x;
    const dy = impact.y - position.y;
    const dz = impact.z - position.z;
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-4) {
      shot.mesh.rotation.y = Math.atan2(dx, dz);
      shot.mesh.rotation.x = -Math.asin(Math.max(-1, Math.min(1, dy / len)));
    }
  }

  private drop(shot: LiveShot): void {
    shot.mesh.dispose(false, true);
    this.shots.delete(shot.id);
    this.done.add(shot.id);
    if (this.done.size > 400) {
      const oldest = this.done.values().next().value;
      if (oldest != null) this.done.delete(oldest);
    }
  }

  private spawnBoom(shot: LiveShot, now: number): void {
    const mesh = MeshBuilder.CreateTorus(`boom_${shot.id}`, {
      diameter: 1,
      thickness: 0.06,
      tessellation: 32,
    }, this.scene);
    mesh.rotation.x = Math.PI / 2;
    const groundY = this.terrain.getSurfaceHeight(shot.ix, shot.iz) + 0.05;
    const diameter = Math.max(0.4, shot.explosionRadius * 2);
    mesh.position.set(shot.ix, groundY, shot.iz);
    mesh.scaling.set(diameter, diameter, diameter);
    const mat = new StandardMaterial(`boom_mat_${shot.id}`, this.scene);
    mat.diffuseColor = new Color3(1, 0.75, 0.2);
    mat.emissiveColor = new Color3(0.95, 0.55, 0.05);
    mat.alpha = 0.85;
    mat.disableLighting = true;
    mesh.material = mat;
    mesh.isPickable = false;
    this.booms.push({ mesh, start: now });
  }

  private makeMesh(
    id: number,
    shape: ProjectileShape,
    color: [number, number, number],
    emissive: [number, number, number],
  ): Mesh {
    const mesh = shape === ProjectileShape.Shell
      ? MeshBuilder.CreateSphere(`shot_${id}`, { diameter: 0.45, segments: 8 }, this.scene)
      : shape === ProjectileShape.Lightning
        ? MeshBuilder.CreateCylinder(`shot_${id}`, { height: 0.9, diameterTop: 0.02, diameterBottom: 0.16, tessellation: 4 }, this.scene)
        : MeshBuilder.CreateCylinder(`shot_${id}`, { height: 0.55, diameter: 0.12, tessellation: 6 }, this.scene);
    if (shape !== ProjectileShape.Shell) mesh.rotation.x = Math.PI / 2;
    const mat = new StandardMaterial(`shot_mat_${id}`, this.scene);
    mat.diffuseColor = new Color3(color[0], color[1], color[2]);
    mat.emissiveColor = new Color3(emissive[0], emissive[1], emissive[2]);
    mat.disableLighting = true;
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.renderingGroupId = 2;
    return mesh;
  }

  reset(): void {
    for (const shot of this.shots.values()) shot.mesh.dispose(false, true);
    for (const boom of this.booms) boom.mesh.dispose(false, true);
    this.shots.clear();
    this.booms = [];
    this.done.clear();
  }

  dispose(): void {
    for (const shot of this.shots.values()) shot.mesh.dispose(false, true);
    for (const boom of this.booms) boom.mesh.dispose(false, true);
    this.shots.clear();
    this.booms = [];
  }
}
