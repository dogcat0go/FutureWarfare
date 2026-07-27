import {
  Color3,
  Color4,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  Scene,
  StandardMaterial,
  Texture,
  Vector3,
} from '@babylonjs/core';

/** 主网格单元（米），纹理每格重复一次 */
export const DEBUG_GRID_CELL_METERS = 10;
/** 次级线间隔（米） */
const MID_LINE_METERS = 5;
/** 最密线间隔（米） */
const MINOR_LINE_METERS = 1;
const TEXTURE_PX = 512;
const AXIS_HALF_EXTENT = 85;

let sharedMaterial: StandardMaterial | null = null;
let axisRoot: Mesh | null = null;

function drawGridTexture(dt: DynamicTexture): void {
  const ctx = dt.getContext() as CanvasRenderingContext2D;
  const ppm = TEXTURE_PX / DEBUG_GRID_CELL_METERS;

  ctx.fillStyle = '#1c2229';
  ctx.fillRect(0, 0, TEXTURE_PX, TEXTURE_PX);

  for (let m = 0; m <= DEBUG_GRID_CELL_METERS; m += MINOR_LINE_METERS) {
    const p = Math.round(m * ppm);
    const isEdge = m === 0 || m === DEBUG_GRID_CELL_METERS;
    const isMid = m % MID_LINE_METERS === 0;
    ctx.strokeStyle = isEdge ? '#6d8094' : isMid ? '#3f4d5c' : '#2c3540';
    ctx.lineWidth = isEdge ? 2 : isMid ? 1.25 : 0.75;

    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, TEXTURE_PX);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(TEXTURE_PX, p);
    ctx.stroke();
  }

  ctx.fillStyle = '#9eb4c8';
  ctx.font = 'bold 20px Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`${DEBUG_GRID_CELL_METERS}m`, 3, 3);
}

function lineColor(r: number, g: number, b: number): Color4 {
  return new Color4(r, g, b, 1);
}

/** 世界坐标对齐的调试地面材质（XZ 每米 1 格细分，每 10m 重复并标注） */
export function getDebugGroundMaterial(scene: Scene): StandardMaterial {
  if (sharedMaterial) {
    return sharedMaterial;
  }

  const dt = new DynamicTexture('debugGroundGridTex', TEXTURE_PX, scene, false);
  drawGridTexture(dt);
  dt.update();
  dt.wrapU = Texture.WRAP_ADDRESSMODE;
  dt.wrapV = Texture.WRAP_ADDRESSMODE;

  const mat = new StandardMaterial('debugGroundGridMat', scene);
  mat.diffuseTexture = dt;
  mat.diffuseColor = new Color3(1, 1, 1);
  mat.specularColor = new Color3(0.02, 0.02, 0.02);
  mat.emissiveColor = new Color3(0.04, 0.04, 0.05);
  mat.backFaceCulling = false;

  sharedMaterial = mat;
  return mat;
}

function axisPoint(x: number, y: number, z: number): Vector3 {
  return new Vector3(x, y, z);
}

/** 原点 X/Z 轴与刻度，便于对照世界坐标与距离 */
export function ensureDebugAxisOverlay(scene: Scene, surfaceY = 0): void {
  if (axisRoot && !axisRoot.isDisposed()) return;

  const y = surfaceY + 0.04;
  axisRoot = new Mesh('debugAxisRoot', scene);

  const xColor = lineColor(0.95, 0.28, 0.28);
  const xAxis = MeshBuilder.CreateLines(
    'debugAxisX',
    {
      points: [
        axisPoint(-AXIS_HALF_EXTENT, y, 0),
        axisPoint(AXIS_HALF_EXTENT, y, 0),
      ],
      colors: [xColor, xColor],
    },
    scene,
  );
  xAxis.parent = axisRoot;
  xAxis.isPickable = false;

  const zColor = lineColor(0.35, 0.55, 0.95);
  const zAxis = MeshBuilder.CreateLines(
    'debugAxisZ',
    {
      points: [
        axisPoint(0, y, -AXIS_HALF_EXTENT),
        axisPoint(0, y, AXIS_HALF_EXTENT),
      ],
      colors: [zColor, zColor],
    },
    scene,
  );
  zAxis.parent = axisRoot;
  zAxis.isPickable = false;

  const tickHalf = 0.6;
  for (let m = -80; m <= 80; m += DEBUG_GRID_CELL_METERS) {
    if (m === 0) continue;
    const tickColor = lineColor(0.55, 0.62, 0.72);

    const xTick = MeshBuilder.CreateLines(
      `debugTickX_${m}`,
      {
        points: [
          axisPoint(m, y, -tickHalf),
          axisPoint(m, y, tickHalf),
        ],
        colors: [tickColor, tickColor],
      },
      scene,
    );
    xTick.parent = axisRoot;
    xTick.isPickable = false;

    const zTick = MeshBuilder.CreateLines(
      `debugTickZ_${m}`,
      {
        points: [
          axisPoint(-tickHalf, y, m),
          axisPoint(tickHalf, y, m),
        ],
        colors: [tickColor, tickColor],
      },
      scene,
    );
    zTick.parent = axisRoot;
    zTick.isPickable = false;
  }

  const originColor = lineColor(0.95, 0.85, 0.25);
  const originX = MeshBuilder.CreateLines(
    'debugAxisOriginX',
    {
      points: [axisPoint(-1.2, y, 0), axisPoint(1.2, y, 0)],
      colors: [originColor, originColor],
    },
    scene,
  );
  originX.parent = axisRoot;
  originX.isPickable = false;

  const originZ = MeshBuilder.CreateLines(
    'debugAxisOriginZ',
    {
      points: [axisPoint(0, y, -1.2), axisPoint(0, y, 1.2)],
      colors: [originColor, originColor],
    },
    scene,
  );
  originZ.parent = axisRoot;
  originZ.isPickable = false;

  axisRoot.isPickable = false;
}
