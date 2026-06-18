import type { Vec3 } from '../core/types';
import { vec3 } from '../core/types';

/**
 * 运动学组件
 *
 * 采用「速度 + 加速度」积分模型：
 *   v(t+dt) = v(t) + a * dt  （受 maxSpeed 限制）
 *   p(t+dt) = p(t) + v * dt
 *   yaw(t+dt) = yaw(t) + ω * dt  （受 maxAngularSpeed 限制）
 *
 * ω = angularVelocity（角速度，rad/s）
 */
export interface Movement {
  /** 当前线速度 (m/s) */
  velocity: Vec3;
  /** 当前角速度 (rad/s)，绕 Y 轴 */
  angularVelocity: number;
  /** 本帧待施加的线加速度 (m/s²) */
  acceleration: Vec3;
  /** 本帧待施加的角加速度 (rad/s²) */
  angularAcceleration: number;

  /** 最大线速度 (m/s) */
  maxSpeed: number;
  /** 最大线加速度 (m/s²) */
  maxAcceleration: number;
  /** 最大角速度 (rad/s) */
  maxAngularSpeed: number;
  /** 最大角加速度 (rad/s²) */
  maxAngularAcceleration: number;

  /** 线性阻尼系数 (0~1)，每帧速度衰减 */
  linearDamping: number;
  /** 角阻尼系数 (0~1) */
  angularDamping: number;

  /** RTS 模式下的目标点（有值时 AI/指令驱动移动） */
  moveTarget: Vec3 | null;
  /** RTS 模式下的目标朝向 */
  faceTarget: Vec3 | null;
}

export function createMovement(opts: Partial<Movement> = {}): Movement {
  return {
    velocity: vec3(),
    angularVelocity: 0,
    acceleration: vec3(),
    angularAcceleration: 0,
    maxSpeed: opts.maxSpeed ?? 5,
    maxAcceleration: opts.maxAcceleration ?? 12,
    maxAngularSpeed: opts.maxAngularSpeed ?? 3,
    maxAngularAcceleration: opts.maxAngularAcceleration ?? 8,
    linearDamping: opts.linearDamping ?? 0.92,
    angularDamping: opts.angularDamping ?? 0.85,
    moveTarget: null,
    faceTarget: null,
  };
}

/** 将「每帧阻尼系数」转为与帧率无关的 dt 阻尼（以 60fps 为参考） */
export function dampForDt(dampingPerFrameAt60: number, dt: number): number {
  return Math.pow(dampingPerFrameAt60, dt * 60);
}

/** 重置本帧累积的加速度（每帧开始时调用） */
export function resetFrameAcceleration(m: Movement): void {
  m.acceleration = vec3();
  m.angularAcceleration = 0;
}

/** 施加线加速度，自动钳制到 maxAcceleration */
export function applyAcceleration(m: Movement, accel: Vec3): void {
  const ax = Math.max(-m.maxAcceleration, Math.min(m.maxAcceleration, accel.x));
  const ay = Math.max(-m.maxAcceleration, Math.min(m.maxAcceleration, accel.y));
  const az = Math.max(-m.maxAcceleration, Math.min(m.maxAcceleration, accel.z));
  m.acceleration.x += ax;
  m.acceleration.y += ay;
  m.acceleration.z += az;
}

/** 施加角加速度 */
export function applyAngularAcceleration(m: Movement, alpha: number): void {
  const clamped = Math.max(
    -m.maxAngularAcceleration,
    Math.min(m.maxAngularAcceleration, alpha),
  );
  m.angularAcceleration += clamped;
}
