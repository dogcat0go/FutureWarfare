/** 伤害类型 */
export enum DamageType {
  Kinetic = 'kinetic',
  Explosive = 'explosive',
  Energy = 'energy',
}

/** 一次伤害事件的输入参数 */
export interface DamageEvent {
  /** 基础伤害值 */
  baseDamage: number;
  damageType: DamageType;
  /** 护甲穿透 0~1 */
  armorPenetration: number;
  /** 目标当前护甲 */
  targetArmor: number;
  /** 距离衰减：实际距离 / 武器有效射程，>1 时伤害降低 */
  rangeFactor: number;
  /** 是否暴击 */
  isCritical?: boolean;
  criticalMultiplier?: number;
}

/** 伤害结算结果 */
export interface DamageResult {
  rawDamage: number;
  mitigatedDamage: number;
  finalDamage: number;
  wasBlocked: boolean;
}
