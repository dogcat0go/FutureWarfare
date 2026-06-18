/** 生命值与护甲 */
export interface Health {
  current: number;
  max: number;
  /** 护甲值：参与伤害减免计算 */
  armor: number;
  /** 是否已死亡 */
  isDead: boolean;
}

export function createHealth(max: number, armor = 0): Health {
  return {
    current: max,
    max,
    armor,
    isDead: false,
  };
}

export function healthRatio(h: Health): number {
  return h.max > 0 ? h.current / h.max : 0;
}
