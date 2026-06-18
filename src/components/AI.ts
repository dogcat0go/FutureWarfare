import type { Vec3 } from '../core/types';

export enum AIState {
  Idle = 'idle',
  MoveTo = 'move_to',
  Attack = 'attack',
  Hold = 'hold',
}

/** 简易 AI 状态机 */
export interface AI {
  state: AIState;
  /** 巡逻/进攻目标点 */
  waypoint: Vec3 | null;
  /** 攻击目标 */
  attackTargetId: number | null;
  /** 感知半径 */
  aggroRange: number;
}

export function createAI(aggroRange = 25): AI {
  return {
    state: AIState.Idle,
    waypoint: null,
    attackTargetId: null,
    aggroRange,
  };
}
