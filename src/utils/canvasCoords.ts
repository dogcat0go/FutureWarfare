import type { Engine } from '@babylonjs/core';

/** 将浏览器 client 坐标转为 Babylon 拾取坐标（相对 canvas 渲染分辨率） */
export function clientToPickCoords(
  canvas: HTMLCanvasElement,
  engine: Engine,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  const renderWidth = engine.getRenderWidth();
  const renderHeight = engine.getRenderHeight();
  const x = ((clientX - rect.left) / rect.width) * renderWidth;
  const y = ((clientY - rect.top) / rect.height) * renderHeight;
  return { x, y };
}
