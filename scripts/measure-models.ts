/**
 * 一次性诊断：对比 glTF 与胶囊占位尺寸
 * 运行: npx vite-node scripts/measure-models.ts
 */
import { NullEngine, Scene, SceneLoader, MeshBuilder, Vector3 } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir = dirname(fileURLToPath(import.meta.url));
const root = join(__dir, '..');

async function measureGltf(path: string, label: string) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const result = await SceneLoader.ImportMeshAsync('', join(root, 'public/models/'), path, scene);
  let min = new Vector3(Infinity, Infinity, Infinity);
  let max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const mesh of result.meshes) {
    mesh.computeWorldMatrix(true);
    const bi = mesh.getBoundingInfo().boundingBox;
    min = Vector3.Minimize(min, bi.minimumWorld);
    max = Vector3.Maximize(max, bi.maximumWorld);
  }
  const size = max.subtract(min);
  console.log(`\n=== ${label} (${path}) ===`);
  console.log('  meshes:', result.meshes.length);
  console.log('  world min:', min.asArray().map((v) => v.toFixed(4)));
  console.log('  world max:', max.asArray().map((v) => v.toFixed(4)));
  console.log('  size XYZ:', size.asArray().map((v) => v.toFixed(4)));
  console.log('  max axis:', Math.max(size.x, size.y, size.z).toFixed(4));
  scene.dispose();
  engine.dispose();
  return size;
}

function measureCapsule(radius: number, heightScale: number, widthScale: number) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const height = radius * heightScale;
  const width = radius * widthScale;
  const cap = MeshBuilder.CreateCapsule('cap', { height, radius: width, tessellation: 8 }, scene);
  cap.rotation.x = Math.PI / 2;
  cap.computeWorldMatrix(true);
  const bi = cap.getBoundingInfo().boundingBox;
  const size = bi.maximumWorld.subtract(bi.minimumWorld);
  console.log(`\n=== Capsule (r=${radius}, hScale=${heightScale}) ===`);
  console.log('  target height param:', height.toFixed(4));
  console.log('  bbox size XYZ:', size.asArray().map((v) => v.toFixed(4)));
  scene.dispose();
  engine.dispose();
}

await measureGltf('Swat.glb', 'Swat raw');
await measureGltf('Astronaut.glb', 'Astronaut raw');
measureCapsule(0.4, 3.2, 0.55);

console.log('\n=== After normalize to targetHeight=1.28 (infantry) ===');
const engine = new NullEngine();
const scene = new Scene(engine);
await SceneLoader.ImportMeshAsync('', join(root, 'public/models/'), 'Swat.glb', scene);
const mesh = scene.meshes.find((m) => m.name !== '__root__')!;
mesh.computeWorldMatrix(true);
const rawH = mesh.getBoundingInfo().boundingBox.maximumWorld.y -
  mesh.getBoundingInfo().boundingBox.minimumWorld.y;
const rawMax = Math.max(
  mesh.getBoundingInfo().boundingBox.maximumWorld.x - mesh.getBoundingInfo().boundingBox.minimumWorld.x,
  rawH,
  mesh.getBoundingInfo().boundingBox.maximumWorld.z - mesh.getBoundingInfo().boundingBox.minimumWorld.z,
);
console.log('  single mesh raw Y height:', rawH.toFixed(6));
console.log('  single mesh raw max axis:', rawMax.toFixed(6));
const target = 1.28;
const scale = target / rawMax;
mesh.scaling.set(scale, scale, scale);
mesh.computeWorldMatrix(true);
const after = mesh.getBoundingInfo().boundingBox;
console.log('  scaled max axis ~', Math.max(
  after.maximumWorld.x - after.minimumWorld.x,
  after.maximumWorld.y - after.minimumWorld.y,
  after.maximumWorld.z - after.minimumWorld.z,
).toFixed(4));
scene.dispose();
engine.dispose();
