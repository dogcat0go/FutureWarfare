import type { Faction } from '../core/types';

export type BuildingType = 'hq' | 'barracks' | 'anti_air';

export interface Building {
  type: BuildingType;
  faction: Faction;
  displayName: string;
  /** 占地半径 (m) */
  radius: number;
}

export function createBuilding(
  type: BuildingType,
  faction: Faction,
  displayName: string,
  radius: number,
): Building {
  return { type, faction, displayName, radius };
}
