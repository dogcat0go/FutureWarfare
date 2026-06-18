import type { AbstractMesh, TransformNode } from '@babylonjs/core';

/** 渲染绑定（逻辑层与 Babylon 网格的桥接） */
export interface Renderable {
  root: TransformNode | null;
  /** @deprecated 使用 root */
  mesh: TransformNode | null;
  /** 战略模式 Billboard 切图 */
  rtsBillboard: AbstractMesh | null;
  instanced: boolean;
  /** 逻辑位置 Y 到 3D 模型脚底的偏移 */
  visualOffsetY: number;
  usesExternalModel: boolean;
  /** 归一化后的 3D 模型基础缩放 */
  baseModelScale: { x: number; y: number; z: number };
  /** FPS 模式缩放系数 */
  fpsModelScale: number;
  /** RTS 模式缩放系数 */
  rtsModelScale: number;
  /** 模型朝向修正（弧度） */
  modelYawOffset: number;
  /** 归一化后 wrapper 本地 Y 偏移（使脚底对齐原点），同步位置时必须保留 */
  modelFootOffsetY: number;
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
  };
}
