import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HAND_CANNON_BORE, HAND_CANNON_LENGTH, HAND_CANNON_SIGHT, handCannon } from './HandCannon.ts';
import { knifeGeometry } from './Knives.ts';
import { COMBAT_2X_LENGTH, MICRO_DOT_LENGTH, combat2x, microDot } from './Sights.ts';
import type { WeaponModel } from './WeaponModels.ts';

/**
 * Weapon models built in code (blocky, vertex-coloured, one geometry like the baked GLBs) for things the asset pack
 * doesn't have: the knives in Knives.ts, the Hand Cannon in HandCannon.ts, the Micro Dot in Sights.ts. Model space matches the GLB bake: front (blade / barrel end) toward −Z, up +Y, scaled so the longest
 * side is `length`.
 */
export type Part = { size: [number, number, number]; pos: [number, number, number]; rotX?: number; color: number };

export function buildProcModel(name: string, length: number, stripGlass = false): WeaponModel {
  if (name === 'microdot') return sightModel(microDot(), length / MICRO_DOT_LENGTH, length, stripGlass);
  if (name === 'combat2x') return sightModel(combat2x(), length / COMBAT_2X_LENGTH, length, stripGlass);
  if (name === 'handcannon') {
    const { geometry, parts } = handCannon(), k = length / HAND_CANNON_LENGTH;
    const m = finish(geometry.scale(k, k, k), length);
    m.muzzle.y = HAND_CANNON_BORE * k;
    return { ...m, sightY: HAND_CANNON_SIGHT * k, parts };
  }
  return finish(knifeGeometry(name, length), length);
}

/** One of our own sights, centred front to back and up and down; with `stripGlass` its window is a surface of its own (the lens). */
function sightModel({ geometry: g, glass: [from, count] }: ReturnType<typeof microDot>, k: number, length: number, stripGlass: boolean): WeaponModel {
  g.scale(k, k, k);
  g.computeBoundingBox();
  const c = g.boundingBox!.getCenter(new THREE.Vector3());
  g.translate(0, -c.y, -c.z);
  /** Some of its corners, as a geometry. */
  const cut = (keep: (i: number) => boolean) => {
    const o = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color']) o.setAttribute(name, new THREE.Float32BufferAttribute([...g.getAttribute(name).array].filter((_, i) => keep(Math.floor(i / 3))), 3));
    o.computeBoundingBox();
    o.computeBoundingSphere();
    return o;
  };
  const inside = (i: number) => i >= from && i < from + count, pane = cut(inside), glass = pane.boundingBox!.clone();
  const m = finish(g, length);
  return { ...m, geometry: stripGlass ? cut((i) => !inside(i)) : g, glass, glassRear: glass, glassGeometry: stripGlass ? pane : null };
}

/** Bounds and the points a weapon model has (nothing to aim with, nothing to see through). */
function finish(geometry: THREE.BufferGeometry, length: number): WeaponModel {
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const box = geometry.boundingBox!.clone();
  return { geometry, length, muzzle: new THREE.Vector3(0, 0, box.min.z), sightY: box.max.y, box, glass: null, glassRear: null, glassGeometry: null };
}

/** Boxes merged into one geometry, where and as big as they say. */
export function boxes(parts: readonly Part[]): THREE.BufferGeometry {
  const geos: THREE.BufferGeometry[] = [];
  const c = new THREE.Color();
  for (const pt of parts) {
    const g = new THREE.BoxGeometry(...pt.size).toNonIndexed();
    if (pt.rotX) g.rotateX(pt.rotX);
    g.translate(...pt.pos);
    c.setHex(pt.color).convertSRGBToLinear();
    const n = g.getAttribute('position').count;
    const cols = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) cols.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.deleteAttribute('uv');
    geos.push(g);
  }
  return mergeGeometries(geos)!;
}
