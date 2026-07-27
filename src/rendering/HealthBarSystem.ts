import {
  MeshBuilder,
  StandardMaterial,
  DynamicTexture,
  Color3,
  Mesh,
  type Scene,
  type Mesh as MeshType,
} from '@babylonjs/core';
import type { ECSWorld } from '../ecs/ECSWorld';
import type { EntityId } from '../core/types';
import { GameModeType } from '../core/types';
import type { Health } from '../components/Health';
import {
  healthBarWorldY,
  measureUnitRenderedMetrics,
} from './UnitVisualMetrics';

const BAR_HEIGHT = 0.32;
const BAR_OFFSET_ABOVE_HEAD = 0.12;
const HEALTH_CELL_COUNT = 10;
/** 满血时隐藏血条；设为 false 则始终显示 */
export const HIDE_WHEN_FULL_HEALTH = true;
const TEX_W = 220;
const TEX_H = 32;
const CELL_GAP_PX = 5;
const LIT_FILL = '#E82E1F';
const EMPTY_FILL = '#2C2C34';

export interface HealthBarContext {
  mode: GameModeType;
  possessedId: number | null;
}

interface HealthBarMeshes {
  mesh: MeshType;
  texture: DynamicTexture;
  lastLitCount: number;
}

/** 剩余血量映射为点亮格数：ceil，保证有血量时至少亮 1 格，死亡为 0 */
export function healthLitCellCount(health: Health): number {
  if (health.current <= 0 || health.isDead) return 0;
  return Math.min(
    HEALTH_CELL_COUNT,
    Math.max(1, Math.ceil((health.current / health.max) * HEALTH_CELL_COUNT)),
  );
}

function drawHealthCells(texture: DynamicTexture, litCount: number): void {
  const ctx = texture.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, TEX_W, TEX_H);

  const cellW = (TEX_W - CELL_GAP_PX * (HEALTH_CELL_COUNT - 1)) / HEALTH_CELL_COUNT;
  for (let i = 0; i < HEALTH_CELL_COUNT; i++) {
    const x = i * (cellW + CELL_GAP_PX);
    ctx.fillStyle = i < litCount ? LIT_FILL : EMPTY_FILL;
    ctx.fillRect(Math.round(x), 0, Math.round(cellW), TEX_H);
  }
  texture.update();
}

/** 单位/建筑头顶血量条（10 格红色分段） */
export class HealthBarSystem {
  private bars = new Map<EntityId, HealthBarMeshes>();

  constructor(private scene: Scene) {}

  update(world: ECSWorld, ctx: HealthBarContext): void {
    const active = new Set<EntityId>();

    const unitEntities = world.query('transform', 'unit', 'health', 'renderable');
    for (const id of unitEntities) {
      const unit = world.getComponent(id, 'unit')!;
      const health = world.getComponent(id, 'health')!;
      if (health.isDead) continue;
      if (HIDE_WHEN_FULL_HEALTH && health.current >= health.max) continue;

      active.add(id);
      const transform = world.getComponent(id, 'transform')!;
      const renderable = world.getComponent(id, 'renderable')!;
      const metrics = measureUnitRenderedMetrics(
        renderable,
        transform.position.y,
        unit,
        ctx.mode,
        id,
        ctx.possessedId,
      );
      const barY = healthBarWorldY(
        renderable,
        transform.position.y,
        unit,
        ctx.mode,
        id,
        ctx.possessedId,
        BAR_OFFSET_ABOVE_HEAD,
      );
      this.updateBar(
        id,
        transform.position.x,
        barY,
        transform.position.z,
        metrics.displayHeight,
        health,
      );
    }

    const buildingEntities = world.query('transform', 'building', 'health', 'renderable');
    for (const id of buildingEntities) {
      const building = world.getComponent(id, 'building')!;
      const health = world.getComponent(id, 'health')!;
      if (health.isDead) continue;
      if (HIDE_WHEN_FULL_HEALTH && health.current >= health.max) continue;

      active.add(id);
      const transform = world.getComponent(id, 'transform')!;
      const barY = transform.position.y + building.radius * 1.2;
      this.updateBar(
        id,
        transform.position.x,
        barY,
        transform.position.z,
        building.radius * 1.5,
        health,
      );
    }

    for (const [id, bar] of this.bars) {
      if (!active.has(id)) {
        bar.mesh.setEnabled(false);
      }
    }
  }

  private updateBar(
    id: EntityId,
    x: number,
    y: number,
    z: number,
    displayHeight: number,
    health: Health,
  ): void {
    const bar = this.ensureBar(id);
    const barWidth = Math.max(1.1, displayHeight * 0.9);

    bar.mesh.setEnabled(true);
    bar.mesh.position.set(x, y, z);
    bar.mesh.scaling.set(barWidth, 1, 1);

    const litCount = healthLitCellCount(health);
    if (litCount !== bar.lastLitCount) {
      drawHealthCells(bar.texture, litCount);
      bar.lastLitCount = litCount;
    }
  }

  private ensureBar(entityId: EntityId): HealthBarMeshes {
    let bar = this.bars.get(entityId);
    if (bar) return bar;

    const texture = new DynamicTexture(
      `healthbar_tex_${entityId}`,
      { width: TEX_W, height: TEX_H },
      this.scene,
      false,
    );
    texture.hasAlpha = true;

    const mat = new StandardMaterial(`healthbar_mat_${entityId}`, this.scene);
    mat.diffuseTexture = texture;
    mat.emissiveTexture = texture;
    mat.emissiveColor = Color3.White();
    mat.specularColor = Color3.Black();
    mat.disableLighting = true;
    mat.backFaceCulling = false;
    mat.useAlphaFromDiffuseTexture = true;

    const mesh = MeshBuilder.CreatePlane(
      `healthbar_${entityId}`,
      { width: 1, height: BAR_HEIGHT },
      this.scene,
    );
    mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
    mesh.isPickable = false;
    mesh.renderingGroupId = 2;
    mesh.material = mat;

    drawHealthCells(texture, HEALTH_CELL_COUNT);
    bar = { mesh, texture, lastLitCount: HEALTH_CELL_COUNT };
    this.bars.set(entityId, bar);
    return bar;
  }

  dispose(): void {
    for (const bar of this.bars.values()) {
      bar.texture.dispose();
      bar.mesh.material?.dispose();
      bar.mesh.dispose();
    }
    this.bars.clear();
  }
}
