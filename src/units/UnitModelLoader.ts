import {
  AbstractMesh,
  Material,
  PBRMaterial,
  SceneLoader,
  StandardMaterial,
  TransformNode,
  Vector3,
  Color3,
  type AssetContainer,
  type Scene,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';

const containerCache = new Map<string, AssetContainer>();

export interface ModelExtents {
  min: Vector3;
  max: Vector3;
  size: Vector3;
  /** 世界包围盒最长边（用于归一化，避免 Y 轴极薄导致爆炸缩放） */
  maxAxis: number;
  center: Vector3;
}

export function parseModelPath(modelPath: string): { rootUrl: string; filename: string } {
  const normalized = modelPath.replace(/\\/g, '/');
  const slash = normalized.lastIndexOf('/');
  if (slash <= 0) {
    return { rootUrl: '/', filename: normalized.replace(/^\//, '') };
  }
  return {
    rootUrl: normalized.slice(0, slash + 1),
    filename: normalized.slice(slash + 1),
  };
}

export async function preloadUnitModel(scene: Scene, modelPath: string): Promise<void> {
  if (containerCache.has(modelPath)) return;
  const { rootUrl, filename } = parseModelPath(modelPath);
  const container = await SceneLoader.LoadAssetContainerAsync(rootUrl, filename, scene);
  containerCache.set(modelPath, container);
}

export async function preloadUnitModels(
  scene: Scene,
  paths: string[],
): Promise<{ loaded: string[]; failed: string[] }> {
  const loaded: string[] = [];
  const failed: string[] = [];
  for (const path of [...new Set(paths.filter(Boolean))]) {
    try {
      await preloadUnitModel(scene, path);
      loaded.push(path);
    } catch (err) {
      failed.push(path);
      console.error(`[UnitModelLoader] 预加载失败 ${path}:`, err);
    }
  }
  return { loaded, failed };
}

export function isModelPreloaded(modelPath: string): boolean {
  return containerCache.has(modelPath);
}

export interface NormalizedUnitModel {
  root: TransformNode;
  meshCount: number;
  displayHeight: number;
  /** 归一化前世界包围盒最长边（米） */
  rawMaxAxis: number;
  /** 应用到 wrapper 的均匀缩放 */
  appliedScale: number;
}

/**
 * 实例化 glTF，缩放到 targetHeight（与胶囊 radius×heightScale 一致）。
 * Quaternius 等模型：网格顶点 ~2cm + Armature scale 100，必须用骨骼刷新后的世界 AABB。
 */
export function instantiateUnitModel(
  scene: Scene,
  modelPath: string,
  instanceName: string,
  targetHeight: number,
  extraScale = 1,
): NormalizedUnitModel {
  const wrapper = new TransformNode(instanceName, scene);
  wrapper.setEnabled(true);

  const container = containerCache.get(modelPath);
  if (!container) {
    throw new Error(`Model not preloaded: ${modelPath}`);
  }

  const { rootNodes } = container.instantiateModelsToScene(
    (source) => `${instanceName}_${source}`,
    true,
  );
  for (const node of rootNodes) {
    node.parent = wrapper;
  }

  const meshes = collectMeshes(wrapper);
  if (meshes.length === 0) {
    throw new Error(`Model has no meshes: ${modelPath}`);
  }

  refreshAllBounds(wrapper);

  const raw = measureWorldExtents(wrapper);
  const appliedScale = applyNormalizedScale(wrapper, targetHeight, extraScale, raw);

  enableUnitHierarchy(wrapper);
  wrapper.metadata = { modelPath, rawMaxAxis: raw.maxAxis, appliedScale };

  const finalExtents = measureWorldExtents(wrapper);
  console.info(
    `[UnitModelLoader] ${modelPath.split('/').pop()} 原始≈${raw.maxAxis.toFixed(3)}m → 缩放×${appliedScale.toFixed(3)} → 显示≈${finalExtents.maxAxis.toFixed(3)}m (目标${targetHeight.toFixed(3)}m)`,
  );

  return {
    root: wrapper,
    meshCount: meshes.length,
    displayHeight: targetHeight,
    rawMaxAxis: raw.maxAxis,
    appliedScale,
  };
}

function refreshAllBounds(root: TransformNode): void {
  for (const mesh of collectMeshes(root)) {
    mesh.refreshBoundingInfo({ applyMorph: true, applySkeleton: true });
    mesh.computeWorldMatrix(true);
  }
  root.computeWorldMatrix(true);
}

/** 合并所有子 mesh 的世界 AABB */
export function measureWorldExtents(root: TransformNode): ModelExtents {
  refreshAllBounds(root);

  let min = new Vector3(Infinity, Infinity, Infinity);
  let max = new Vector3(-Infinity, -Infinity, -Infinity);

  for (const mesh of collectMeshes(root)) {
    const bb = mesh.getBoundingInfo().boundingBox;
    min = Vector3.Minimize(min, bb.minimumWorld);
    max = Vector3.Maximize(max, bb.maximumWorld);
  }

  if (!Number.isFinite(min.x)) {
    min = Vector3.Zero();
    max = new Vector3(0, 1, 0);
  }

  const size = max.subtract(min);
  const maxAxis = Math.max(size.x, size.y, size.z, 1e-4);
  const center = min.add(max).scale(0.5);

  return { min, max, size, maxAxis, center };
}

function applyNormalizedScale(
  root: TransformNode,
  targetHeight: number,
  extraScale: number,
  raw: ModelExtents,
): number {
  root.scaling.set(1, 1, 1);
  root.position.set(0, 0, 0);
  root.rotationQuaternion = null;
  root.rotation.set(0, 0, 0);
  root.computeWorldMatrix(true);

  if (raw.maxAxis < 1e-4) {
    console.warn('[UnitModelLoader] 包围盒无效，跳过缩放');
    return 1;
  }

  const scale = (targetHeight / raw.maxAxis) * extraScale;

  // 安全钳制：防止 Y 轴测量错误导致数百倍缩放
  const clamped = Math.max(0.01, Math.min(scale, 5));
  if (Math.abs(clamped - scale) > 0.01) {
    console.warn(
      `[UnitModelLoader] 缩放 ${scale.toFixed(2)} 异常，钳制为 ${clamped.toFixed(3)}（raw=${raw.maxAxis.toFixed(4)}m）`,
    );
  }

  root.scaling.set(clamped, clamped, clamped);
  root.computeWorldMatrix(true);
  refreshAllBounds(root);

  const aligned = measureWorldExtents(root);
  // 脚底对齐 wrapper 原点 Y=0，水平方向居中
  root.position.set(-aligned.center.x, -aligned.min.y, -aligned.center.z);
  root.computeWorldMatrix(true);

  return clamped;
}

function collectMeshes(root: TransformNode): AbstractMesh[] {
  const meshes = root.getChildMeshes(true);
  if (root instanceof AbstractMesh) {
    return [root, ...meshes];
  }
  return meshes;
}

export function enableUnitHierarchy(root: TransformNode): void {
  root.setEnabled(true);
  for (const node of root.getDescendants(false)) {
    node.setEnabled(true);
  }
  for (const mesh of collectMeshes(root)) {
    mesh.setEnabled(true);
    mesh.isVisible = true;
    mesh.isPickable = true;
    mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_OPTIMISTIC_INCLUSION;
    mesh.refreshBoundingInfo({ applyMorph: true, applySkeleton: true });
    mesh.computeWorldMatrix(true);
  }
}

export function prepareModelMaterials(
  root: TransformNode,
  instanceName: string,
  factionTint?: [number, number, number],
): void {
  let index = 0;
  for (const mesh of collectMeshes(root)) {
    mesh.receiveShadows = true;
    mesh.renderingGroupId = 0;

    if (!mesh.material) {
      assignFallbackMaterial(mesh, instanceName, index, factionTint);
      index++;
      continue;
    }

    const cloned = mesh.material.clone(`${instanceName}_mat_${index}`);
    const material = cloned ?? mesh.material;
    mesh.material = material;
    applyRtsMaterial(material, factionTint);
    index++;
  }
}

function assignFallbackMaterial(
  mesh: AbstractMesh,
  instanceName: string,
  index: number,
  factionTint?: [number, number, number],
): void {
  const mat = new StandardMaterial(`${instanceName}_fallback_${index}`, mesh.getScene());
  if (factionTint) {
    mat.diffuseColor = new Color3(factionTint[0], factionTint[1], factionTint[2]);
  } else {
    mat.diffuseColor = new Color3(0.7, 0.7, 0.7);
  }
  mat.specularColor = new Color3(0.1, 0.1, 0.1);
  mesh.material = mat;
}

function applyRtsMaterial(material: Material, factionTint?: [number, number, number]): void {
  material.backFaceCulling = true;
  material.alpha = 1;

  if (material instanceof PBRMaterial) {
    material.unlit = false;
    material.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
    material.metallic = Math.min(material.metallic ?? 0, 0.25);
    material.roughness = Math.max(material.roughness ?? 1, 0.55);
    material.environmentIntensity = 0.6;
    if (factionTint && !material.albedoTexture) {
      material.albedoColor = new Color3(factionTint[0], factionTint[1], factionTint[2]);
    }
    return;
  }

  if (material instanceof StandardMaterial) {
    material.specularColor = new Color3(0.1, 0.1, 0.1);
    if (factionTint && !material.diffuseTexture) {
      material.diffuseColor = new Color3(factionTint[0], factionTint[1], factionTint[2]);
    }
  }
}

/** 调试：对比 glTF 与胶囊尺寸 */
export function logModelVsCapsule(
  modelPath: string,
  rawMaxAxis: number,
  appliedScale: number,
  targetHeight: number,
  capsuleHeight: number,
): void {
  console.info(
    `[UnitModelLoader] 对比 ${modelPath.split('/').pop()}: 胶囊=${capsuleHeight.toFixed(2)}m glTF原始=${rawMaxAxis.toFixed(2)}m 归一化后≈${(rawMaxAxis * appliedScale).toFixed(2)}m`,
  );
}
