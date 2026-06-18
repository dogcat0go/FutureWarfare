/**
 * FPS 战术视角全局配置（类似三角洲：第一人称 + 屏幕中心准心）
 *
 * 单位模型大小：在 UnitDefinition.visual.fpsModelScale 按兵种单独设置；
 * 仅当 showPossessedBody 为 true 时会在第一人称下渲染该缩放后的全身模型。
 */
export const FpsViewConfig = {
  /** 垂直 FOV（弧度），约 70° ≈ 1.22 */
  fov: 1.22,
  /** 眼睛高度（米，相对逻辑站立点） */
  eyeHeight: 1.55,
  /** 鼠标灵敏度 */
  mouseSensitivity: 0.002,
  /** 俯仰角上限（弧度） */
  pitchLimit: Math.PI / 2 - 0.1,
  /** 第一人称是否显示被操控单位的全身 glTF（false = 纯准心视角） */
  showPossessedBody: false,
  /** 冲刺速度倍率 */
  sprintMultiplier: 1.25,
};
