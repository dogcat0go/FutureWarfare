import type { Faction } from '../core/types';

export type TargetDomain = 'ground' | 'air';
export type UnitCategory = 'infantry' | 'tank' | 'aircraft';

/** 单位元数据（对应兵种配置） */
export interface Unit {
  definitionId: string;
  displayName: string;
  faction: Faction;
  category: UnitCategory;
  targetDomain: TargetDomain;
  /** 空中单位巡航高度（地表以上，米） */
  flightAltitude: number;
  /** 碰撞半径 (m) */
  radius: number;
  /** 胶囊半高 (m)，= radius × heightScale / 2，用于贴地与模型脚底对齐 */
  capsuleHalfHeight: number;
  /** 质量 (kg)，影响被推挤等，预留 */
  mass: number;
  /** 选中状态 */
  selected: boolean;
}

export function createUnit(
  definitionId: string,
  displayName: string,
  faction: Faction,
  radius = 0.5,
  mass = 70,
  capsuleHalfHeight = radius * 1.6,
  category: UnitCategory = 'infantry',
  targetDomain: TargetDomain = 'ground',
  flightAltitude = 0,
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
    selected: false,
  };
}
