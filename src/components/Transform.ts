import type { Vec3 } from '../core/types';

/** 空间变换：位置 + 水平朝向 */
export interface Transform {
  position: Vec3;
  /** 绕 Y 轴朝向（弧度） */
  yaw: number;
}

export function createTransform(x = 0, y = 0, z = 0, yaw = 0): Transform {
  return {
    position: { x, y, z },
    yaw,
  };
}

/** 从 yaw 得到水平前向向量 */
export function forwardFromYaw(yaw: number): Vec3 {
  return {
    x: Math.sin(yaw),
    y: 0,
    z: Math.cos(yaw),
  };
}

/** 从 yaw 得到水平右向向量 */
export function rightFromYaw(yaw: number): Vec3 {
  return {
    x: Math.cos(yaw),
    y: 0,
    z: -Math.sin(yaw),
  };
}
