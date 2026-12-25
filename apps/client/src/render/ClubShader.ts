import * as THREE from 'three';

/**
 * What a club adds to the materials of its map and of the people in it (render/ClubShow.ts drives the numbers):
 *   - low fog on the floors, thickest in the sunken dance floor, in the colour of the light it lies in, lit up by muzzle
 *     flashes. Worked out per pixel from how far the eye looks through it: no layers of see-through planes
 *   - the pools of the moving spotlights
 *   - on the baked map only: the part of the light that moves with the music (`<map>.beat.webp`)
 * Nothing but one test per pixel on any other map.
 */
export const SPOTS = 4;
/** Areas in the open air (ClubDef.open), at most. */
const OPEN = 3;
/** What is left of the light on people and props while the power is off, on top of clubDim: indoors, in the open. */
const DARK_IN = [0.3, 0.42, 0.64] as const, DARK_OUT = [1.0, 1.32, 1.95] as const;
export const clubUniforms = {
  uClubOn: { value: 0 },
  /** The fog from above (scripts/bake-lightmap.ts): left half the light in it, right half how thick + the two shares. */
  uClubFog: { value: null as THREE.Texture | null },
  /** World xz → its left half: offset, scale. */
  uClubFogAt: { value: new THREE.Vector4() },
  /** The sunken floor: x0, x1, z0, z1, and how deep. */
  uClubPit: { value: new THREE.Vector4() },
  uClubPitY: { value: 0 },
  uClubNoise: { value: null as THREE.Texture | null },
  uClubDrift: { value: new THREE.Vector4() },
  uClubThick: { value: 1 },
  /** Extra light (−1…) in what moves with the music: the rings' west half, their east half, the bar. */
  uClubMove: { value: new THREE.Vector3() },
  /** The power cut: how far the lights that don't move with the music are out (0..1). */
  uClubOut: { value: 0 },
  /** The power is off altogether (0..1): only the city's light is left, and it hardly gets indoors. */
  uClubDark: { value: 0 },
  uClubOpen: { value: Array.from({ length: OPEN }, () => new THREE.Vector4(1e4, 1e4, 1e4, 1e4)) },
  /** The bright part that runs round the rings: where it is now (radians, 0 = east), how strong (0..1). */
  uClubTurn: { value: new THREE.Vector2() },
  /** The column of light: how bright each kick makes it, newest first, running up it. */
  uClubKicks: { value: new Array<number>(8).fill(0.4) },
  uClubRoomLo: { value: new THREE.Vector3() },
  uClubRoomHi: { value: new THREE.Vector3() },
  uClubSpotPos: { value: Array.from({ length: SPOTS }, () => new THREE.Vector3()) },
  uClubSpotDir: { value: Array.from({ length: SPOTS }, () => new THREE.Vector3(0, -1, 0)) },
  uClubSpotCol: { value: new THREE.Vector3() },
};

const FRAG = /* glsl */ `
#define CLUB
uniform float uClubOn;
uniform sampler2D uClubFog;
uniform vec4 uClubFogAt;
uniform vec4 uClubPit;
uniform float uClubPitY;
uniform sampler2D uClubNoise;
uniform vec4 uClubDrift;
uniform float uClubThick;
uniform vec3 uClubMove;
uniform float uClubOut;
uniform float uClubDark;
uniform vec4 uClubOpen[${OPEN}];
uniform vec3 uClubRoomLo;
uniform vec3 uClubRoomHi;
uniform vec3 uClubSpotPos[${SPOTS}];
uniform vec3 uClubSpotDir[${SPOTS}];
uniform vec3 uClubSpotCol;
vec3 clubSpots(vec3 n) {
  vec3 p = vFlPos;
  if (any(lessThan(p, uClubRoomLo - 0.1)) || any(greaterThan(p, uClubRoomHi + 0.1))) return vec3(0.0);
  float sum = 0.0;
  for (int i = 0; i < ${SPOTS}; i++) {
    vec3 L = uClubSpotPos[i] - p;
    float d = length(L);
    L /= max(d, 1e-3);
    sum += smoothstep(0.9848, 0.9925, dot(-L, uClubSpotDir[i])) * (max(dot(n, L), 0.0) * 0.85 + 0.15);
  }
  return uClubSpotCol * sum;
}
vec3 clubLight(vec3 seen, vec3 albedo) {
  vec3 n = normalize(vFlNrm);
#ifndef USE_LIGHTMAP
  // The power is off: people and props have no baked light of their own for that, so they go by where they stand
  if (uClubDark > 0.0) {
    float off = 1e4;
    for (int i = 0; i < ${OPEN}; i++) {
      vec2 o = max(max(uClubOpen[i].xz - vFlPos.xz, vFlPos.xz - uClubOpen[i].yw), vec2(0.0));
      off = min(off, max(o.x, o.y));
    }
    vec3 flash = albedo * flLight;
    seen = flash + max(seen - flash, vec3(0.0)) * mix(vec3(1.0), mix(vec3(${DARK_OUT.join(', ')}), vec3(${DARK_IN.join(', ')}), smoothstep(0.0, 3.0, off)), uClubDark);
  }
#endif
  vec3 spots = clubSpots(n);
  seen += albedo * spots;
  bool pit = vFlPos.x > uClubPit.x && vFlPos.x < uClubPit.y && vFlPos.z > uClubPit.z && vFlPos.z < uClubPit.w;
  float ground = pit ? uClubPitY : 0.0;
  float y0 = max(vFlPos.y - ground, 0.0), y1 = max(cameraPosition.y - ground, 0.0);
  if (min(y0, y1) > 1.4) return seen;
  vec2 uv = vFlPos.xz * uClubFogAt.zw + uClubFogAt.xy;
  vec2 edge = 0.5 / vec2(textureSize(uClubFog, 0));
  uv = clamp(uv, edge, vec2(0.5, 1.0) - edge);
  vec3 body = textureLod(uClubFog, uv + vec2(0.5, 0.0), 0.0).rgb;
  if (body.r < 0.004) return seen;
  // How much fog the eye looks through: it thins out upwards (H), so the sum along the line has a closed form
  const float H = 0.2;
  float dist = min(distance(cameraPosition, vFlPos), 28.0);
  float e0 = exp(-y0 / H), e1 = exp(-y1 / H), dy = y1 - y0;
  float through = dist * (abs(dy) < 0.02 ? e0 : H * (e0 - e1) / dy);
  float lod = max(0.0, log2(dist * 0.06));
  float wisps = textureLod(uClubNoise, vFlPos.xz * 0.085 + uClubDrift.xy, lod).r + textureLod(uClubNoise, vFlPos.zx * 0.19 + uClubDrift.zw, lod + 1.0).r;
  float a = min(1.0 - exp(-through * body.r * uClubThick * (0.25 + 0.4 * wisps * wisps)), 0.86);
  vec3 light = pow(textureLod(uClubFog, uv, 0.0).rgb, vec3(2.2)) * max(0.0, 1.0 + body.g * mix(uClubMove.x, uClubMove.y, smoothstep(-6.0, 6.0, vFlPos.x)) + body.b * uClubMove.z - uClubOut * (1.0 - body.g - body.b));
  light += uClubOut * mix(vec3(0.022, 0.026, 0.036), vec3(0.0035, 0.005, 0.008), uClubDark); // (by the city's light: grey)
  vec3 fog = light * 0.46 + spots * 0.34 + flLight * 0.5;
  return mix(seen, fog, a);
}
`;

const PATCHED = 'clubPatched';

/** Add the club's fog and spotlights to a material (after patchShotLights, whose position and normal it uses). */
export function patchClub(mat: THREE.Material) {
  if (mat.userData[PATCHED]) return;
  mat.userData[PATCHED] = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    Object.assign(shader.uniforms, clubUniforms);
    // Our function goes after the flashlights' own (it uses what they add up to), our term after theirs
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', FRAG + '\nvoid main() {')
      .replace('#include <opaque_fragment>', 'if (uClubOn > 0.5) outgoingLight = clubLight(outgoingLight, diffuseColor.rgb);\n#include <opaque_fragment>');
  };
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => key() + '|club';
  mat.needsUpdate = true;
}

/** The same for what isn't drawn with that shader: your own gun, held at (x, z). */
export function clubTint(x: number, z: number, out: THREE.Color): THREE.Color {
  const k = clubUniforms.uClubDark.value;
  if (k <= 0) return out.setRGB(1, 1, 1);
  let off = 1e4;
  for (const o of clubUniforms.uClubOpen.value) off = Math.min(off, Math.max(o.x - x, x - o.y, o.z - z, z - o.w, 0));
  const s = Math.min(1, off / 3), e = s * s * (3 - 2 * s);
  const mix = (c: 0 | 1 | 2) => 1 + (DARK_OUT[c] + (DARK_IN[c] - DARK_OUT[c]) * e - 1) * k;
  return out.setRGB(mix(0), mix(1), mix(2));
}

/** The light left when the power is out, baked: brightness, and its colour (× the brightest it gets). */
export interface NightLight { tex: THREE.Texture; color: THREE.Vector3 }

/**
 * Baked map surfaces: move the share of their light that follows the music, and in a blackout take away everything but
 * what the city gives.
 */
export function patchBeatLightmap(mat: THREE.MeshBasicMaterial, share: THREE.Texture, night: NightLight | null) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    Object.assign(shader.uniforms, { uClubMoveL: clubUniforms.uClubMove, uClubOutL: clubUniforms.uClubOut, uClubShare: { value: share }, uClubNight: { value: night?.tex ?? null }, uClubNightCol: { value: night?.color ?? null } });
    shader.fragmentShader = `uniform sampler2D uClubShare;\nuniform vec3 uClubMoveL;\n${night ? 'uniform sampler2D uClubNight;\nuniform vec3 uClubNightCol;\nuniform float uClubOutL;\n' : ''}` + shader.fragmentShader.replace(
      '#include <aomap_fragment>',
      /* glsl */ `#ifdef USE_LIGHTMAP
  vec3 clubShare = texture2D(uClubShare, vLightMapUv).rgb;
  float clubPart = 1.0 + dot(clubShare, uClubMoveL);
${night ? `  if (uClubOutL > 0.0) {
    float dim = texture2D(uClubNight, vLightMapUv).r;
    reflectedLight.indirectDiffuse *= max(0.0, clubPart - uClubOutL * (1.0 - dot(clubShare, vec3(1.0))));
    reflectedLight.indirectDiffuse += uClubOutL * dim * dim * uClubNightCol;
  } else ` : '  '}reflectedLight.indirectDiffuse *= clubPart;
#endif
#include <aomap_fragment>`,
    );
  };
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => key() + (night ? '|beat+night' : '|beat');
  mat.needsUpdate = true;
}

/**
 * Light strips: brighter and darker with their group (`aBeat`). A bright stretch runs round the rings, and each kick runs
 * up the column.
 */
export function patchBeatGlow(mat: THREE.MeshBasicMaterial, y0: number, y1: number) {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uClubMoveV: clubUniforms.uClubMove, uClubKicks: clubUniforms.uClubKicks, uClubTurn: clubUniforms.uClubTurn, uClubOutV: clubUniforms.uClubOut, uClubDarkV: clubUniforms.uClubDark });
    shader.vertexShader = /* glsl */ `
attribute float aBeat;
uniform vec3 uClubMoveV;
uniform float uClubKicks[8];
uniform float uClubOutV;
uniform float uClubDarkV;
varying vec3 vRing;
` + shader.vertexShader.replace('#include <color_vertex>', /* glsl */ `#include <color_vertex>
  vRing = vec3(position.xz, 0.0);
  if (aBeat > 2.5) {
    float up = clamp((position.y - ${y0.toFixed(2)}) / ${(y1 - y0).toFixed(2)}, 0.0, 0.999) * 7.0;
    int k = int(up);
    vColor.rgb *= max(0.02, mix(uClubKicks[k], uClubKicks[k + 1], up - float(k)));
  } else if (aBeat > 1.5) vColor.rgb *= max(0.02, 1.0 + 1.2 * uClubMoveV.z);
  else if (aBeat > 0.5) {
    vColor.rgb *= max(0.02, 1.0 + 0.5 * (uClubMoveV.x + uClubMoveV.y));
    vRing.z = 1.0;
  } else vColor.rgb *= 1.0 - 0.98 * uClubOutV;
  vColor.rgb = mix(vColor.rgb, dot(vColor.rgb, vec3(0.3, 0.5, 0.2)) * vec3(0.72, 1.0, 1.6), 0.7 * uClubDarkV); // (a dead lamp has little colour)`);
    // (per pixel: a side of a ring is a single long box)
    shader.fragmentShader = 'uniform vec2 uClubTurn;\nvarying vec3 vRing;\n' + shader.fragmentShader.replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
  if (vRing.z > 0.5) {
    float at = 0.5 + 0.5 * cos(atan(vRing.y * 0.82, vRing.x) - uClubTurn.x);
    diffuseColor.rgb *= 1.0 + uClubTurn.y * (1.15 * at * at * at - 0.36);
  }`);
  };
  mat.customProgramCacheKey = () => `beat-glow${y0}|${y1}`;
}
