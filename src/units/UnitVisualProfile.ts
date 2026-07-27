/** 单位视觉/建模配置（与战斗数值分离，便于后期换模型） */
export type UnitMeshKind =
  | 'capsule'
  | 'box'
  | 'cylinder'
  | 'triangle';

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
  /** 第一人称 FPS 模型缩放；第三人称自动使用 rtsModelScale */
  fpsModelScale?: number;
  /** RTS 模式 3D 模型额外缩放 */
  rtsModelScale?: number;
  /**
   * 模型网格相对逻辑朝向的固定偏移（弧度），显示 yaw = transform.yaw + modelYawOffset。
   * - 若移动时「背朝前进方向」，改为 0 或 Math.PI（两者相差 180°）
   * - Quaternius glTF 在正确归一化后通常用 0；仍侧向时可试 Math.PI / 2
   */
  modelYawOffset?: number;
  /** 模型脚底相对地表的额外抬升/下沉（米），微调 glTF 是否贴地 */
  groundOffsetY?: number;
  /**
   * 渲染相对逻辑中心的额外 Y 抬升（米），仅影响 mesh/血条，不影响碰撞与射程。
   * 空中单位常用：逻辑 flightAltitude 偏低便于玩法，视觉再抬高。
   */
  visualAltitudeOffset?: number;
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
