import * as THREE from 'three';

/**
 * What water shares between its surface (Water.ts) and everything that can stand in it: the waves, the ripples and, for the
 * materials of a map that has water and of the people on it, how things look from above it:
 *   - what is under the surface takes on the water's colour, more the more water you look through
 *   - bright lines of light (caustics) wander over the bottom and gather under the ripples
 *   - a little of that light dances on whatever stands close above the water
 * All of it is worked out where the thing itself is drawn, so there are no extra layers and no reading back of depths.
 * Maps without water never get this in their shaders at all.
 */
export const MAX_WATER = 4;
/** The baked loop of light (scripts/bake-caustics.ts): pictures, their size, and how many times the average light white is. */
const CAUSTIC_FRAMES = 64, CAUSTIC_SIZE = 256, CAUSTIC_WHITE = 5;
export const waterUniforms = {
  uWaterN: { value: 0 },
  /** Each body: x0, z0, x1, z1. */
  uWaterRect: { value: Array.from({ length: MAX_WATER }, () => new THREE.Vector4()) },
  /** Surface height, bottom, how far you see through it, waves (RMS slope). */
  uWaterAt: { value: Array.from({ length: MAX_WATER }, () => new THREE.Vector4()) },
  uWaterCol: { value: Array.from({ length: MAX_WATER }, () => new THREE.Vector3()) },
  /** World xz → the ripple picture: offset, scale. */
  uWaterSlot: { value: Array.from({ length: MAX_WATER }, () => new THREE.Vector4()) },
  /** How fast each one's waves travel. */
  uWaterPace: { value: Array.from({ length: MAX_WATER }, () => 1) },
  uWaterTime: { value: 0 },
  uWaterWaves: { value: null as THREE.Texture | null },
  /** The light on the bottom: a loop of pictures, one to a layer (scripts/bake-caustics.ts). */
  uWaterCaustic: { value: null as THREE.DataArrayTexture | null },
  /** Ripples: r = height (m). How much of them shows (0 = still water, nothing to look up). */
  uWaterRipple: { value: null as THREE.Texture | null },
  uWaterRippleOn: { value: 0 },
  /** Same layout as the ripples: 1 = water, under 0.2 = dry (inside a boat). Only looked at if there's anything dry. */
  uWaterMask: { value: null as THREE.Texture | null },
  uWaterDry: { value: 0 },
  /** Towards the sun or moon, and how bright the shade is by day (-1 at night: light comes from lamps all round). */
  uWaterSun: { value: new THREE.Vector3(0, 1, 0) },
  uWaterShade: { value: -1 },
  /** 1 while the surface is going to look at a copy of the picture: what is under water leaves its depth in the alpha. */
  uWaterMark: { value: 0 },
};

/** The waves: slope (x, z) and height (m) at a point. Three layers of one picture, sliding over each other. */
export const WAVES_GLSL = /* glsl */ `
uniform sampler2D uWaterWaves;
uniform float uWaterTime;
vec3 waterWaves(vec2 p, float k, float pace) {
  float t = uWaterTime * pace;
  vec3 a = texture2D(uWaterWaves, p / 6.3 + t * vec2(0.021, 0.012)).xyz;
  vec2 q = vec2(0.72 * p.x + 0.694 * p.y, -0.694 * p.x + 0.72 * p.y);
  vec3 b = texture2D(uWaterWaves, q / 3.7 + t * vec2(-0.034, 0.027)).xyz;
  vec2 r = vec2(0.31 * p.x - 0.951 * p.y, 0.951 * p.x + 0.31 * p.y);
  vec3 c = texture2D(uWaterWaves, r / 1.9 + t * vec2(0.041, 0.055)).xyz;
  b.xy = vec2(0.72 * b.x - 0.694 * b.y, 0.694 * b.x + 0.72 * b.y);
  c.xy = vec2(0.31 * c.x + 0.951 * c.y, -0.951 * c.x + 0.31 * c.y);
  return k * vec3(0.72 * a.xy + 0.6 * b.xy + 0.36 * c.xy, 0.72 * 6.3 * a.z + 0.6 * 3.7 * b.z + 0.36 * 1.9 * c.z);
}
`;

const FRAG = /* glsl */ `
uniform int uWaterN;
uniform vec4 uWaterRect[${MAX_WATER}];
uniform vec4 uWaterAt[${MAX_WATER}];
uniform vec3 uWaterCol[${MAX_WATER}];
uniform vec4 uWaterSlot[${MAX_WATER}];
uniform float uWaterPace[${MAX_WATER}];
uniform float uWaterTime;
uniform highp sampler2DArray uWaterCaustic;
uniform sampler2D uWaterRipple;
uniform float uWaterRippleOn;
uniform sampler2D uWaterMask;
uniform float uWaterDry;
uniform float uWaterMark;
uniform vec3 uWaterSun;
uniform float uWaterShade;
float waterDeep = -1.0;
// The loop at one spot, between two of its pictures
float waterLoop(vec2 uv, vec2 px, vec2 py, float f) {
  float i = floor(f);
  return mix(textureGrad(uWaterCaustic, vec3(uv, i), px, py).r, textureGrad(uWaterCaustic, vec3(uv, mod(i + 1.0, ${CAUSTIC_FRAMES}.0)), px, py).r, f - i);
}
// Bent light, 1 = average. Patches of the loop and of the same loop turned and at another moment, so it never looks tiled
float waterCaustic(vec2 p, vec2 px, vec2 py, float pace) {
  const mat2 turn = mat2(0.6, 0.8, -0.8, 0.6) / 2.4;
  float t = uWaterTime * (0.8 + 0.2 * pace) * ${(CAUSTIC_FRAMES / 4.5).toFixed(3)};
  float m = smoothstep(-0.3, 0.3, sin(p.x * 0.61 + 1.3 * sin(p.y * 0.37)) + sin(p.y * 0.53 + 1.1 * sin(p.x * 0.29)));
  float a = m < 0.99 ? waterLoop(p / 2.7, px / 2.7, py / 2.7, mod(t, ${CAUSTIC_FRAMES}.0)) : 0.0;
  float b = m > 0.01 ? waterLoop(turn * p, turn * px, turn * py, mod(t * 0.93 + 29.0, ${CAUSTIC_FRAMES}.0)) : 0.0;
  return mix(a, b, m) * ${CAUSTIC_WHITE}.0;
}
vec3 waterLight(vec3 seen, vec3 albedo) {
  vec3 p = vFlPos, px = dFdx(p), py = dFdy(p); // (outside any branch)
  // Which water this stands in, or else the nearest. (No pictures are looked up inside the loop: drivers write it out in
  // full for every body then, and the shader takes a third longer to build.)
  int w = -1;
  float aside = 2.4;
  for (int i = 0; i < ${MAX_WATER}; i++) {
    if (i >= uWaterN) break;
    vec4 r = uWaterRect[i];
    vec2 off = max(max(r.xy - p.xz, p.xz - r.zw), vec2(0.0));
    float d = max(off.x, off.y);
    if (d > aside || p.y > uWaterAt[i].x + 2.4 || p.y < uWaterAt[i].y - 0.3) continue;
    w = i;
    aside = d;
  }
  if (w < 0) return seen;
  vec4 at = uWaterAt[w];
  vec3 col = uWaterCol[w];
  float deep = at.x - p.y;
  if (deep > 0.0 && aside > 0.03) return seen; // the ground beside it
  if (deep > 0.0 && uWaterDry > 0.5 && textureLod(uWaterMask, p.xz * uWaterSlot[w].zw + uWaterSlot[w].xy, 0.0).r < 0.2) return seen; // the inside of a boat
  // Where the light that reaches this spot came through the surface: back along the sun's ray, which bends as it goes in.
  // So the lines stretch down a wall or a slope just as far as the sun is low.
  vec3 n = normalize(vFlNrm);
  float bent = sqrt(1.0 - 0.565 * dot(uWaterSun.xz, uWaterSun.xz));
  if (deep <= 0.0 || aside > 0.03) {
    // Above it: the light thrown back up, out of the water at the sun's angle and only onto what faces it
    float high = -deep, near = 1.0 - high / 2.4;
    // Light the water throws about, onto any side that faces it...
    float faces = clamp(0.6 - n.y, 0.0, 1.0) * (1.0 - aside / 2.4);
    if (aside > 0.03) faces *= smoothstep(0.0, 0.3, dot(n.xz, normalize(clamp(p.xz, uWaterRect[w].xy, uWaterRect[w].zw) - p.xz)) + max(-n.y, 0.0));
    vec2 slant = uWaterSun.xz / max(uWaterSun.y, 0.2), q = p.xz + slant * high;
    if (uWaterShade >= 0.0) {
      vec2 past = max(uWaterRect[w].xy - q, q - uWaterRect[w].zw);
      // ...and by day, much stronger, the sun itself coming back up
      faces = max(faces * 0.45, max(dot(n, vec3(uWaterSun.x, -uWaterSun.y, uWaterSun.z)), 0.0) * (1.0 - smoothstep(-0.06, 0.02, max(past.x, past.y))));
    }
    if (faces * near < 0.01) return seen;
    // (larger and softer than on the bottom: it comes from further away)
    return seen + albedo * col * waterCaustic(q * 0.6, 2.0 * (px.xz + slant * px.y), 2.0 * (py.xz + slant * py.y), uWaterPace[w]) * near * near * faces * 0.9;
  }
  vec2 slant = uWaterSun.xz * (0.752 / bent);
  float lines = waterCaustic(p.xz + slant * deep, px.xz - slant * px.y, py.xz - slant * py.y, uWaterPace[w]);
  if (uWaterRippleOn > 0.0) {
    // Ripples gather and spread the light too: brighter under a crest
    vec2 uv = p.xz * uWaterSlot[w].zw + uWaterSlot[w].xy, e = 2.0 / vec2(textureSize(uWaterRipple, 0));
    float h = textureLod(uWaterRipple, uv, 0.0).r * 4.0
      - textureLod(uWaterRipple, uv + vec2(e.x, 0.0), 0.0).r - textureLod(uWaterRipple, uv - vec2(e.x, 0.0), 0.0).r
      - textureLod(uWaterRipple, uv + vec2(0.0, e.y), 0.0).r - textureLod(uWaterRipple, uv - vec2(0.0, e.y), 0.0).r;
    lines += clamp(h * 38.0 * uWaterRippleOn, -0.6, 1.8);
  }
  // Only sunlight is gathered into lines, not the light of the sky: how much of what lights this spot is more than shade?
  float part = 0.55;
  if (uWaterShade >= 0.0) {
    float lit = dot(seen, vec3(0.333)) / max(dot(albedo, vec3(0.333)), 0.02);
    part = clamp(1.0 - uWaterShade * mix(0.6, 1.0, max(n.y, 0.0)) / max(lit, 0.01), 0.0, 0.75) * smoothstep(0.0, 0.2, dot(n, vec3(uWaterSun.x * 0.752, bent, uWaterSun.z * 0.752)));
  }
  seen *= 1.0 + (lines - 0.95) * part * smoothstep(0.0, 0.25, deep);
  // Sides also get what the water throws about, as they do just above it: one that faces away from the sun or moon isn't bare
  seen += albedo * col * lines * clamp(0.6 - n.y, 0.0, 1.0) * (uWaterShade < 0.0 ? 0.9 : 0.6);
  // How much water the eye looks through: the line of sight bends down as it goes in, so never far more than the depth
  vec3 v = cameraPosition - p;
  float dist = length(v), sinT = length(v.xz) / max(dist, 1e-3);
  float path = cameraPosition.y > at.x ? deep / sqrt(1.0 - 0.565 * sinT * sinT) : dist;
  vec3 through = exp(-path / at.z * vec3(2.3, 0.75, 0.62)) * exp(-deep / at.z * vec3(1.1, 0.35, 0.3));
  waterDeep = clamp(deep / max(at.x - at.y, 0.1), 0.0, 1.0);
  return seen * through + col * (1.0 - exp(-path * 1.5 / at.z));
}
`;

const PATCHED = 'waterPatched';

/** Let a material stand in the water (after patchShotLights, whose position and normal it uses). */
export function patchWater(mat: THREE.Material) {
  if (mat.userData[PATCHED]) return;
  mat.userData[PATCHED] = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    Object.assign(shader.uniforms, waterUniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', FRAG + '\nvoid main() {')
      .replace('#include <opaque_fragment>', 'outgoingLight = waterLight(outgoingLight, diffuseColor.rgb);\n#include <opaque_fragment>\nif (uWaterMark > 0.5 && waterDeep >= 0.0) gl_FragColor.a = waterDeep * 0.45;');
  };
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => key() + '|water';
  mat.needsUpdate = true;
}

/** Repeats without a seam: a sum of waves that all fit the picture a whole number of times. */
const N = 256;
const LUT = Array.from({ length: N }, (_, i) => Math.sin((i / N) * Math.PI * 2));
function spectrum(seed: number) {
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const waves: { kx: number; kz: number; ph: number; a: number }[] = [];
  for (let n = 0; n < 34; n++) {
    const k = 1.6 + 11 * rnd() ** 1.5, dir = rnd() * Math.PI * 2;
    const kx = Math.round(Math.cos(dir) * k), kz = Math.round(Math.sin(dir) * k), len = Math.hypot(kx, kz);
    if (len < 1) continue;
    waves.push({ kx, kz, ph: Math.floor(rnd() * N), a: (0.6 + 0.4 * rnd()) / len ** 1.75 });
  }
  return waves;
}
/** Slope x, slope z, height for a picture 1 × 1 in size, scaled so the slope's RMS is 1. */
function field(seed: number): Float32Array {
  const waves = spectrum(seed), out = new Float32Array(N * N * 3), TAU = Math.PI * 2, M = N - 1;
  let sum = 0;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      let h = 0, x = 0, z = 0;
      for (const w of waves) {
        const p = (((w.kx * i + w.kz * j + w.ph) % N) + N) & M, c = LUT[(p + N / 4) & M]! * w.a * TAU;
        h += LUT[p]! * w.a;
        x += c * w.kx;
        z += c * w.kz;
      }
      out.set([x, z, h], (j * N + i) * 3);
      sum += x * x + z * z;
    }
  const k = 1 / Math.sqrt(sum / (N * N));
  for (let i = 0; i < out.length; i++) out[i]! *= k;
  return out;
}

/** The waves (half floats: 8 bits would show as steps in the reflections), with its smaller sizes made here. */
export function waveTexture(): THREE.DataTexture {
  let size = N, px = new Float32Array(N * N * 4);
  const f = field(11);
  for (let i = 0; i < N * N; i++) px.set([f[i * 3]!, f[i * 3 + 1]!, f[i * 3 + 2]!, 1], i * 4);
  const levels: { data: Uint16Array<ArrayBuffer>; width: number; height: number }[] = [];
  for (;;) {
    const half = new Uint16Array(size * size * 4);
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(px[i]!);
    levels.push({ data: half, width: size, height: size });
    if (size === 1) break;
    const s = size / 2, next = new Float32Array(s * s * 4);
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) for (let c = 0; c < 4; c++) {
      const a = (j * 2 * size + i * 2) * 4 + c, b = a + size * 4;
      next[(j * s + i) * 4 + c] = (px[a]! + px[a + 4]! + px[b]! + px[b + 4]!) / 4;
    }
    px = next;
    size = s;
  }
  const t = new THREE.DataTexture(levels[0]!.data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  t.mipmaps = levels;
  t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Shows even light until the loop is there. */
export function causticsBefore(): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(new Uint8Array([Math.round(255 / CAUSTIC_WHITE)]), 1, 1, 1);
  t.format = THREE.RedFormat;
  t.needsUpdate = true;
  return t;
}

let loading: Promise<void> | null = null;
/** The baked light on the bottom of water (once, for all maps). Never rejects: without it the light is even. */
export function loadCaustics(): Promise<void> {
  return (loading ??= (async () => {
    const n = CAUSTIC_SIZE, bmp = await createImageBitmap(await (await fetch('/water/caustics.webp')).blob());
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const cols = c.width / n, out = new Uint8Array(n * n * CAUSTIC_FRAMES);
    for (let f = 0; f < CAUSTIC_FRAMES; f++) {
      const px = ctx.getImageData((f % cols) * n, Math.floor(f / cols) * n, n, n).data, at = f * n * n;
      for (let i = 0; i < n * n; i++) out[at + i] = px[i * 4]!;
    }
    const t = new THREE.DataArrayTexture(out, n, n, CAUSTIC_FRAMES);
    t.format = THREE.RedFormat;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    waterUniforms.uWaterCaustic.value?.dispose();
    waterUniforms.uWaterCaustic.value = t;
  })().catch((e) => console.error('water light failed to load', e)));
}
