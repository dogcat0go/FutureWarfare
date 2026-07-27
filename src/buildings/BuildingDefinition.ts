import type { WeaponSpec } from '../components/Combat';
import { DamageType } from '../combat/DamageTypes';
import type { BuildingType } from '../components/Building';

export interface BuildingDefinition {
  type: BuildingType;
  displayName: string;
  health: number;
  armor: number;
  radius: number;
  width: number;
  height: number;
  depth: number;
  color: [number, number, number];
  weapon?: WeaponSpec;
}

export const BUILDING_DEFINITIONS: Record<BuildingType, BuildingDefinition> = {
  hq: {
    type: 'hq',
    displayName: '基地',
    health: 2000,
    armor: 30,
    radius: 3.5,
    width: 7,
    height: 4,
    depth: 7,
    color: [0.45, 0.5, 0.55],
  },
  barracks: {
    type: 'barracks',
    displayName: '兵营',
    health: 600,
    armor: 15,
    radius: 2.5,
    width: 5,
    height: 3,
    depth: 4,
    color: [0.4, 0.45, 0.5],
  },
  anti_air: {
    type: 'anti_air',
    displayName: '防空炮塔',
    health: 400,
    armor: 20,
    radius: 1.8,
    width: 3,
    height: 3.5,
    depth: 3,
    color: [0.5, 0.52, 0.58],
    weapon: {
      id: 'aa_cannon',
      name: '防空炮',
      damage: 55,
      damageType: DamageType.Kinetic,
      fireRate: 2.5,
      range: 65,
      spread: 0.01,
      armorPenetration: 0.4,
      projectileProfileId: 'aa_shell',
      canTargetAir: true,
      canTargetGround: false,
    },
  },
};
