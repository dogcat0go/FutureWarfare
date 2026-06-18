/**
 * 战略模式视觉配置
 * 显示尺寸由 UnitDefinition 的 radius × heightScale 决定（与胶囊占位一致），不再额外放大。
 */
export const RtsViewConfig = {
  /** @deprecated RTS 不再使用全局倍率，保留 1 兼容旧引用 */
  globalModelScale: 1,
};
