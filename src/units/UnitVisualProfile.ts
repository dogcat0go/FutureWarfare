/** 单位视觉/建模配置（与战斗数值分离，便于后期换模型） */
export type UnitMeshKind =
  | 'capsule'
  | 'box'
  | 'cylinder';

export interface UnitVisualProfile {
  /** 当前使用的几何体类型；后期可扩展为 gltf 等 */
  meshKind: UnitMeshKind;
  /** 相对 radius 的高度倍率 */
  heightScale: number;
  /** 相对 radius 的宽度倍率 */
  widthScale: number;
  /** 主体颜色 [r,g,b] 0~1 */
  color: [number, number, number];
  /**
   * 外部模型路径（Vite public 目录，如 '/models/Swat.glb'）
   */
  modelPath?: string;
  /** 在自动归一化高度上的额外倍率（千兵规模建议 0.8~1.2 微调） */
  modelScale?: number;
  /** FPS 模式 3D 模型额外缩放（仅 showPossessedBody 开启时生效，建议 0.35~0.55） */
  fpsModelScale?: number;
  /** RTS 模式 3D 模型额外缩放 */
  rtsModelScale?: number;
  /** 模型本地朝向修正（弧度），Quaternius 等常需 Math.PI 翻转 */
  modelYawOffset?: number;
  /** RTS 切图宽度 = radius × 该系数（已弃用，保留兼容） */
  rtsBillboardWidthFactor?: number;
  /** RTS 切图高度 = radius × heightScale × 该系数 */
  rtsBillboardHeightFactor?: number;
  /** 可选：RTS 切图 PNG 路径（将来替换程序生成的剪影） */
  rtsSpritePath?: string;
}

export const DEFAULT_VISUAL: UnitVisualProfile = {
  meshKind: 'capsule',
  heightScale: 3.2,
  widthScale: 0.55,
  color: [0.5, 0.5, 0.5],
};
