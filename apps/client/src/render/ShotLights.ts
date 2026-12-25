import * as THREE from 'three';
import { patchClub } from './ClubShader.ts';
import { patchWater } from './WaterShader.ts';

/**
 * The light of shots and of the lights on people's guns, on any map, baked or not: added in the map materials' shaders (onBeforeCompile).
 * Baked maps use unlit MeshBasicMaterial + lightmap, which three's lights can't touch; lit maps use Lambert/Toon. Every
 * map material gets the same few ALU ops per pixel (owner: "firefights should look like firefights"). No shadows, short
 * range, the brightest MAX_POINTS of the moment (see PointLights) and MAX_LIGHTS lights on guns (game/Rails.ts). One shared uniform block = no per-frame material work.
 */
export const MAX_POINTS = 6;
/** Lights on guns: yours and the nearest others'. */
export const MAX_LIGHTS = 4;
const RANGE = 24;

const uniforms = {
  /** xyz = position, w = radius (0 = off). */
  uPtPos: { value: Array.from({ length: MAX_POINTS }, () => new THREE.Vector4()) },
  /** Linear colour × intensity. */
  uPtCol: { value: Array.from({ length: MAX_POINTS }, () => new THREE.Vector3()) },
  uFlPos: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
  uFlDir: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3(0, 0, -1)) },
  /** 0 = off. The ones that are on come first. */
  uFlPower: { value: new Array<number>(MAX_LIGHTS).fill(0) },
};

/** The shared uniforms (read-only use: the water's shader lights up in them too). */
export const shotLightUniforms = uniforms;

/** The light on somebody's gun, number `i` (from 0, without gaps): at `pos`, shining along `dir` (unit). Null: off. */
export function setFlashlight(i: number, pos: THREE.Vector3 | null, dir?: THREE.Vector3, power = 1) {
  uniforms.uFlPower.value[i] = pos ? power : 0;
  if (pos) uniforms.uFlPos.value[i]!.copy(pos);
  if (dir) uniforms.uFlDir.value[i]!.copy(dir);
}
/** Off, from number `from` on. */
export function clearFlashlights(from = 0) {
  for (let i = from; i < MAX_LIGHTS; i++) uniforms.uFlPower.value[i] = 0;
}

// (centroid: never read just outside the face. The club's fog changes at the dance floor's edge, which showed as a dashed line.)
const VERT_DECL = /* glsl */ `
centroid varying vec3 vFlPos;
varying vec3 vFlNrm;
`;
const VERT_MAIN = /* glsl */ `
  // Instanced meshes (the practice dummies) carry each copy's placement in instanceMatrix.
  vec4 flP = vec4(transformed, 1.0);
  vec3 flN = normal;
  #ifdef USE_INSTANCING
    flP = instanceMatrix * flP;
    flN = mat3(instanceMatrix) * flN;
  #endif
  vFlPos = (modelMatrix * flP).xyz;
  vFlNrm = normalize(mat3(modelMatrix) * flN);
`;
const FRAG_DECL = /* glsl */ `
centroid varying vec3 vFlPos;
varying vec3 vFlNrm;
uniform vec4 uPtPos[${MAX_POINTS}];
uniform vec3 uPtCol[${MAX_POINTS}];
uniform vec3 uFlPos[${MAX_LIGHTS}];
uniform vec3 uFlDir[${MAX_LIGHTS}];
uniform float uFlPower[${MAX_LIGHTS}];
vec3 flLight = vec3(0.0); // (what they add up to here: the club's fog is lit by it too)
vec3 shotLights(vec3 albedo) {
  // (most of the time nothing is lit: then there's nothing to add)
  if (uPtPos[0].w <= 0.0 && uFlPower[0] <= 0.0) return vec3(0.0);
  vec3 n = normalize(vFlNrm);
  // Soft wrap-around facing, inverse-square-ish falloff to 0 at the radius
  for (int i = 0; i < ${MAX_POINTS}; i++) {
    float r = uPtPos[i].w;
    if (r <= 0.0) break; // (they come brightest first)
    vec3 L = uPtPos[i].xyz - vFlPos;
    float d = length(L);
    if (d >= r) continue;
    float facing = max(dot(n, L / max(d, 1e-3)), 0.0) * 0.7 + 0.3;
    float fall = (1.0 - smoothstep(r * 0.45, r, d)) / (1.0 + 0.35 * d * d);
    flLight += uPtCol[i] * facing * fall;
  }
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (uFlPower[i] <= 0.0) break;
    vec3 L = uFlPos[i] - vFlPos;
    float d = length(L);
    if (d >= ${RANGE.toFixed(1)}) continue;
    L /= max(d, 1e-3);
    float cone = smoothstep(0.86, 0.97, dot(-L, uFlDir[i])); // (about 30 degrees to its edge, 14 to the bright middle)
    float facing = max(dot(n, L), 0.0) * 0.8 + 0.2;
    float fall = (1.0 - smoothstep(${(RANGE * 0.6).toFixed(1)}, ${RANGE.toFixed(1)}, d)) / (1.0 + 0.09 * d * d);
    flLight += vec3(1.6, 1.5, 1.32) * cone * facing * fall * uFlPower[i];
  }
  return albedo * flLight;
}
`;

const PATCHED = 'shotLightsPatched';

/** Add the light term to a material (idempotent). */
export function patchShotLights(mat: THREE.Material) {
  if (mat.userData[PATCHED]) return;
  mat.userData[PATCHED] = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = VERT_DECL + shader.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>' + VERT_MAIN);
    shader.fragmentShader = FRAG_DECL + shader.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight += shotLights(diffuseColor.rgb);\n#include <opaque_fragment>');
  };
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => key() + '|fl';
  mat.needsUpdate = true;
}

/**
 * Light every mesh under `root` with them. Materials can be swapped later (baked lightmaps load async,
 * avatars change weapon), so each mesh checks its current material just before it draws: a flag test, no per-frame
 * work once patched. Meshes added to `root` later are picked up too. (At load `lightNow` does it for everything at
 * once: patching on the first draw means building the shader on the first draw, a visible stop in the middle of a match.)
 *
 *  deep   also follow meshes added anywhere below `root` later (players join, weapons get swapped in)
 *  clone  materials that must not be patched in place because something outside `root` shares them (the gun
 *         material is also used by the first-person gun, which lives in its own scene with its own coordinates).
 *         Meshes using one get a patched copy instead.
 *  club   this is a club's map or someone in it: the low fog and the moving spotlights too (ClubShader)
 *  water  this map has water, or someone on it can stand in it: how they look through it (WaterShader)
 */
export function enableShotLights<T extends THREE.Object3D>(root: T, opts: { deep?: boolean; clone?: THREE.Material[]; club?: boolean; water?: boolean } = {}): T {
  const copies = new Map<THREE.Material, THREE.Material>();
  const lit = (m: THREE.Material): THREE.Material => {
    if ((m as THREE.ShaderMaterial).isShaderMaterial) return m; // custom shaders (glass) are left alone
    if (opts.clone?.includes(m)) {
      let c = copies.get(m);
      if (!c) copies.set(m, (c = m.clone()));
      patchShotLights(c);
      if (opts.water) patchWater(c);
      if (opts.club) patchClub(c);
      return c;
    }
    patchShotLights(m);
    if (opts.water) patchWater(m);
    if (opts.club) patchClub(m);
    return m;
  };
  const watch = (parent: THREE.Object3D) => {
    if (parent.userData.flWatched) return;
    parent.userData.flWatched = true;
    const add = parent.add.bind(parent);
    parent.add = (...objs: THREE.Object3D[]) => {
      objs.forEach(hook);
      return add(...objs);
    };
  };
  const hook = (obj: THREE.Object3D) =>
    obj.traverse((o) => {
      if (opts.deep) watch(o);
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh.userData.ownRender) return; // (ownRender: it has a hook of its own, the water)
      const now = () => {
        const m = mesh.material;
        if (Array.isArray(m)) {
          for (let n = 0; n < m.length; n++) m[n] = lit(m[n]!);
        } else {
          const r = lit(m);
          if (r !== m) mesh.material = r; // (drawing: takes effect from the next frame)
        }
      };
      mesh.onBeforeRender = now;
      mesh.userData.lightNow = now;
    });
  hook(root);
  watch(root);
  return root;
}

/** Everything under `root` gets its lights now, not when it is first drawn (render/Warm.ts, before the shaders are built). */
export function lightNow(root: THREE.Object3D) {
  root.traverse((o) => { if (!o.userData.ownRender) (o.userData.lightNow as (() => void) | undefined)?.(); });
}

/**
 * Short-lived and steady point lights. Any number can be asked for; each frame the brightest
 * MAX_POINTS go to the shader. `lightAt` gives the light at a point on the CPU (your own gun).
 */
class PointLights {
  private flashes: { x: number; y: number; z: number; r: number; g: number; b: number; i: number; radius: number; life: number; age: number }[] = [];
  private steadies = new Map<string, { x: number; y: number; z: number; r: number; g: number; b: number; i: number; radius: number; seen: boolean; noVm?: boolean; steady?: boolean }>();
  private pick: { x: number; y: number; z: number; r: number; g: number; b: number; i: number; radius: number; noVm?: boolean; steady?: boolean }[] = [];

  /** A light that fades out over `life` seconds (a muzzle flash). */
  flash(x: number, y: number, z: number, color: number, intensity: number, radius: number, life: number) {
    if (this.flashes.length > 32) this.flashes.shift();
    const c = tmpColor.setHex(color);
    this.flashes.push({ x, y, z, r: c.r, g: c.g, b: c.b, i: intensity, radius, life, age: 0 });
  }

  /**
   * A light that stays while it's set every frame. `noVm`: the gun in your hands ignores it (lightAt).
   */
  steady(key: string, x: number, y: number, z: number, color: number, intensity: number, radius: number, noVm = false) {
    const c = tmpColor.setHex(color);
    const s = this.steadies.get(key);
    if (s) Object.assign(s, { x, y, z, r: c.r, g: c.g, b: c.b, i: intensity, radius, seen: true, noVm });
    else this.steadies.set(key, { x, y, z, r: c.r, g: c.g, b: c.b, i: intensity, radius, seen: true, noVm });
  }

  /** Once per frame, after everything has asked for its lights. */
  update(dt: number) {
    this.pick.length = 0;
    this.flashes = this.flashes.filter((f) => (f.age += dt) < f.life);
    for (const f of this.flashes) {
      const k = 1 - f.age / f.life;
      this.pick.push({ ...f, i: f.i * k * k });
    }
    for (const [key, s] of this.steadies) {
      if (!s.seen) {
        this.steadies.delete(key);
        continue;
      }
      s.seen = false;
      s.steady = true;
      this.pick.push(s);
    }
    this.pick.sort((a, b) => b.i - a.i);
    for (let n = 0; n < MAX_POINTS; n++) {
      const l = this.pick[n];
      const pos = uniforms.uPtPos.value[n]!;
      if (!l || l.i <= 0.01) {
        pos.w = 0;
        continue;
      }
      pos.set(l.x, l.y, l.z, l.radius);
      uniforms.uPtCol.value[n]!.set(l.r * l.i, l.g * l.i, l.b * l.i);
    }
  }

  /**
   * Light from these at a point (same falloff as the shader, no facing), into `out`. `only`: just the flashes (muzzle
   * flashes) or just the steady lights.
   */
  lightAt(x: number, y: number, z: number, out: THREE.Color, only?: 'flash' | 'steady'): THREE.Color {
    out.setRGB(0, 0, 0);
    for (const l of this.pick) {
      if (l.noVm) continue;
      if (only && (only === 'steady') !== !!l.steady) continue;
      const d = Math.hypot(l.x - x, l.y - y, l.z - z);
      if (d >= l.radius) continue;
      const t = Math.max(0, Math.min(1, (d - l.radius * 0.45) / (l.radius * 0.55)));
      const fall = (1 - t * t * (3 - 2 * t)) / (1 + 0.35 * d * d);
      out.r += l.r * l.i * fall;
      out.g += l.g * l.i * fall;
      out.b += l.b * l.i * fall;
    }
    return out;
  }

  clear() {
    this.flashes.length = 0;
    this.steadies.clear();
    this.update(0);
  }
}
const tmpColor = new THREE.Color();
export const pointLights = new PointLights();
