import * as THREE from 'three';
import { WEAPON_MATERIAL } from './WeaponModels.ts';

/**
 * Blood on your own blade after a kill (owner, 2026-12-23), in blocky specks like everything else: thickest at the edge
 * and the tip, a little more after a second kill, and gone after a while. The tanto's is wiped off on the sleeve instead: clean
 * up to where the forearm has been, and then the light runs along it. First person only, and all of it happens in the
 * knives' own shader (built while the game loads, with a stand-in: Warm.ts), so it costs nothing to speak of.
 *
 * `along` is a blade's own measure: 0 at the guard, 1 at the tip (the tomahawk: the back of its head, its edge).
 */
interface Blade { from: THREE.Vector3; axis: THREE.Vector3; edge: number }
/** Model units (Knives.ts): where the blade starts and ends, and which height its edge is at. */
const blade = (from: [number, number, number], to: [number, number, number], edge: number): Blade => {
  const axis = new THREE.Vector3(...to).sub(new THREE.Vector3(...from));
  return { from: new THREE.Vector3(...from), axis: axis.divideScalar(axis.lengthSq()), edge };
};
const BLADES: Record<string, Blade> = {
  combat: blade([0, 0, -0.026], [0, 0, -0.203], -0.02),
  butterfly: blade([0, 0, -0.018], [0, 0, -0.17], -0.0142),
  tanto: blade([0, 0, -0.016], [0, 0, -0.243], -0.0135),
  tomahawk: blade([0, -0.014, -0.115], [0, -0.078, -0.115], -0.078), // (nothing on the shaft)
};
/** How long it stays (s), and how long the last of it takes to go. */
const STAYS = 7, GOES = 3;
/**
 * After one kill, and after two or more: about half of the blade, then the most there ever is (owner, 2026-12-23: "a kill
 * should almost max out the blood, 2 should be all"). 0.4 covers a fifth of it, 0.5 40 %, 0.62 a little over 60 %.
 */
const FIRST = 0.54, MOST = 0.62;
/** The light runs from the guard to the tip in this long (s). */
const GLINT = 0.34;
/** One speck (model units: about 4 mm in the hand). */
const SPECK = 0.0034;
/** Fresh: bright and wet, with a shine here and there (owner, 2026-12-23: "too dark and dried up for a fresh kill"). It dries as it goes. */
const WET = 0xd81018, DEEP = 0xaa0a10, SHINE = 0xf83a34, DRY = 0x7a1210;
/** Wet blood catches what light there is: this much brighter than its colour, and a little on its own, or it's brown in a dim room. */
const GLOSS = 1.15, OWN = 0.1;
/** It starts to dry after this long (s). */
const DRIES = 3;

const uniforms = {
  uFrom: { value: new THREE.Vector3() }, uAxis: { value: new THREE.Vector3() }, uEdge: { value: 0 },
  uBlood: { value: 0 }, uClean: { value: 0 }, uDry: { value: 0 }, uGlint: { value: -1 }, uSeed: { value: 0 },
};

const HEAD = /* glsl */ `
uniform vec3 uFrom, uAxis;
uniform float uEdge, uBlood, uClean, uDry, uGlint, uSeed;
varying vec3 vAt;
float speck(vec2 p) { p = fract(p * vec2(0.1031, 0.1130) + 0.071); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13); }
float blot(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(speck(i), speck(i + vec2(1, 0)), f.x), mix(speck(i + vec2(0, 1)), speck(i + 1.0), f.x), f.y);
}`;
const BODY = /* glsl */ `
float along = dot(vAt - uFrom, uAxis);
if (uBlood > 0.0 && along > max(0.0, uClean) && vAt.z < uFrom.z) {
  vec2 cell = floor(vAt.zy / ${SPECK.toFixed(4)}) + vec2(uSeed, vAt.x > 0.0 ? 0.0 : 57.0);
  float h = speck(cell), near = exp(-abs(vAt.y - uEdge) * 90.0);
  float thick = blot(cell * vec2(0.13, 0.34)) * 0.62 + h * 0.26 + near * 0.2 + min(along, 1.0) * 0.2;
  float over = thick - (1.12 - uBlood);
  if (over > 0.0) {
    vec3 fresh = mix(uDeep, uWet, step(0.36, h + min(over, 0.2)));
    if (over > 0.1 && h > 0.9) fresh = uShine;
    diffuseColor.rgb = mix(fresh * ${GLOSS.toFixed(2)}, uDried * (0.7 + 0.5 * h), uDry);
    totalEmissiveRadiance += fresh * ${OWN.toFixed(2)} * (1.0 - uDry);
  }
}
if (uGlint > 0.0) {
  float d = along + (vAt.y - uEdge) * 4.0 - uGlint * 1.5 + 0.2;
  if (along > 0.0) totalEmissiveRadiance += vec3(0.62, 0.66, 0.7) * smoothstep(0.09, 0.0, abs(d));
}`;

/** The knives' material: the guns' one, plus the blood. */
export const KNIFE_MATERIAL = WEAPON_MATERIAL.clone();
KNIFE_MATERIAL.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, uniforms, { uWet: { value: new THREE.Color(WET) }, uDeep: { value: new THREE.Color(DEEP) }, uShine: { value: new THREE.Color(SHINE) }, uDried: { value: new THREE.Color(DRY) } });
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position;');
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nuniform vec3 uWet, uDeep, uShine, uDried;${HEAD}`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>${BODY}`);
};
KNIFE_MATERIAL.customProgramCacheKey = () => 'knife';

/** The blood on the knife in your hand. */
export class KnifeBlood {
  private id = '';
  private amount = 0;
  private age = 0;
  private glint = -1;

  /** This knife is in the hand now: the same one still has on it what it had. */
  hold(id: string) {
    const b = BLADES[id];
    if (!b || id === this.id) return;
    this.id = id;
    uniforms.uFrom.value.copy(b.from);
    uniforms.uAxis.value.copy(b.axis);
    uniforms.uEdge.value = b.edge;
    this.clear();
  }
  add() {
    if (this.amount === 0) uniforms.uSeed.value = Math.floor(Math.random() * 40) * 11;
    this.amount = this.amount === 0 ? FIRST : MOST;
    this.age = 0;
    uniforms.uClean.value = uniforms.uDry.value = 0;
  }
  /** Both ends of the blade (0 and 1 along it) of the knife drawn by `o`, as the camera sees them. */
  ends(o: THREE.Object3D, camera: THREE.Camera, start: THREE.Vector3, end: THREE.Vector3) {
    const { uFrom: { value: from }, uAxis: { value: axis } } = uniforms;
    o.updateWorldMatrix(true, false);
    end.copy(axis).divideScalar(axis.lengthSq()).add(start.copy(from));
    for (const p of [start, end]) p.applyMatrix4(o.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
  }
  /** Wiped off, this far along. */
  wipe(along: number) {
    if (along > uniforms.uClean.value) uniforms.uClean.value = along;
    if (along >= 1) this.amount = 0;
  }
  /** The light runs along it once. */
  shine() {
    this.glint = 0;
  }
  clear() {
    this.amount = uniforms.uBlood.value = 0;
    this.glint = uniforms.uGlint.value = -1;
  }
  step(dt: number) {
    if (this.amount > 0) {
      this.age += dt;
      if (this.age >= STAYS + GOES) this.amount = 0;
      uniforms.uBlood.value = this.amount * Math.min(1, 1 - (this.age - STAYS) / GOES);
      uniforms.uDry.value = Math.min(1, Math.max(0, (this.age - DRIES) / (STAYS - DRIES)));
    } else uniforms.uBlood.value = 0;
    if (this.glint >= 0) {
      this.glint += dt / GLINT;
      if (this.glint > 1) this.glint = -1;
      uniforms.uGlint.value = this.glint;
    }
  }
}
