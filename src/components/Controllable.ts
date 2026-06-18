/** 玩家可接管标记 */
export interface Controllable {
  /** 是否正被玩家 FPS 操控 */
  possessed: boolean;
}

export function createControllable(): Controllable {
  return { possessed: false };
}
