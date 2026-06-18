import {
  DynamicTexture,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  Color3,
  type Scene,
  type AbstractMesh,
} from '@babylonjs/core';
import type { UnitVisualProfile } from '../units/UnitVisualProfile';

/** 战略模式用的朝向相机切图（Billboard） */
export function createRtsBillboard(
  scene: Scene,
  name: string,
  displayName: string,
  visual: UnitVisualProfile,
  radius: number,
): AbstractMesh {
  const height = radius * visual.heightScale * (visual.rtsBillboardHeightFactor ?? 0.92);
  const width = radius * (visual.rtsBillboardWidthFactor ?? 2.1);

  const plane = MeshBuilder.CreatePlane(
    `${name}_rts_bb`,
    { width, height },
    scene,
  );
  plane.billboardMode = Mesh.BILLBOARDMODE_ALL;
  plane.isPickable = true;
  plane.renderingGroupId = 0;

  const mat = new StandardMaterial(`${name}_rts_bb_mat`, scene);
  mat.diffuseTexture = createBillboardTexture(scene, `${name}_rts_tex`, displayName, visual.color);
  mat.emissiveColor = new Color3(
    visual.color[0] * 0.25,
    visual.color[1] * 0.25,
    visual.color[2] * 0.25,
  );
  mat.specularColor = new Color3(0.05, 0.05, 0.05);
  mat.backFaceCulling = false;
  mat.disableLighting = true;
  plane.material = mat;

  return plane;
}

/** 绘制简易人物剪影切图（无 PNG 资源时的占位） */
function createBillboardTexture(
  scene: Scene,
  name: string,
  label: string,
  color: [number, number, number],
): DynamicTexture {
  const texW = 128;
  const texH = 192;
  const tex = new DynamicTexture(name, { width: texW, height: texH }, scene, false);

  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, texW, texH);

  const r = Math.round(color[0] * 255);
  const g = Math.round(color[1] * 255);
  const b = Math.round(color[2] * 255);
  const fill = `rgb(${r},${g},${b})`;
  const stroke = 'rgba(0,0,0,0.45)';

  ctx.fillStyle = fill;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 3;

  ctx.fillRect(36, 58, 56, 88);
  ctx.strokeRect(36, 58, 56, 88);

  ctx.beginPath();
  ctx.arc(64, 42, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillRect(44, 140, 16, 40);
  ctx.fillRect(68, 140, 16, 40);
  ctx.strokeRect(44, 140, 16, 40);
  ctx.strokeRect(68, 140, 16, 40);

  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label.slice(0, 2), 64, 178);

  tex.update();
  return tex;
}

/** 切图中心高度（相对地面） */
export function rtsBillboardCenterY(radius: number, visual: UnitVisualProfile): number {
  const height = radius * visual.heightScale * (visual.rtsBillboardHeightFactor ?? 0.92);
  return height * 0.5;
}
