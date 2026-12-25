import * as THREE from 'three';
import type { MapDef } from '@blockops/shared';
import { MAX_POINTS, shotLightUniforms } from './ShotLights.ts';
import { MAX_WATER, WAVES_GLSL, causticsBefore, loadCaustics, waterUniforms, waveTexture } from './WaterShader.ts';

/**
 * Water (docs/design/WATER.md): any map with `water` in its definition gets it (pools, canals, flooded cellars).
 *   surface    waves that really move (a fine grid), mirroring what stands round it and bending what lies under it
 *   ripples    a small wave simulation on the GPU for each body: rings where a bullet goes in, wakes behind people wading,
 *              all bouncing off the sides and off what stands in the water
 *   splashes   pale cubes thrown up (no foam on the water: owner)
 *   under it   the water's colour and wandering lines of light (WaterShader, in the materials of the map and of people)
 * Looks and sounds only: movement and bullets are the same as without it.
 *
 * What it costs, and only while some of the water is really on your screen (the graphics card is asked each frame, so
 * water behind a wall costs nothing): the scene drawn once more at half size for the mirror, one copy of the picture for
 * what's under the surface, and one draw for all the water. Low quality: neither; the sky's colours and plain see-through.
 */
const DROPS = 16;
const STEP = 1 / 60;
/** How fast ripples travel (m/s) and how much of them is left after each step. */
const SPEED = 1.35;
const KEEP = 0.99;
const CUBES = 160;
/** A wader is this wide in the water (m). */
const BODY_R = 0.3;

interface Body { x0: number; z0: number; x1: number; z1: number; y: number; floor: number; row: number }
/** `air`: how long they've been falling (s). `quiet`: how long since they were last heard going in or out (s). */
interface Wader { x: number; y: number; z: number; in: boolean; walked: number; seen: number; air: number; quiet: number }
interface Cube { x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number; life: number; top: number }

/** A bullet, somebody falling in, a leg going in, somebody getting out, an explosion. */
export type SplashKind = 'bullet' | 'drop' | 'step' | 'out' | 'blast';
export type SplashSound = (x: number, y: number, z: number, kind: SplashKind, size: number, who: number) => void;

interface Live {
  bodies: Body[];
  surface: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  cubes: THREE.InstancedMesh;
  /** Ripples: two pictures, each step reads one and writes the other. */
  ripple: THREE.WebGLRenderTarget[];
  sim: THREE.ShaderMaterial;
  now: number;
  dx: number;
  drops: number;
  /** Seconds the ripples still matter for (they die away by themselves). */
  busy: number;
  cleared: boolean;
  acc: number;
  waders: Map<number, Wader>;
  frame: number;
  // Is it on the screen? (occlusion query)
  query: WebGLQuery | null;
  asked: boolean;
  drawnAt: number;
  seenAt: number;
  mirror: THREE.WebGLRenderTarget | null;
  behind: THREE.FramebufferTexture | null;
  copying: boolean;
  onSplash: SplashSound | null;
}
let live: Live | null = null;
let good = true;

/** No reflections and no bent view of the bottom (the low quality preset). */
export function setWaterQuality(high: boolean) {
  good = high;
}

/** This map has no water: the shaders and the hooks below do nothing. */
export function waterOff() {
  const l = live;
  live = null;
  waterUniforms.uWaterN.value = 0;
  waterUniforms.uWaterRippleOn.value = 0;
  waterUniforms.uWaterMark.value = 0;
  waterUniforms.uWaterRipple.value = null;
  waterUniforms.uWaterMask.value?.dispose();
  waterUniforms.uWaterMask.value = null;
  waterUniforms.uWaterDry.value = 0;
  ownUniforms.uMirror.value = ownUniforms.uBehind.value = null;
  ownUniforms.uMirrorOn.value = ownUniforms.uBehindOn.value = 0;
  if (!l) return;
  for (const t of l.ripple) t.dispose();
  l.sim.dispose();
  l.mirror?.dispose();
  l.behind?.dispose();
}

export const onSplash = (f: SplashSound) => { if (live) live.onSplash = f; };

// ------------------------------------------------------------------ building it

export function buildWater(map: MapDef): THREE.Group {
  waterOff();
  const defs = map.water!.slice(0, MAX_WATER), u = waterUniforms;
  u.uWaterWaves.value ??= waveTexture();
  u.uWaterCaustic.value ??= causticsBefore();
  void loadCaustics();
  // All the bodies' ripples share one picture, one under the other. 4 cm to a dot, coarser if there is a lot of water
  const size = (d: (typeof defs)[number]) => [d.area[1] - d.area[0], d.area[3] - d.area[2]] as const;
  const wide = Math.max(...defs.map((d) => size(d)[0])), long = defs.reduce((s, d) => s + size(d)[1], 0);
  const dx = Math.max(0.04, Math.sqrt((wide * long) / 130_000), wide / 1024, long / 2000);
  const W = Math.ceil(wide / dx), rows = defs.map((d) => Math.ceil(size(d)[1] / dx)), H = rows.reduce((a, b) => a + b + 1, 0);
  // 255 = water, 100 = something stands in it (and all round the edge), 0 = dry
  const mask = new Uint8Array(W * H).fill(100), bodies: Body[] = [];
  let row = 0;
  defs.forEach((d, i) => {
    const [x0, x1, z0, z1] = d.area;
    bodies.push({ x0, z0, x1, z1, y: d.y, floor: d.floor, row });
    for (let j = 0; j < rows[i]!; j++) for (let k = 0; k < W; k++) {
      const x = x0 + (k + 0.5) * dx, z = z0 + (j + 0.5) * dx;
      if (d.dry?.some((o) => within(o, x, z))) mask[(row + j) * W + k] = 0;
      else if (x < x1 && z < z1 && !d.solids?.some((s) => x > s[0] && x < s[1] && z > s[2] && z < s[3])) mask[(row + j) * W + k] = 255;
    }
    u.uWaterRect.value[i]!.set(x0, z0, x1, z1);
    u.uWaterAt.value[i]!.set(d.y, d.floor, d.clear, 0.018 + 0.2 * d.wind ** 2);
    u.uWaterPace.value[i] = d.speed ?? 1;
    const c = new THREE.Color(d.color);
    u.uWaterCol.value[i]!.set(c.r, c.g, c.b);
    u.uWaterSlot.value[i]!.set(-x0 / dx / W, (row - z0 / dx) / H, 1 / (dx * W), 1 / (dx * H));
    row += rows[i]! + 1;
  });
  u.uWaterN.value = bodies.length;
  u.uWaterSun.value.set(...map.sun.dir).normalize();
  const sky = new THREE.Color(map.ambient.sky);
  u.uWaterShade.value = map.time === 'night' ? -1 : 0.43 * map.ambient.intensity * (sky.r + sky.g + sky.b) / 3; // (0.43: AMBIENT_SCALE of the light bake)

  const target = () => new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false });
  const maskTex = new THREE.DataTexture(mask, W, H, THREE.RedFormat);
  maskTex.minFilter = maskTex.magFilter = THREE.LinearFilter;
  maskTex.needsUpdate = true;
  u.uWaterMask.value = maskTex;
  u.uWaterDry.value = defs.some((d) => d.dry?.length) ? 1 : 0;
  const surface = makeSurface(map, bodies, dx);
  const cubes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xc9e6ee, emissive: new THREE.Color(defs[0]!.color).lerp(new THREE.Color(0xffffff), 0.22) }), CUBES);
  cubes.name = 'map:water:drops';
  cubes.frustumCulled = false;
  cubes.visible = false;
  cubes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  live = {
    bodies, surface, cubes, ripple: [target(), target()], sim: simMaterial(maskTex, W, H, (SPEED * STEP / dx) ** 2), now: 0, dx, drops: 0, busy: 0, cleared: false, acc: 0,
    waders: new Map(), frame: 0, query: null, asked: false, drawnAt: -9, seenAt: -99, mirror: null, behind: null, copying: false, onSplash: null,
  };
  cubeList.length = 0;
  const group = new THREE.Group();
  group.name = 'map:water';
  group.add(surface, cubes);
  return group;
}

/** Is x, z inside this outline? */
function within(o: [number, number][], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = o.length - 1; i < o.length; j = i++) {
    const [ax, az] = o[i]!, [bx, bz] = o[j]!;
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

const ownUniforms = {
  uMirror: { value: null as THREE.Texture | null },
  uMirrorAt: { value: new THREE.Matrix4() },
  uMirrorOn: { value: 0 },
  uMirrorY: { value: 0 },
  uBehind: { value: null as THREE.Texture | null },
  uBehindOn: { value: 0 },
  uRes: { value: new THREE.Vector2(1, 1) },
  uSee: { value: new THREE.Matrix4() },
};

function makeSurface(map: MapDef, bodies: Body[], dx: number): Live['surface'] {
  // A grid fine enough for the waves and ripples to be real bumps
  const area = bodies.reduce((s, b) => s + (b.x1 - b.x0) * (b.z1 - b.z0), 0), cell = Math.max(0.12, dx * 2, Math.sqrt(area / 16_000));
  const pos: number[] = [], idx: number[] = [];
  bodies.forEach((b, i) => {
    const nx = Math.ceil((b.x1 - b.x0) / cell), nz = Math.ceil((b.z1 - b.z0) / cell), base = pos.length / 3;
    for (let j = 0; j <= nz; j++) for (let k = 0; k <= nx; k++) pos.push(b.x0 + ((b.x1 - b.x0) * k) / nx, i, b.z0 + ((b.z1 - b.z0) * j) / nz);
    for (let j = 0; j < nz; j++) for (let k = 0; k < nx; k++) { const a = base + j * (nx + 1) + k, c = a + nx + 1; idx.push(a, c, a + 1, a + 1, c, c + 1); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const lo = new THREE.Vector3(Math.min(...bodies.map((b) => b.x0)), Math.min(...bodies.map((b) => b.y)) - 0.2, Math.min(...bodies.map((b) => b.z0)));
  const hi = new THREE.Vector3(Math.max(...bodies.map((b) => b.x1)), Math.max(...bodies.map((b) => b.y)) + 0.2, Math.max(...bodies.map((b) => b.z1)));
  g.boundingBox = new THREE.Box3(lo, hi);
  g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
  const sun = new THREE.Vector3(...map.sun.dir).normalize();
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...waterUniforms, ...ownUniforms, ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uPtPos: shotLightUniforms.uPtPos, uPtCol: shotLightUniforms.uPtCol,
      uSkyTop: { value: new THREE.Color(map.sky.top) }, uSkyLow: { value: new THREE.Color(map.sky.horizon) },
      uSunDir: { value: sun }, uSunCol: { value: new THREE.Color(map.sun.color).multiplyScalar(Math.min(0.22, map.sun.intensity ** 2 * 0.5)) },
      uSunMost: { value: map.time === 'night' ? 9 : 0.28 }, // by day: pale, or it looks like foam
    },
    fog: true,
    transparent: true,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      uniform vec4 uWaterAt[${MAX_WATER}], uWaterSlot[${MAX_WATER}];
      uniform sampler2D uWaterRipple;
      uniform float uWaterRippleOn, uWaterPace[${MAX_WATER}];
      ${WAVES_GLSL}
      varying vec3 vP;
      flat varying int vBody;
      void main() {
        vBody = int(position.y + 0.5);
        vec4 at = uWaterAt[vBody];
        vP = vec3(position.x, at.x, position.z);
        vP.y += waterWaves(vP.xz, at.w, uWaterPace[vBody]).z;
        if (uWaterRippleOn > 0.0) vP.y += uWaterRippleOn * texture2D(uWaterRipple, vP.xz * uWaterSlot[vBody].zw + uWaterSlot[vBody].xy).r;
        vec4 mvPosition = viewMatrix * vec4(vP, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform vec4 uWaterAt[${MAX_WATER}], uWaterSlot[${MAX_WATER}], uWaterRect[${MAX_WATER}];
      uniform vec3 uWaterCol[${MAX_WATER}];
      uniform sampler2D uWaterRipple, uMirror, uBehind;
      uniform sampler2D uWaterMask;
      uniform float uWaterPace[${MAX_WATER}];
      uniform float uWaterRippleOn, uWaterDry, uMirrorOn, uMirrorY, uBehindOn;
      uniform mat4 uMirrorAt, uSee;
      uniform vec2 uRes;
      uniform vec3 uSkyTop, uSkyLow, uSunDir, uSunCol;
      uniform float uSunMost;
      uniform vec4 uPtPos[${MAX_POINTS}];
      uniform vec3 uPtCol[${MAX_POINTS}];
      ${WAVES_GLSL}
      varying vec3 vP;
      flat varying int vBody;
      vec2 onScreen(vec3 p) { vec4 c = uSee * vec4(p, 1.0); return c.xy / c.w * 0.5; }
      void main() {
        vec4 at = uWaterAt[vBody];
        if (uWaterDry > 0.5 && textureLod(uWaterMask, vP.xz * uWaterSlot[vBody].zw + uWaterSlot[vBody].xy, 0.0).r < 0.2) discard; // inside a boat
        vec2 slope = waterWaves(vP.xz, at.w, uWaterPace[vBody]).xy;
        float crest = 0.0;
        if (uWaterRippleOn > 0.0) {
          vec4 slot = uWaterSlot[vBody];
          vec2 uv = vP.xz * slot.zw + slot.xy, e = 1.0 / vec2(textureSize(uWaterRipple, 0));
          vec2 d = vec2(
            texture2D(uWaterRipple, uv + vec2(e.x, 0.0)).r - texture2D(uWaterRipple, uv - vec2(e.x, 0.0)).r,
            texture2D(uWaterRipple, uv + vec2(0.0, e.y)).r - texture2D(uWaterRipple, uv - vec2(0.0, e.y)).r);
          d *= 0.5 * slot.zw / e * uWaterRippleOn;
          slope += d * 1.35;
          crest = clamp(dot(d, vec2(0.62, 0.78)) * 5.0, -0.5, 1.0);
        }
        vec3 v = cameraPosition - vP;
        float dist = length(v);
        v /= dist;
        vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
        if (v.y < 0.0) {
          // From under it: the surface is a pale, wobbling skin
          gl_FragColor = vec4(mix(uWaterCol[vBody], uSkyLow, 0.35) * (0.8 + 1.5 * abs(slope.x + slope.y)), 0.55);
          #include <colorspace_fragment>
          gl_FragColor.rgb *= gl_FragColor.a;
          return;
        }
        float nv = dot(n, v);
        if (nv < 0.04) { n = normalize(n + v * (0.04 - nv)); nv = max(dot(n, v), 0.04); }
        float shine = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
        vec3 r = reflect(-v, n);
        r.y = abs(r.y) + 0.004;
        // What it mirrors: the scene as seen from below the surface, looked up where the bent ray goes
        vec3 mirrored = mix(uSkyLow, uSkyTop, smoothstep(0.0, 0.55, r.y));
        if (uMirrorOn > 0.0 && abs(at.x - uMirrorY) < 0.02) {
          // Where the eye under the water looks out through the surface for that ray. Never past the side of the pool: the
          // mirror has nothing there but the sky seen through the ground, which made pale streaks along the walls
          vec3 e = vec3(cameraPosition.x, 2.0 * at.x - cameraPosition.y, cameraPosition.z), to = vec3(vP.x, at.x, vP.z) + r * 5.0 - e;
          vec2 out2 = clamp(e.xz + to.xz * ((at.x - e.y) / to.y), uWaterRect[vBody].xy + 0.04, uWaterRect[vBody].zw - 0.04);
          vec4 m = uMirrorAt * vec4(out2.x, at.x, out2.y, 1.0);
          float soft = clamp(0.35 + log2(1.0 + dist * 0.09), 0.0, 2.5);
          mirrored = mix(mirrored, sRGBTransferEOTF(textureLod(uMirror, m.xy / m.w, soft)).rgb, uMirrorOn);
        }
        // Lights glancing off the waves: the sun or moon, muzzle flashes, fires
        vec3 glint = min(uSunCol * pow(max(dot(r, uSunDir), 0.0), 900.0) * 0.9, vec3(uSunMost));
        for (int i = 0; i < ${MAX_POINTS}; i++) {
          float reach = uPtPos[i].w;
          if (reach <= 0.0) continue;
          vec3 l = uPtPos[i].xyz - vP;
          float d = length(l);
          if (d >= reach) continue;
          float fall = (1.0 - smoothstep(reach * 0.45, reach, d)) / (1.0 + 0.35 * d * d);
          glint += uPtCol[i] * pow(max(dot(r, l / max(d, 1e-3)), 0.0), 60.0) * fall * 1.5;
        }
        // What lies under it, bent: how far from where flat water would show it, for the depth there really is here
        vec3 c = mirrored + glint;
        float a = min(1.0, shine + dot(glint, vec3(0.33)));
        if (uBehindOn > 0.5) {
          vec2 here = gl_FragCoord.xy / uRes;
          vec4 under = texture2D(uBehind, here);
          vec3 t = refract(-v, n, 0.752), t0 = refract(-v, vec3(0.0, 1.0, 0.0), 0.752);
          float deep = under.a < 0.5 ? under.a / 0.45 * (at.x - at.y) : 0.0;
          vec2 off = onScreen(vP + t * (deep / max(-t.y, 0.2))) - onScreen(vP + t0 * (deep / max(-t0.y, 0.2)));
          vec2 edge = 1.0 / uRes;
          vec4 bent = texture2D(uBehind, clamp(here + off, edge, 1.0 - edge));
          if (bent.a > 0.5) bent = texture2D(uBehind, clamp(here + off * 0.35, edge, 1.0 - edge)); // (something in front of the water)
          if (bent.a < 0.5) under = bent;
          c = sRGBTransferEOTF(under).rgb * (1.0 - shine) + mirrored * shine + glint;
          a = 1.0;
        }
        c *= 1.0 + crest; // ripples catch the light on one side
        #ifdef USE_FOG
          c = mix(c, fogColor, smoothstep(fogNear, fogFar, vFogDepth));
        #endif
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
        gl_FragColor.rgb *= gl_FragColor.a;
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'map:water:surface';
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = -1; // before smoke, glass and beams, which can be in front of it
  mesh.userData.ownRender = true;
  mesh.onBeforeRender = (gl) => beforeSurface(gl);
  mesh.onAfterRender = (gl) => afterSurface(gl);
  return mesh;
}

// ------------------------------------------------------------------ drawing it

const res = new THREE.Vector2();
/** Everything solid is on the screen, the water comes next: copy the picture, and start asking whether any of the water shows. */
function beforeSurface(gl: THREE.WebGLRenderer) {
  const l = live;
  if (!l) return;
  l.drawnAt = l.frame;
  if (l.copying && l.behind) gl.copyFramebufferToTexture(l.behind);
  const c = gl.getContext() as WebGL2RenderingContext;
  if (!l.query) l.query = c.createQuery();
  if (l.query && !l.asked) c.beginQuery(c.ANY_SAMPLES_PASSED_CONSERVATIVE, l.query);
}
function afterSurface(gl: THREE.WebGLRenderer) {
  const l = live;
  if (!l) return;
  const c = gl.getContext() as WebGL2RenderingContext;
  if (l.query && !l.asked) { c.endQuery(c.ANY_SAMPLES_PASSED_CONSERVATIVE); l.asked = true; }
  // (anything drawn after this frame without prepareWater must not leave marks in the alpha)
  waterUniforms.uWaterMark.value = 0;
  ownUniforms.uBehindOn.value = 0;
}

const virtual = new THREE.PerspectiveCamera();
const plane = new THREE.Plane(), clip = new THREE.Vector4(), q4 = new THREE.Vector4();
const eye = new THREE.Vector3(), look = new THREE.Vector3(), rot = new THREE.Matrix4(), UP = new THREE.Vector3(0, 1, 0);
const hidden: THREE.Object3D[] = [];

/**
 * Just before the world is drawn: moves the ripples on, and if any water is on the screen draws what it mirrors.
 */
export function prepareWater(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, warming = false) {
  const l = live;
  if (!l) return;
  l.frame++;
  stepRipples(gl, l);
  const c = gl.getContext() as WebGL2RenderingContext;
  if (l.asked && l.query && c.getQueryParameter(l.query, c.QUERY_RESULT_AVAILABLE)) {
    if (c.getQueryParameter(l.query, c.QUERY_RESULT)) l.seenAt = l.frame;
    l.asked = false;
  }
  if (l.drawnAt < l.frame - 2) l.seenAt = Math.min(l.seenAt, l.frame - 20); // (not even in front of the camera)
  const visible = l.frame - l.seenAt < 12 && good && !l.surface.userData.off;
  camera.updateMatrixWorld();
  const at = nearest(l, camera);
  eye.setFromMatrixPosition(camera.matrixWorld);
  l.copying = visible && (warming || eye.y > at.y + 0.02);
  gl.getDrawingBufferSize(res);
  const w = Math.max(1, Math.floor(res.x)), h = Math.max(1, Math.floor(res.y));
  ownUniforms.uRes.value.set(w, h);
  waterUniforms.uWaterMark.value = ownUniforms.uBehindOn.value = l.copying ? 1 : 0;
  // (fades in over a few frames when water comes into view: the first answers are a frame or two late)
  ownUniforms.uMirrorOn.value = l.copying ? Math.min(1, ownUniforms.uMirrorOn.value + 0.2) : 0;
  if (!l.copying) return;
  if (!l.behind || l.behind.image.width !== w || l.behind.image.height !== h) {
    l.behind?.dispose();
    l.behind = new THREE.FramebufferTexture(w, h);
    l.behind.minFilter = l.behind.magFilter = THREE.LinearFilter;
    ownUniforms.uBehind.value = l.behind;
  }
  ownUniforms.uSee.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  drawMirror(gl, scene, camera, l, at.y, w >> 1, h >> 1);
}

const sight = new THREE.Frustum(), sightM = new THREE.Matrix4(), box = new THREE.Box3();
/** The body of water nearest to the camera, of those in front of it (its height is the mirror's). */
function nearest(l: Live, camera: THREE.Camera): Body {
  let best = l.bodies[0]!, d = Infinity;
  const p = camera.position;
  sight.setFromProjectionMatrix(sightM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  for (const b of l.bodies) {
    box.min.set(b.x0, b.y - 0.2, b.z0);
    box.max.set(b.x1, b.y + 0.2, b.z1);
    const k = Math.hypot(Math.max(b.x0 - p.x, 0, p.x - b.x1), Math.max(b.z0 - p.z, 0, p.z - b.z1)) + (sight.intersectsBox(box) ? 0 : 1000);
    if (k < d) { d = k; best = b; }
  }
  return best;
}

/** The scene from a camera as far under the surface as yours is over it (three's Reflector, with our own bookkeeping). */
function drawMirror(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, l: Live, y: number, w: number, h: number) {
  if (!l.mirror || l.mirror.width !== w || l.mirror.height !== h) {
    l.mirror?.dispose();
    l.mirror = new THREE.WebGLRenderTarget(w, h, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    // Drawn exactly like the screen (its colours already encoded), so every material keeps the shader it already has
    l.mirror.texture.colorSpace = THREE.SRGBColorSpace;
    (l.mirror as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    ownUniforms.uMirror.value = l.mirror.texture;
  }
  ownUniforms.uMirrorY.value = y;
  rot.extractRotation(camera.matrixWorld);
  virtual.position.set(eye.x, 2 * y - eye.y, eye.z);
  look.set(0, 0, -1).applyMatrix4(rot).add(eye);
  look.y = 2 * y - look.y;
  virtual.up.set(0, 1, 0).applyMatrix4(rot).reflect(UP);
  virtual.lookAt(look);
  virtual.near = camera.near;
  virtual.far = camera.far;
  virtual.updateMatrixWorld();
  virtual.projectionMatrix.copy(camera.projectionMatrix);
  ownUniforms.uMirrorAt.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(virtual.projectionMatrix).multiply(virtual.matrixWorldInverse);
  // Nothing under the surface (Lengyel's oblique near plane)
  plane.set(UP, -(y - 0.03)).applyMatrix4(virtual.matrixWorldInverse);
  clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  const p = virtual.projectionMatrix, e = p.elements;
  q4.set((Math.sign(clip.x) + e[8]!) / e[0]!, (Math.sign(clip.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!);
  clip.multiplyScalar(2 / clip.dot(q4));
  e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w;
  virtual.projectionMatrixInverse.copy(p).invert();

  hidden.length = 0;
  for (const name of NOT_MIRRORED) { const o = scene.getObjectByName(name); if (o?.visible) hidden.push(o); }
  for (const o of hidden) o.visible = false;
  const mark = waterUniforms.uWaterMark.value, shadows = gl.shadowMap.autoUpdate, auto = gl.autoClear;
  waterUniforms.uWaterMark.value = 0;
  gl.shadowMap.autoUpdate = false;
  gl.autoClear = false;
  gl.setRenderTarget(l.mirror);
  gl.clear();
  gl.render(scene, virtual);
  gl.setRenderTarget(null);
  gl.autoClear = auto;
  gl.shadowMap.autoUpdate = shadows;
  waterUniforms.uWaterMark.value = mark;
  for (const o of hidden) o.visible = true;
}
const NOT_MIRRORED = ['map:water', 'map:glass', 'map:club'];

// ------------------------------------------------------------------ ripples

const simScene = new THREE.Scene(), simCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
let simQuad: THREE.Mesh | null = null;

function simMaterial(mask: THREE.Texture, w: number, h: number, k: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPrev: { value: null }, uMask: { value: mask }, uLast: { value: new THREE.Vector2(w - 1, h - 1) },
      uDrop: { value: Array.from({ length: DROPS }, () => new THREE.Vector4()) }, uDrops: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    // r = height, g = how fast it's rising. A side or a post throws the waves back (it counts as level with us).
    // A drop pushes a dent with a rim round it (no water gained or lost); a wake's (negative width) only lifts or lowers.
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D uPrev, uMask;
      uniform vec2 uLast;
      uniform vec4 uDrop[${DROPS}];
      uniform int uDrops;
      void main() {
        ivec2 at = ivec2(gl_FragCoord.xy), last = ivec2(uLast);
        if (texelFetch(uMask, at, 0).r < 0.5) { gl_FragColor = vec4(0.0); return; }
        vec4 s = texelFetch(uPrev, at, 0);
        float sum = 0.0;
        for (int i = 0; i < 4; i++) {
          ivec2 n = clamp(at + ivec2(i == 0 ? 1 : i == 1 ? -1 : 0, i == 2 ? 1 : i == 3 ? -1 : 0), ivec2(0), last);
          sum += texelFetch(uMask, n, 0).r > 0.5 ? texelFetch(uPrev, n, 0).r : s.r;
        }
        float lap = sum - 4.0 * s.r;
        float speed = (s.g + ${k.toFixed(5)} * lap) * ${KEEP.toFixed(4)};
        float h = (s.r + speed + 0.025 * lap) * 0.9965;
        for (int i = 0; i < ${DROPS}; i++) {
          if (i >= uDrops) break;
          vec2 d = (gl_FragCoord.xy - uDrop[i].xy) / uDrop[i].z;
          float r2 = dot(d, d);
          if (r2 > 6.0) continue;
          float g = exp(-r2 * 1.6);
          h += uDrop[i].w * g * (uDrop[i].z > 0.0 ? 1.0 - 1.6 * r2 : 1.0);
        }
        gl_FragColor = vec4(clamp(h, -0.25, 0.25), clamp(speed, -0.1, 0.1), 0.0, 1.0);
      }`,
  });
}

/** One thing touching the water: where, how wide (m), how high (m). `plain`: only lifts or lowers it, no rim round it. */
function drop(l: Live, b: Body, x: number, z: number, r: number, height: number, plain = false) {
  if (l.drops >= DROPS) return;
  const u = l.sim.uniforms, i = l.drops++;
  (u.uDrop!.value as THREE.Vector4[])[i]!.set((x - b.x0) / l.dx, (z - b.z0) / l.dx + b.row, Math.max(1.2, r / l.dx) * (plain ? -1 : 1), height);
  l.busy = 7;
}

function stepRipples(gl: THREE.WebGLRenderer, l: Live) {
  if (l.busy <= 0) { l.acc = 0; waterUniforms.uWaterRippleOn.value = 0; l.cleared = false; return; }
  const u = l.sim.uniforms;
  if (l.acc < STEP) return;
  if (!simQuad) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    simQuad = new THREE.Mesh(g);
    simQuad.frustumCulled = false;
    simScene.add(simQuad);
  }
  simQuad.material = l.sim;
  const auto = gl.autoClear;
  gl.autoClear = false;
  if (!l.cleared) {
    // Still water to begin with
    for (const t of l.ripple) { gl.setRenderTarget(t); gl.clearColor(); }
    l.cleared = true;
  }
  for (let n = 0; n < 4 && l.acc >= STEP; n++) {
    l.acc -= STEP;
    u.uPrev!.value = l.ripple[l.now]!.texture;
    u.uDrops!.value = l.drops;
    l.now ^= 1;
    gl.setRenderTarget(l.ripple[l.now]!);
    gl.render(simScene, simCam);
    l.drops = 0;
  }
  if (l.acc > STEP) l.acc = 0; // (a long hitch: skip it)
  gl.setRenderTarget(null);
  gl.autoClear = auto;
  waterUniforms.uWaterRipple.value = l.ripple[l.now]!.texture;
  waterUniforms.uWaterRippleOn.value = Math.min(1, l.busy);
}

// ------------------------------------------------------------------ what happens in it

const cubeList: Cube[] = [];
const m4 = new THREE.Matrix4(), one = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3(), ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

function bodyAt(l: Live, x: number, z: number, pad = 0): Body | null {
  for (const b of l.bodies) if (x > b.x0 - pad && x < b.x1 + pad && z > b.z0 - pad && z < b.z1 + pad) return b;
  return null;
}

/** Drops of water thrown up: `n` cubes, `up` m/s, over `wide` m. */
function throwUp(x: number, y: number, z: number, n: number, up: number, wide: number, size: number) {
  for (let i = 0; i < n && cubeList.length < CUBES; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()), out = 0.25 + 0.5 * Math.random();
    cubeList.push({
      x: x + Math.cos(a) * r * wide, y: y + 0.02, z: z + Math.sin(a) * r * wide,
      vx: Math.cos(a) * up * out * 0.45, vy: up * (0.45 + 0.65 * Math.random()), vz: Math.sin(a) * up * out * 0.45,
      size: size * (0.55 + 0.8 * Math.random()), life: 1.6, top: y,
    });
  }
}

/** Every frame, with the time that passed. */
export function updateWater(dt: number) {
  const l = live;
  if (!l) return;
  waterUniforms.uWaterTime.value = (performance.now() / 1000) % 3600;
  l.busy = Math.max(0, l.busy - dt);
  l.acc += Math.min(dt, 0.1);
  for (const [id, w] of l.waders) if (l.frame - w.seen > 30) l.waders.delete(id); // gone (died, left)
  const n = cubeList.length;
  l.cubes.visible = n > 0;
  if (!n) return;
  for (let i = cubeList.length - 1; i >= 0; i--) {
    const c = cubeList[i]!;
    c.life -= dt;
    c.vy -= 9.8 * dt;
    c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
    if (c.y > c.top || c.vy > 0) { if (c.life > 0) continue; }
    else {
      const b = bodyAt(l, c.x, c.z);
      if (b && Math.random() < 0.35 && l.drops < DROPS - 6) drop(l, b, c.x, c.z, 0.05, -0.006);
    }
    cubeList[i] = cubeList[cubeList.length - 1]!;
    cubeList.pop();
  }
  for (let i = 0; i < Math.max(n, cubeList.length); i++) {
    const c = cubeList[i];
    if (!c) { l.cubes.setMatrixAt(i, ZERO); continue; }
    const s = c.size * Math.min(1, c.life * 3);
    l.cubes.setMatrixAt(i, m4.compose(v3.set(c.x, c.y, c.z), one, s3.set(s, s, s)));
  }
  l.cubes.count = Math.max(n, 1);
  l.cubes.instanceMatrix.needsUpdate = true;
}

/** Is this point under water? */
export function underWater(x: number, y: number, z: number): boolean {
  const b = live && bodyAt(live, x, z);
  return !!b && y < b.y && y > b.floor - 0.5;
}

/** Something flying from a to b (a bullet, a grenade between two frames): where it goes through a surface it splashes. */
export function waterCross(ax: number, ay: number, az: number, bx: number, by: number, bz: number, size = 1) {
  const l = live;
  if (!l || ay === by) return;
  for (const b of l.bodies) {
    const k = (b.y - ay) / (by - ay);
    if (k <= 0 || k > 1) continue;
    const x = ax + (bx - ax) * k, z = az + (bz - az) * k;
    if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue;
    drop(l, b, x, z, 0.085 * Math.sqrt(size), -0.09 * Math.min(2, size));
    throwUp(x, b.y, z, Math.round(5 * size), 2.6 + 0.5 * Math.min(3, size), 0.05 * size, 0.04);
    l.onSplash?.(x, b.y, z, 'bullet', size, -1);
    return;
  }
}

/** Falling this long (s) into the water is a jump; shorter is a step of the stairs. */
const FELL = 0.08;
/** Going in and out within this time (s) is heard once. */
const AGAIN = 0.2;

/** Going in or out is heard: `speed` is how fast they walk. */
function crossed(l: Live, id: number, w: Wader, y: number, kind: SplashKind, size: number) {
  if (w.quiet < AGAIN) return;
  w.quiet = 0;
  l.onSplash?.(w.x, y, w.z, kind, size, id);
}

/** Someone's feet, every frame: wading leaves a wake (its sound: Sfx.wading), dropping in a splash. */
export function wade(id: number, x: number, y: number, z: number, dt: number) {
  const l = live;
  if (!l || dt <= 0) return;
  const b = bodyAt(l, x, z);
  let w = l.waders.get(id);
  if (!b) {
    if (!w) return;
    // Off the edge of the pool while still in the water: up a step taller than the water is deep
    const last = w.in && Math.hypot(x - w.x, z - w.z) < 1.5 ? bodyAt(l, w.x, w.z) : null;
    if (last) crossed(l, id, w, last.y, 'out', Math.min(1, Math.hypot(x - w.x, z - w.z) / dt / 6));
    l.waders.delete(id);
    return;
  }
  const inside = y < b.y - 0.02 && y > b.floor - 0.5;
  if (!w) { l.waders.set(id, { x, y, z, in: inside, walked: 0, seen: l.frame, air: 0, quiet: AGAIN }); return; }
  w.seen = l.frame;
  const dx = x - w.x, dz = z - w.z, moved = Math.hypot(dx, dz), fall = (w.y - y) / dt;
  if (moved > 1.5) { w.x = x; w.y = y; w.z = z; w.in = inside; return; } // (a respawn)
  w.quiet += dt;
  w.air = fall > 0.5 && fall < 15 ? w.air + dt : 0; // (faster: a step down, there at once)
  if (inside !== w.in) {
    const hard = Math.min(1.6, Math.abs(fall) / 4.5);
    if (hard > 0.35) {
      drop(l, b, x, z, 0.24 + 0.14 * hard, -0.15 * hard);
      throwUp(x, b.y, z, Math.round(26 * hard), 2.4 + 1.5 * hard, 0.3, 0.05);
    }
    if (!inside) crossed(l, id, w, b.y, 'out', Math.min(1, moved / dt / 6));
    else if (w.air > FELL) crossed(l, id, w, b.y, 'drop', Math.max(0.5, hard));
    else crossed(l, id, w, b.y, 'step', Math.min(1, moved / dt / 6));
    w.in = inside;
  }
  if (inside && moved > 0.002) {
    // Pushing the water aside: it rises where you go and fills in where you were
    const speed = moved / dt, legs = Math.min(1, (b.y - y) / 0.5);
    const push = Math.min(1, moved / 0.1) * 0.03 * legs, ux = dx / moved, uz = dz / moved;
    if (l.drops < DROPS - 2 && l.acc >= 0) {
      drop(l, b, x + ux * 0.22, z + uz * 0.22, BODY_R * 0.8, push, true);
      drop(l, b, x - ux * 0.2, z - uz * 0.2, BODY_R * 0.8, -push, true);
    }
    w.walked += moved;
    if (w.walked > (speed > 5.5 ? 1.5 : 1.15)) {
      w.walked = 0;
      if (speed > 3) throwUp(x + ux * 0.35, b.y, z + uz * 0.35, Math.round(speed), 1.1 + speed * 0.16, 0.2, 0.035);
    }
  }
  w.x = x; w.y = y; w.z = z;
}

/** At load: draws the mirror once and runs the ripples one step, so the first splash or first look at it doesn't stutter. */
export function warmWater(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const l = live;
  if (!l) return;
  l.busy = 0.05;
  l.acc = STEP;
  l.seenAt = l.drawnAt = l.frame + 1;
  prepareWater(gl, scene, camera, true);
  l.busy = 0;
  l.seenAt = -99;
}

/** Tests and pictures: is water being drawn with its mirror right now. */
export const waterState = () => live && { visible: live.copying, busy: live.busy, drops: live.drops, cubes: cubeList.length };
