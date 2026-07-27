import type { DamageType } from '../combat/DamageTypes';
import type { UnitCategory } from './Unit';

/** 武器定义 */
export interface WeaponSpec {
  id: string;
  name: string;
  damage: number;
  damageType: DamageType;
  /** 每秒射击次数 */
  fireRate: number;
  range: number;
  /** 散布角度（弧度） */
  spread: number;
  /** 护甲穿透系数 0~1 */
  armorPenetration: number;
  /** 弹体配置 ID，见 ProjectileProfiles */
  projectileProfileId: string;
  /** 爆炸溅射半径 (m)；>0 时在发射时确定的落点按范围结算伤害 */
  explosionRadius?: number;
  /** 默认 true：可攻击地面单位与建筑 */
  canTargetGround?: boolean;
  /** 默认 false：是否可攻击空中单位 */
  canTargetAir?: boolean;
  /** 对特定目标类别的伤害倍率 */
  damageMultipliers?: Partial<Record<UnitCategory | 'building', number>>;
}

/** 战斗组件 */
export interface Combat {
  weapon: WeaponSpec;
  /** 上次射击时间戳 (ms) */
  lastFireTime: number;
  /** 当前装填/冷却剩余 (s)，预留扩展 */
  cooldown: number;
  /** 攻击目标实体 ID */
  targetId: number | null;
}

export function createCombat(weapon: WeaponSpec): Combat {
  return {
    weapon,
    lastFireTime: 0,
    cooldown: 0,
    targetId: null,
  };
}

export function canFire(combat: Combat, now: number): boolean {
  const interval = 1000 / combat.weapon.fireRate;
  return now - combat.lastFireTime >= interval && combat.cooldown <= 0;
}

export function markFired(combat: Combat, now: number): void {
  combat.lastFireTime = now;
}
