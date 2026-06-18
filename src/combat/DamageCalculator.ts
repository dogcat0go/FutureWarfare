import {
  DamageType,
  type DamageEvent,
  type DamageResult,
} from './DamageTypes';

/**
 * 伤害结算器
 *
 * 公式概要：
 * 1. 距离衰减：finalBase = baseDamage * clamp(1 - (rangeFactor - 1) * 0.5, 0.2, 1)
 * 2. 有效护甲：effectiveArmor = armor * (1 - armorPenetration)
 * 3. 类型修正：
 *    - Kinetic:  减免 = effectiveArmor / (effectiveArmor + 100)
 *    - Explosive: 减免 = effectiveArmor / (effectiveArmor + 50)  （对护甲效率低）
 *    - Energy:   减免 = effectiveArmor / (effectiveArmor + 150) （对护甲效率高）
 * 4. 最终伤害 = finalBase * (1 - 减免) * 暴击倍率
 */
export class DamageCalculator {
  static compute(event: DamageEvent): DamageResult {
    const rangeFactor = Math.max(0, event.rangeFactor);
    const distanceMult = this.distanceMultiplier(rangeFactor);
    let raw = event.baseDamage * distanceMult;

    const critMult = event.isCritical ? (event.criticalMultiplier ?? 1.5) : 1;
    raw *= critMult;

    const effectiveArmor = event.targetArmor * (1 - event.armorPenetration);
    const mitigation = this.mitigationRatio(effectiveArmor, event.damageType);
    const mitigated = raw * mitigation;
    const finalDamage = Math.max(1, Math.round(raw - mitigated));

    return {
      rawDamage: raw,
      mitigatedDamage: mitigated,
      finalDamage,
      wasBlocked: mitigation > 0.7,
    };
  }

  private static distanceMultiplier(rangeFactor: number): number {
    if (rangeFactor <= 1) return 1;
    return Math.max(0.2, 1 - (rangeFactor - 1) * 0.5);
  }

  private static mitigationRatio(armor: number, type: DamageType): number {
    const divisor = type === DamageType.Explosive ? 50
      : type === DamageType.Energy ? 150
      : 100;
    return armor / (armor + divisor);
  }
}
