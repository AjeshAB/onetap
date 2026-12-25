import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HAND_CANNON_BORE, HAND_CANNON_LENGTH, HAND_CANNON_SIGHT, handCannon } from './HandCannon.ts';
import { knifeGeometry } from './Knives.ts';
import type { WeaponModel } from './WeaponModels.ts';

/**
 * Weapon models built in code (blocky, vertex-coloured, one geometry like the baked GLBs) for things the asset pack
 * doesn't have: the knives in Knives.ts, the Hand Cannon in HandCannon.ts. Model space matches the GLB bake: front (blade / barrel end) toward −Z, up +Y, scaled so the longest
 * side is `length`.
 */
export type Part = { size: [number, number, number]; pos: [number, number, number]; rotX?: number; color: number };

export function buildProcModel(name: string, length: number): WeaponModel {
  if (name === 'handcannon') {
    const { geometry, parts } = handCannon(), k = length / HAND_CANNON_LENGTH;
    const m = finish(geometry.scale(k, k, k), length);
    m.muzzle.y = HAND_CANNON_BORE * k;
    return { ...m, sightY: HAND_CANNON_SIGHT * k, parts };
  }
  return finish(knifeGeometry(name, length), length);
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
