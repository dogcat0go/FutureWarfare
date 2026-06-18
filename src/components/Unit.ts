import type { Faction } from '../core/types';

/** 单位元数据（对应兵种配置） */
export interface Unit {
  definitionId: string;
  displayName: string;
  faction: Faction;
  /** 碰撞半径 (m) */
  radius: number;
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
): Unit {
  return {
    definitionId,
    displayName,
    faction,
    radius,
    mass,
    selected: false,
  };
}
