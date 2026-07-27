import type { Unit, UnitCategory } from '../components/Unit';
import type { Renderable } from '../components/Renderable';
import { GameModeType } from '../core/types';
import { fpsDisplayModelScale } from '../core/FpsViewConfig';
import { measureWorldExtents } from '../units/UnitModelLoader';

/** 选中环外半径 = visualFootprintRadius × 此系数（相对外观再外扩一圈） */
export const SELECTION_RING_OUTER_SCALE = 1.5;
/** 选中环环带固定宽度（米），不随单位直径缩放 */
export const SELECTION_RING_WIDTH = 0.10;

export interface UnitRenderedMetrics {
  /** 渲染后模型头顶世界 Y */
  topWorldY: number;
  /** 脚底到头顶的渲染高度（米） */
  displayHeight: number;
}

/**
 * 从水平包围盒半轴估算视觉 footprint 半径。
 * 坦克等炮管拉长一轴时，以短轴为车体宽度、长轴部分贡献，避免整根炮管 AABB 拉爆。
 */
function horizontalFootprintFromHalfAxes(
  category: UnitCategory,
  halfX: number,
  halfZ: number,
): number {
  const shortHalf = Math.min(halfX, halfZ);
  const longHalf = Math.max(halfX, halfZ);

  if (category === 'tank' && longHalf > shortHalf * 1.25) {
    return shortHalf + (longHalf - shortHalf) * 0.45;
  }

  return longHalf;
}

/**
 * 单位水平视觉 footprint 半径（米）：max(碰撞半径, mesh 水平包围盒半径)。
 * 用于选中环、UI 等需贴合「看得见的外观」的逻辑。
 */
export function visualFootprintRadius(
  unit: Unit,
  renderable?: Renderable,
): number {
  const logicRadius = unit.radius;

  if (!renderable?.root?.isEnabled()) {
    return logicRadius;
  }

  const ext = measureWorldExtents(renderable.root);
  const halfX = ext.size.x * 0.5;
  const halfZ = ext.size.z * 0.5;

  if (!Number.isFinite(halfX) || !Number.isFinite(halfZ)) {
    return logicRadius;
  }

  const meshRadius = horizontalFootprintFromHalfAxes(unit.category, halfX, halfZ);
  return Math.max(logicRadius, meshRadius);
}

/** 单位脚底世界 Y（跟随视觉 mesh） */
export function unitFeetWorldY(
  centerY: number,
  unit: Unit,
  renderable?: Renderable,
): number {
  const visualLift = renderable?.visualAltitudeOffset ?? 0;
  if (renderable?.usesExternalModel) {
    return centerY + renderable.visualOffsetY + visualLift;
  }
  return centerY - unit.capsuleHalfHeight + visualLift;
}

/** 当前模式下 glTF 相对配置高度的显示缩放 */
export function unitDisplayModelScale(
  renderable: Renderable | undefined,
  mode: GameModeType,
  entityId: number,
  possessedId: number | null,
): number {
  if (!renderable?.usesExternalModel) return 1;
  if (mode === GameModeType.FPS && entityId === possessedId) {
    return fpsDisplayModelScale(renderable.rtsModelScale, renderable.fpsModelScale);
  }
  return renderable.rtsModelScale;
}

/** 从 Babylon 根节点读取实际渲染尺寸（与 RenderSyncSystem 同步后的结果一致） */
export function measureUnitRenderedMetrics(
  renderable: Renderable,
  centerY: number,
  unit: Unit,
  mode: GameModeType,
  entityId: number,
  possessedId: number | null,
): UnitRenderedMetrics {
  const feetY = unitFeetWorldY(centerY, unit, renderable);

  if (renderable.root?.isEnabled()) {
    const ext = measureWorldExtents(renderable.root);
    if (Number.isFinite(ext.max.y)) {
      return {
        topWorldY: ext.max.y,
        displayHeight: Math.max(ext.max.y - feetY, ext.size.y),
      };
    }
  }

  const scale = unitDisplayModelScale(renderable, mode, entityId, possessedId);
  const displayHeight = unit.capsuleHalfHeight * 2 * scale;
  return {
    topWorldY: feetY + displayHeight,
    displayHeight,
  };
}

/**
 * 血条世界 Y = 人物实际渲染头顶 + offsetAboveHead
 */
export function healthBarWorldY(
  renderable: Renderable,
  centerY: number,
  unit: Unit,
  mode: GameModeType,
  entityId: number,
  possessedId: number | null,
  offsetAboveHead: number,
): number {
  const metrics = measureUnitRenderedMetrics(
    renderable,
    centerY,
    unit,
    mode,
    entityId,
    possessedId,
  );
  return metrics.topWorldY + offsetAboveHead;
}
