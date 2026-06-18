import { Matrix, Vector3, AbstractMesh, type Camera, type Engine, type Scene, type TransformNode } from '@babylonjs/core';

export interface ScreenRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
  z: number;
}

/** 世界坐标 → Babylon 拾取/渲染坐标（与 scene.pick 一致） */
export function projectWorldToScreen(
  worldPos: Vector3,
  scene: Scene,
  camera: Camera,
  engine: Engine,
): ScreenPoint {
  const viewport = camera.viewport.toGlobal(
    engine.getRenderWidth(),
    engine.getRenderHeight(),
  );
  const screen = Vector3.Project(
    worldPos,
    Matrix.Identity(),
    scene.getTransformMatrix(),
    viewport,
  );
  return { x: screen.x, y: screen.y, z: screen.z };
}

/** 单位是否在相机前方（可见） */
export function isInFrontOfCamera(
  worldPos: Vector3,
  camera: Camera,
): boolean {
  const view = Vector3.TransformCoordinates(worldPos, camera.getViewMatrix());
  return view.z <= 0;
}

/** mesh 在屏幕空间的包围盒（pick 坐标系） */
export function getMeshScreenBounds(
  mesh: AbstractMesh,
  scene: Scene,
  camera: Camera,
  engine: Engine,
): ScreenRect | null {
  mesh.computeWorldMatrix(true);
  const bi = mesh.getBoundingInfo();
  if (!bi) return null;

  const corners = bi.boundingBox.vectorsWorld;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;

  for (const corner of corners) {
    const s = projectWorldToScreen(corner, scene, camera, engine);
    if (s.z < 0 || s.z > 1) continue;
    any = true;
    minX = Math.min(minX, s.x);
    minY = Math.min(minY, s.y);
    maxX = Math.max(maxX, s.x);
    maxY = Math.max(maxY, s.y);
  }

  if (!any) return null;
  return { minX, minY, maxX, maxY };
}

/** 单位根节点（含 glTF 子 mesh）的屏幕包围盒 */
export function getNodeScreenBounds(
  root: TransformNode,
  scene: Scene,
  camera: Camera,
  engine: Engine,
): ScreenRect | null {
  const meshes = root instanceof AbstractMesh
    ? [root, ...root.getChildMeshes(false)]
    : root.getChildMeshes(false);

  if (meshes.length === 0) return null;

  let combined: ScreenRect | null = null;
  for (const mesh of meshes) {
    const rect = getMeshScreenBounds(mesh, scene, camera, engine);
    if (!rect) continue;
    if (!combined) {
      combined = { ...rect };
    } else {
      combined = {
        minX: Math.min(combined.minX, rect.minX),
        minY: Math.min(combined.minY, rect.minY),
        maxX: Math.max(combined.maxX, rect.maxX),
        maxY: Math.max(combined.maxY, rect.maxY),
      };
    }
  }
  return combined;
}

/** 两个屏幕矩形是否相交 */
export function screenRectsOverlap(a: ScreenRect, b: ScreenRect): boolean {
  return !(
    a.maxX < b.minX ||
    a.minX > b.maxX ||
    a.maxY < b.minY ||
    a.minY > b.maxY
  );
}

export function normalizeScreenRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): ScreenRect {
  return {
    minX: Math.min(x1, x2),
    minY: Math.min(y1, y2),
    maxX: Math.max(x1, x2),
    maxY: Math.max(y1, y2),
  };
}
