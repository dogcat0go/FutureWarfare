import type { AbstractMesh, TransformNode } from '@babylonjs/core';

/** 渲染绑定（逻辑层与 Babylon 网格的桥接） */
export interface Renderable {
  root: TransformNode | null;
  /** @deprecated 使用 root */
  mesh: TransformNode | null;
  /** 战略模式 Billboard 切图 */
  rtsBillboard: AbstractMesh | null;
  instanced: boolean;
  /** 逻辑中心 Y 到 glTF 根节点 Y 的偏移（外部模型脚底对齐用，胶囊占位为 0） */
  visualOffsetY: number;
  usesExternalModel: boolean;
  /** 归一化后的 3D 模型基础缩放 */
  baseModelScale: { x: number; y: number; z: number };
  /** FPS 模式缩放系数 */
  fpsModelScale: number;
  /** RTS 模式缩放系数 */
  rtsModelScale: number;
  /** 模型网格相对逻辑 yaw 的固定偏移（弧度） */
  modelYawOffset: number;
  /** 归一化后 wrapper 本地 Y 偏移（使脚底对齐原点），同步位置时必须保留 */
  modelFootOffsetY: number;
  /** 渲染相对逻辑中心的额外 Y 抬升（米），空中单位视觉高度用 */
  visualAltitudeOffset: number;
}

export function createRenderable(root: TransformNode | null = null): Renderable {
  return {
    root,
    mesh: root,
    rtsBillboard: null,
    instanced: false,
    visualOffsetY: 0,
    usesExternalModel: false,
    baseModelScale: { x: 1, y: 1, z: 1 },
    fpsModelScale: 0.55,
    rtsModelScale: 1,
    modelYawOffset: 0,
    modelFootOffsetY: 0,
    visualAltitudeOffset: 0,
  };
}
