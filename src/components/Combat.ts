import type { DamageType } from '../combat/DamageTypes';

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
