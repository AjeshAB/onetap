import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Loads weapon GLBs (Quaternius pack) and bakes them into ONE geometry with vertex
 * colours (one draw call per gun instead of one per material), normalised to:
 *   muzzle pointing −Z, up = +Y, centred on X/Z, scaled to `length` metres.
 * Also measures the muzzle point and front-sight height for viewmodel alignment.
 */
export interface WeaponModel {
  geometry: THREE.BufferGeometry;
  length: number;
  /** Centre of the barrel tip (model space). */
  muzzle: THREE.Vector3;
  /** Height of the front sight (highest point in the front third), for ADS alignment. */
  sightY: number;
  box: THREE.Box3;
  /** Bounds of the faces whose material is glass (a scope's), if any. */
  glass: THREE.Box3 | null;
  /** Bounds of the rear-most glass (the eyepiece / window facing the shooter). */
  glassRear: THREE.Box3 | null;
  /** With `stripGlass`: the glass triangles on their own (a scope's lens). */
  glassGeometry: THREE.BufferGeometry | null;
  /** Built in code: its moving parts, [first vertex, how many] (GunParts.ts finds them by place in the others). */
  parts?: Record<string, [number, number]>;
}

const BASE = '/models/weapons/quaternius/';
/** Files with a folder ('attachments/laser-a') live under /models/weapons/ instead. */
const url = (file: string) => (file.includes('/') ? '/models/weapons/' : BASE) + file + '.glb';
const loader = new GLTFLoader();
const cache = new Map<string, Promise<WeaponModel>>();
/** Parsed files, shared by every bake of the same model (icons, viewmodel, third person, scoped variants). */
const files = new Map<string, Promise<THREE.Object3D>>();

/** A download that fails is tried again after these (ms): one lost request shouldn't cost anyone their gun. */
const RETRY_MS = [500, 2000];

async function download(file: string): Promise<THREE.Object3D> {
  for (let n = 0; ; n++) {
    try {
      return (await loader.loadAsync(url(file))).scene;
    } catch (e) {
      const ms = RETRY_MS[n];
      if (ms === undefined) throw e;
      await new Promise((r) => setTimeout(r, ms));
    }
  }
}

function loadScene(file: string): Promise<THREE.Object3D> {
  let p = files.get(file);
  if (!p) {
    p = download(file);
    p.catch(() => files.delete(file)); // given up for now: the next one to ask starts again
    files.set(file, p);
  }
  return p;
}

/** Downloads and parses model files ahead of time (the loading tablet / idle warm-up). Never rejects. */
export function preloadWeaponFiles(list: Iterable<string>): Promise<void> {
  return Promise.all([...new Set(list)].filter((f) => !f.startsWith('proc:')).map((f) => loadScene(f).catch(() => null))).then(() => {});
}

/** Shared material for all baked weapon meshes (colours live in the vertices). */
export const WEAPON_MATERIAL = new THREE.MeshLambertMaterial({ vertexColors: true });

const standIns = new Map<string, WeaponModel>();
/**
 * A plain dark gun made of boxes, built here instead of downloaded, so there always is one: what a player holds while
 * their gun's file is late or won't come. The same frame as a loaded gun (barrel along -Z, centred, `length` long).
 */
export function standInGun(length: number, pistol: boolean): WeaponModel {
  const key = `${pistol}@${length}`;
  let m = standIns.get(key);
  if (m) return m;
  // [width, height, depth, y, z, colour], in gun lengths
  const boxes: [number, number, number, number, number, number][] = pistol
    ? [[0.16, 0.2, 1, 0.2, 0, 0x34383e], [0.15, 0.55, 0.26, -0.12, 0.32, 0x24272b]]
    : [
        [0.07, 0.11, 0.42, 0, 0.05, 0x34383e], // receiver
        [0.035, 0.035, 0.36, 0.015, -0.32, 0x24272b], // barrel
        [0.055, 0.1, 0.24, -0.02, 0.38, 0x2b2e33], // stock
        [0.045, 0.16, 0.07, -0.11, 0.17, 0x24272b], // grip
        [0.04, 0.17, 0.08, -0.12, -0.03, 0x24272b], // magazine
      ];
  const c = new THREE.Color();
  const geometry = mergeGeometries(
    boxes.map(([w, h, d, y, z, hex]) => {
      const g = new THREE.BoxGeometry(w, h, d).translate(0, y, z);
      g.deleteAttribute('uv');
      c.setHex(hex);
      g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: 24 }, () => [c.r, c.g, c.b]).flat(), 3));
      return g;
    }),
  )!;
  geometry.center().scale(length, length, length);
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!.clone();
  m = { geometry, length, muzzle: new THREE.Vector3(0, box.max.y * 0.5, box.min.z), sightY: box.max.y, box, glass: null, glassRear: null, glassGeometry: null };
  standIns.set(key, m);
  return m;
}

export interface BakeOptions {
  /** Drop glass faces (scopes); the glass bounds are still measured. */
  stripGlass?: boolean;
  /** Keep the file's own way up and its own middle, instead of turning its longest side into the barrel (lasers, lights). */
  native?: boolean;
}

export function loadWeaponModel(file: string, length: number, o: BakeOptions = {}): Promise<WeaponModel> {
  const key = `${file}@${length}${JSON.stringify(o)}`;
  let p = cache.get(key);
  if (!p) {
    // `proc:<name>`: a model built in code (render/ProcModels.ts): the knives, the Hand Cannon.
    p = file.startsWith('proc:')
      ? import('./ProcModels.ts').then((m) => m.buildProcModel(file.slice(5), length, o.stripGlass))
      : loadScene(file).then((scene) => bake(scene, length, o));
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

function bake(root: THREE.Object3D, length: number, opts: BakeOptions = {}): WeaponModel {
  const stripGlass = !!opts.stripGlass;
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const src = mesh.geometry;
    const groups = src.groups.length ? src.groups : [{ start: 0, count: src.index ? src.index.count : src.attributes.position!.count, materialIndex: 0 }];
    const flat = src.index ? src.toNonIndexed() : src.clone();
    for (const g of groups) {
      const mat = mats[g.materialIndex ?? 0] as THREE.MeshStandardMaterial;
      const part = new THREE.BufferGeometry();
      const pos = flat.attributes.position!.array.slice(g.start * 3, (g.start + g.count) * 3);
      part.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const color = mat.color ?? new THREE.Color(0x888888);
      const cols = new Float32Array(g.count * 3);
      for (let i = 0; i < g.count; i++) cols.set([color.r, color.g, color.b], i * 3);
      part.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      // Flag glass faces (attachment pack: material "M_PCL_Flat_Glass") so a scope can draw them as a lens.
      const isGlass = /glass/i.test(mat.name ?? '') ? 1 : 0;
      part.setAttribute('glass', new THREE.BufferAttribute(new Float32Array(g.count).fill(isGlass), 1));
      part.applyMatrix4(mesh.matrixWorld);
      parts.push(part);
    }
  });
  const geo = mergeGeometries(parts)!;

  // Orientation: longest axis = barrel, second-longest = height (matches the pack's
  // convention: barrel +X, up +Y after this), then turn +X into −Z.
  geo.computeBoundingBox();
  const size = geo.boundingBox!.getSize(new THREE.Vector3());
  const dims = [size.x, size.y, size.z];
  const order = [0, 1, 2].sort((a, b) => dims[b]! - dims[a]!);
  const axis = (i: number) => new THREE.Vector3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0);
  const r0 = axis(order[0]!), r1 = axis(order[1]!), r2 = new THREE.Vector3().crossVectors(r0, r1);
  if (!opts.native) geo.applyMatrix4(new THREE.Matrix4().set(r0.x, r0.y, r0.z, 0, r1.x, r1.y, r1.z, 0, r2.x, r2.y, r2.z, 0, 0, 0, 0, 1));
  if (!opts.native) geo.rotateY(Math.PI / 2); // barrel +X → −Z
  geo.computeBoundingBox();
  const k = length / dims[order[0]!]!;
  geo.scale(k, k, k);
  geo.computeBoundingBox();
  const c = geo.boundingBox!.getCenter(new THREE.Vector3());
  geo.translate(opts.native ? 0 : -c.x, -c.y, -c.z);
  geo.computeBoundingBox();
  geo.computeVertexNormals();

  // Measure muzzle (tip slice) and front sight (highest point in the front third).
  const box = geo.boundingBox!.clone();
  const pos = geo.attributes.position!;
  const tipZ = box.min.z + length * 0.02;
  const frontZ = box.min.z + length * 0.35;
  const muzzle = new THREE.Vector3();
  let n = 0;
  let sightY = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (z < tipZ) {
      muzzle.x += x;
      muzzle.y += y;
      n++;
    }
    if (z < frontZ && y > sightY) sightY = y;
  }
  if (n) muzzle.divideScalar(n);
  muzzle.z = box.min.z;

  // Glass bounds, the rear-most pane (eyepiece), optional glass split.
  const flag = geo.attributes.glass as THREE.BufferAttribute;
  let glass: THREE.Box3 | null = null;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    if (flag.getX(i) < 0.5) continue;
    glass ??= new THREE.Box3();
    glass.expandByPoint(v.set(pos.getX(i), pos.getY(i), pos.getZ(i)));
  }
  let glassRear: THREE.Box3 | null = null;
  const zOf = (t: number) => (pos.getZ(t) + pos.getZ(t + 1) + pos.getZ(t + 2)) / 3;
  if (glass) {
    // Rear pane = glass triangles in the back (shooter-side, +Z) part of the glass volume.
    const cut = glass.max.z - (glass.max.z - glass.min.z) * 0.25;
    for (let t = 0; t < pos.count; t += 3) {
      if (flag.getX(t) < 0.5 || zOf(t) < cut) continue;
      glassRear ??= new THREE.Box3();
      for (let k = 0; k < 3; k++) glassRear.expandByPoint(v.set(pos.getX(t + k), pos.getY(t + k), pos.getZ(t + k)));
    }
  }
  const keepBody: number[] = [];
  const keepGlass: number[] = [];
  for (let t = 0; t < pos.count; t += 3) {
    if (flag.getX(t) > 0.5 && stripGlass) keepGlass.push(t);
    else keepBody.push(t);
  }
  const pick = (tris: number[]) => {
    const g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color'] as const) {
      const src = geo.attributes[name] as THREE.BufferAttribute;
      const arr = new Float32Array(tris.length * 9);
      tris.forEach((t, k) => arr.set((src.array as Float32Array).subarray(t * 3, t * 3 + 9), k * 9));
      g.setAttribute(name, new THREE.BufferAttribute(arr, 3));
    }
    g.computeBoundingBox();
    return g;
  };
  const out = keepBody.length === pos.count / 3 ? geo : pick(keepBody);
  out.deleteAttribute('glass');
  const glassGeometry = keepGlass.length ? pick(keepGlass) : null;
  return { geometry: out, length, muzzle, sightY, box, glass, glassRear, glassGeometry };
}
