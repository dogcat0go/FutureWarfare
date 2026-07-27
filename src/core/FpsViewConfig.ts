/**
 * FPS 战术视角配置
 *
 * 相机高度：改 eyeHeight（第一人称）或 thirdPersonHeight（第三人称观察点）
 * 模型大小：第三人称用 RTS 尺寸；第一人称改 UnitDefinition.visual.fpsModelScale
 */
export type FpsViewMode = 'firstPerson' | 'thirdPerson';

export const FpsViewConfig = {
  /** 第一人称：相机高度（米，相对 transform.position 站立中心） */
  eyeHeight: 10.55,
  /** 射击射线起点高度（相对站立中心，通常略低于 eyeHeight） */
  muzzleHeight: 1.45,
  /** 垂直 FOV（弧度） */
  fov: 1.22,
  mouseSensitivity: 0.002,
  pitchLimit: Math.PI / 2 - 0.1,
  sprintMultiplier: 1.25,

  /**
   * firstPerson：纯准心，隐藏身体（或 showPossessedBody 开启时显示缩小模型）
   * thirdPerson：越肩视角，显示完整人物 + 枪械（推荐）
   */
  viewMode: 'thirdPerson' as FpsViewMode,

  /** 第一人称是否渲染身体（viewMode=firstPerson 时有效） */
  showPossessedBody: false,

  /** 第三人称：相机在人物后方距离（米） */
  thirdPersonDistance: 3.2,
  /** 第三人称：相机相对站立中心的额外高度（米） */
  thirdPersonHeight: 0.35,
  /** 第三人称：相机右肩偏移（米，正值=偏右） */
  thirdPersonShoulder: 0.55,
  /** 第三人称：角色枢轴高度（观察中心，相对站立中心） */
  thirdPersonPivotHeight: 0.55,
};

/** 第三人称模式下是否应显示完整 glTF 身体 */
export function fpsShouldShowBody(): boolean {
  return (
    FpsViewConfig.viewMode === 'thirdPerson' || FpsViewConfig.showPossessedBody
  );
}

/** FPS 下被操控单位使用的模型缩放系数（相对 baseModelScale） */
export function fpsDisplayModelScale(
  rtsModelScale: number,
  fpsModelScale: number,
): number {
  return FpsViewConfig.viewMode === 'thirdPerson' ? rtsModelScale : fpsModelScale;
}
