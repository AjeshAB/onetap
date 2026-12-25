/**
 * Dev tool: shows every weapon model in the game's lighting with labels, to choose
 * which model becomes which weapon. Open http://localhost:5174/armory.html
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ARENA } from '@blockops/shared';
import { createSky } from '../render/Sky.ts';

const BASE = '/models/weapons/quaternius/';
/** [file, display length in metres] per row. */
const ROWS: { title: string; items: [string, number][] }[] = [
  { title: 'Snipers', items: [['sniper-c', 1.2], ['sniper-d', 1.2]] },
  { title: 'Sidearms', items: [['pistol-a', 0.25], ['pistol-b', 0.25], ['pistol-d', 0.25], ['revolver-c', 0.3]] },
];

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(ARENA.fog.color, 30, 80);
const sky = createSky(ARENA);
scene.add(sky);
scene.add(new THREE.HemisphereLight(ARENA.ambient.sky, ARENA.ambient.ground, ARENA.ambient.intensity));
const sun = new THREE.DirectionalLight(ARENA.sun.color, ARENA.sun.intensity);
sun.position.set(...ARENA.sun.dir).multiplyScalar(20);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
scene.add(sun);

const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
camera.position.set(0, 2.2, 6.5);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 1.2, 0);
controls.enableDamping = true;

// Floor
const floor = new THREE.Mesh(new THREE.BoxGeometry(14, 0.2, 10), new THREE.MeshLambertMaterial({ color: 0xd9d0bc }));
floor.position.y = -0.1;
floor.receiveShadow = true;
scene.add(floor);

function label(text: string, size = 0.12, color = '#fff') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.font = 'bold 34px "Segoe UI", sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex }));
  s.scale.set(size * 8, size, 1);
  return s;
}

const loader = new GLTFLoader();
const rowGap = 0.42;
let y = 0.35 + (ROWS.length - 1) * rowGap;
for (const row of ROWS) {
  const rowY = y;
  const title = label(row.title.toUpperCase(), 0.11, '#f0c24b');
  title.position.set(-3.1, rowY + 0.2, 0);
  scene.add(title);
  row.items.forEach(([file, length], i) => {
    const x = -2.6 + i * 1.75;
    loader.load(BASE + file + '.glb', (gltf) => {
      const model = gltf.scene;
      // Convert to Lambert (our renderer's material) keeping the flat colours.
      model.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const src = m.material as THREE.MeshStandardMaterial;
        m.material = new THREE.MeshLambertMaterial({ color: src.color, name: src.name });
        m.castShadow = true;
      });
      // Normalise: longest axis → X (length), second-longest → Y (height), scale, centre.
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const holder = new THREE.Group();
      holder.add(model);
      const dims = [size.x, size.y, size.z];
      const order = [0, 1, 2].sort((a, b) => dims[b]! - dims[a]!);
      const axis = (i: number) => new THREE.Vector3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0);
      const r0 = axis(order[0]!), r1 = axis(order[1]!), r2 = new THREE.Vector3().crossVectors(r0, r1);
      holder.quaternion.setFromRotationMatrix(new THREE.Matrix4().set(r0.x, r0.y, r0.z, 0, r1.x, r1.y, r1.z, 0, r2.x, r2.y, r2.z, 0, 0, 0, 0, 1));
      const k = length / dims[order[0]!]!;
      holder.scale.setScalar(k);
      const wrapper = new THREE.Group();
      wrapper.add(holder);
      const b2 = new THREE.Box3().setFromObject(wrapper);
      const c2 = b2.getCenter(new THREE.Vector3());
      holder.position.sub(c2);
      wrapper.position.set(x, rowY, 0);
      scene.add(wrapper);
      const tag = label(file, 0.07, '#cfd6e0');
      tag.position.set(x, rowY - 0.17, 0);
      scene.add(tag);
    });
  });
  y -= rowGap;
}

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
renderer.setAnimationLoop(() => {
  controls.update();
  sky.position.copy(camera.position);
  renderer.render(scene, camera);
});
(window as unknown as { armory: object }).armory = { renderer, scene, camera, controls };
