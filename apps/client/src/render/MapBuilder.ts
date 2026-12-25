import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { drawnBlocks, lightmapLayout, snap, type Block, type LightmapMeta, type LmRect, type MapDef, type PropDef, type Surface } from '@blockops/shared';
import { buildCity } from './City.ts';
import { clubUniforms, patchBeatGlow, patchBeatLightmap, type NightLight } from './ClubShader.ts';
import { buildClub } from './ClubShow.ts';
import { buildWater, waterOff } from './Water.ts';
import { loadCaustics } from './WaterShader.ts';
import { MINIMAL_SCALE, SURFACE_SCALE, minimalTexture, surfaceTexture } from './textures.ts';
import { fetchJson } from '../assets/Cache.ts';

/**
 * Turns a MapDef's block list into ONE mesh per surface type (≈5 draw calls for the
 * whole map, no matter how many blocks). Each block gets:
 *  - world-space tiling UVs (textures line up across neighbouring blocks)
 *  - vertex colours = block tint × cheap fake ambient occlusion (darker at the bottom of side faces)
 */

// Face definitions: normal axis, sign, and the two in-plane axes used for UVs.
const FACES: { n: [number, number, number]; u: 0 | 1 | 2; v: 0 | 1 | 2 }[] = [
  { n: [1, 0, 0], u: 2, v: 1 },
  { n: [-1, 0, 0], u: 2, v: 1 },
  { n: [0, 1, 0], u: 0, v: 2 },
  { n: [0, -1, 0], u: 0, v: 2 },
  { n: [0, 0, 1], u: 0, v: 1 },
  { n: [0, 0, -1], u: 0, v: 1 },
];

interface Buffers {
  pos: number[];
  nrm: number[];
  uv: number[];
  /** Lightmap UVs (baked maps only). */
  uv1: number[];
  col: number[];
  /** Light panels of a club: the BeatGroup they follow. */
  beat: number[];
  idx: number[];
}

const tmpV = new THREE.Vector3();
const tmpN = new THREE.Vector3();
const tmpColor = new THREE.Color();

export function blockMatrix(b: Block, out = new THREE.Matrix4()): THREE.Matrix4 {
  const q = new THREE.Quaternion();
  if (b.r) q.setFromEuler(new THREE.Euler(...b.r.map(THREE.MathUtils.degToRad) as [number, number, number]));
  return out.compose(new THREE.Vector3(...b.p), q, new THREE.Vector3(1, 1, 1));
}

/**
 * Every face corner of a seamless map, listed by the straight line it lies on. Where a long edge runs past a neighbour's
 * corner, the GPU rounds the two sides differently and pixels of whatever is behind show through the joint. `addBlock`
 * puts a vertex on the long edge at every such corner, so both sides are the same line.
 */
type EdgeLines = Map<string, number[]>;
const lineKey = (a: number, p: readonly number[]) => (a === 0 ? `x${p[1]}|${p[2]}` : a === 1 ? `y${p[0]}|${p[2]}` : `z${p[0]}|${p[1]}`);
function edgeLines(blocks: readonly Block[]): EdgeLines {
  const sets = new Map<string, Set<number>>();
  for (const b of blocks) {
    if (b.r) continue;
    for (let fi = 0; fi < 6; fi++) {
      if (((b.buried ?? 0) >> fi) & 1) continue;
      const f = FACES[fi]!, na = fi >> 1;
      for (const cu of [-1, 1]) for (const cv of [-1, 1]) {
        const p = [0, 0, 0];
        p[na] = snap(b.p[na]! + (f.n[na]! * b.s[na]!) / 2);
        p[f.u] = snap(b.p[f.u] + (cu * b.s[f.u]) / 2);
        p[f.v] = snap(b.p[f.v] + (cv * b.s[f.v]) / 2);
        for (let a = 0; a < 3; a++) {
          const k = lineKey(a, p);
          let s = sets.get(k);
          if (!s) sets.set(k, (s = new Set()));
          s.add(p[a]!);
        }
      }
    }
  }
  return new Map([...sets].map(([k, s]) => [k, [...s].sort((p, q) => p - q)]));
}

/** `lm` = this block's six lightmap rects + atlas size: UVs then address the lightmap and the fake AO is left out. */
function addBlock(buf: Buffers, b: Block, toon: boolean, lm?: { rects: LmRect[]; at: number; w: number; h: number }, lines?: EdgeLines) {
  const half = [b.s[0] / 2, b.s[1] / 2, b.s[2] / 2];
  const m = blockMatrix(b);
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  const scale = toon ? MINIMAL_SCALE[b.surface] : SURFACE_SCALE[b.surface];
  tmpColor.setHex(b.color, THREE.SRGBColorSpace);

  for (let fi = 0; fi < FACES.length; fi++) {
    if (((b.buried ?? 0) >> fi) & 1) continue; // never seen
    const f = FACES[fi]!;
    const rect = lm?.rects[lm.at + fi];
    const na = f.n.findIndex((x) => x !== 0);
    const sgn = f.n[na]!;
    const base = buf.pos.length / 3;
    // 4 corners in (u, v) ∈ {-1, 1}²
    let corners: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    let fan = false;
    if (lines && !b.r) {
      // Walk round the face, adding the neighbours' corners that lie on its edges
      const at = (cu: number, cv: number) => {
        const p = [0, 0, 0];
        p[na] = snap(b.p[na]! + sgn * half[na]!); p[f.u] = snap(b.p[f.u] + cu * half[f.u]!); p[f.v] = snap(b.p[f.v] + cv * half[f.v]!);
        return p;
      };
      const ring: [number, number][] = [];
      for (let e = 0; e < 4; e++) {
        const [au, av] = corners[e]!, [bu, bv] = corners[(e + 1) % 4]!;
        ring.push([au, av]);
        const axis = au !== bu ? f.u : f.v;
        const p = at(au, av), q = at(bu, bv), lo = Math.min(p[axis]!, q[axis]!), hi = Math.max(p[axis]!, q[axis]!);
        const on = lines.get(lineKey(axis, p))!.filter((x) => x > lo && x < hi);
        if (p[axis]! > q[axis]!) on.reverse();
        for (const x of on) {
          const c = (x - b.p[axis]) / half[axis]!;
          ring.push(axis === f.u ? [c, av] : [au, c]);
        }
      }
      // Extra corners: draw it as a fan round its middle
      if (ring.length > 4) { corners = [...ring, [0, 0]]; fan = true; }
    }
    for (const [cu, cv] of corners) {
      const local = [0, 0, 0];
      local[na] = sgn * half[na]!;
      local[f.u] = cu * half[f.u]!;
      local[f.v] = cv * half[f.v]!;
      tmpV.set(local[0]!, local[1]!, local[2]!).applyMatrix4(m);
      if (lines && !b.r) buf.pos.push(snap(tmpV.x), snap(tmpV.y), snap(tmpV.z));
      else buf.pos.push(tmpV.x, tmpV.y, tmpV.z);
      tmpN.set(...f.n).applyMatrix3(nm).normalize();
      buf.nrm.push(tmpN.x, tmpN.y, tmpN.z);

      if (rect) buf.uv1.push((rect.x + ((cu + 1) / 2) * rect.w) / lm!.w, 1 - (rect.y + ((cv + 1) / 2) * rect.h) / lm!.h);
      if (scale === 'face') {
        buf.uv.push((cu + 1) / 2, (cv + 1) / 2);
      } else {
        // World-aligned tiling for unrotated blocks; local tiling for rotated ones.
        const wu = (b.r ? 0 : b.p[f.u]) + local[f.u]!;
        const wv = (b.r ? 0 : b.p[f.v]) + local[f.v]!;
        buf.uv.push(wu / scale, wv / scale);
      }

      // Fake AO: side faces darken toward their bottom edge; bottom faces dark.
      let ao = 1;
      if (rect || b.surface === 'glow') ao = 1;
      else if (f.n[1] === 0) ao = cv < 0 ? 0.74 : 1.0;
      else if (f.n[1] < 0) ao = 0.6;
      buf.col.push(tmpColor.r * ao, tmpColor.g * ao, tmpColor.b * ao);
      if (b.surface === 'glow') buf.beat.push(b.beat ?? 0);
    }
    // Winding: ensure CCW when viewed from outside.
    const flip = (sgn > 0) !== (((f.u + 1) % 3) === f.v);
    if (fan) {
      const n = corners.length - 1;
      for (let k = 0; k < n; k++) {
        const p = base + k, q = base + ((k + 1) % n);
        if (flip) buf.idx.push(base + n, q, p); else buf.idx.push(base + n, p, q);
      }
    } else if (flip) buf.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    else buf.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

let toonRamp: THREE.DataTexture | null = null;
/** Soft light ramp shared by every toon material: shadow sides stay bright, and it blends smoothly (no hard bands). */
function toonGradient(): THREE.DataTexture {
  if (toonRamp) return toonRamp;
  toonRamp = new THREE.DataTexture(new Uint8Array([150, 200, 235, 255]), 4, 1, THREE.RedFormat);
  toonRamp.minFilter = toonRamp.magFilter = THREE.LinearFilter;
  toonRamp.needsUpdate = true;
  return toonRamp;
}

const propLoader = new GLTFLoader();
const propCache = new Map<string, Promise<{ geometry: THREE.BufferGeometry; map: THREE.Texture | null }>>();

/** One model flattened to a single non-indexed geometry in its own space (cached per file). */
function loadProp(model: string) {
  const hit = loadPropOnce(model);
  hit.catch(() => propCache.delete(model)); // a failed download can be retried next time
  return hit;
}
/** A model's triangles, in its own space (game/Seen.ts). */
export const propGeometry = (model: string): Promise<THREE.BufferGeometry> => loadProp(model).then((p) => p.geometry);
function loadPropOnce(model: string) {
  let hit = propCache.get(model);
  if (!hit) {
    hit = propLoader.loadAsync(`/models/props/${model}.glb`).then((gltf) => {
      const parts: THREE.BufferGeometry[] = [];
      let map: THREE.Texture | null = null;
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const src = o.geometry as THREE.BufferGeometry;
        const g = new THREE.BufferGeometry();
        for (const name of ['position', 'normal', 'uv']) g.setAttribute(name, src.getAttribute(name).clone());
        if (src.index) g.setIndex(src.index.clone());
        parts.push((g.index ? g.toNonIndexed() : g).applyMatrix4(o.matrixWorld));
        map ??= (o.material as THREE.MeshStandardMaterial).map;
      });
      return { geometry: mergeGeometries(parts)!, map };
    });
    propCache.set(model, hit);
  }
  return hit;
}

/**
 * Unlit material for baked props: model colour × the per-vertex baked light (`aLight`).
 * The light is applied at the very end rather than folded into the colour, so anything added before it in the
 * shader (the light of shots) still sees the model's true colour and can light a prop that sits in the dark.
 */
function bakedPropMaterial(map: THREE.Texture | null): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({ map });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute vec3 aLight;\nvarying vec3 vBakedLight;\n' + shader.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>\n  vBakedLight = aLight;');
    shader.fragmentShader = 'varying vec3 vBakedLight;\n' + shader.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight *= vBakedLight;\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => 'baked-prop';
  return mat;
}

/** All of a map's props as one mesh per kit (kit = the folder, which shares one colour texture). */
async function addProps(group: THREE.Group, props: PropDef[], bakedMeta?: Promise<LightmapMeta | null>) {
  const loaded = await Promise.all(props.map((p) => loadProp(p.model)));
  const baked = (await bakedMeta) ?? null;
  const byKit = new Map<string, { parts: THREE.BufferGeometry[]; map: THREE.Texture | null }>();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  props.forEach((p, i) => {
    const kit = p.model.split('/')[0]!;
    let k = byKit.get(kit);
    if (!k) byKit.set(kit, (k = { parts: [], map: loaded[i]!.map }));
    const s = p.scale ?? 1;
    m.compose(new THREE.Vector3(...p.p), q.setFromAxisAngle(up, THREE.MathUtils.degToRad(p.yaw ?? 0)), new THREE.Vector3(s, s, s));
    const g = loaded[i]!.geometry.clone().applyMatrix4(m);
    if (baked) {
      // Baked maps: light the prop per vertex from the same sun + sky the lightmap used. No shadow map, so no acne.
      const [vis = 1, open = 1, lr = 0, lg = 0, lb = 0] = baked.props[i] ?? [];
      const lamp = [lr, lg, lb];
      const amb = baked.aoFloor + (1 - baked.aoFloor) * open;
      const nrm = g.getAttribute('normal');
      const col = new Float32Array(nrm.count * 3);
      for (let v = 0; v < nrm.count; v++) {
        const nl = Math.hypot(nrm.getX(v), nrm.getY(v), nrm.getZ(v)) || 1;
        const nx = nrm.getX(v) / nl, ny = nrm.getY(v) / nl, nz = nrm.getZ(v) / nl;
        // Wrapped a little, so faces turned away from the sun still show some shape.
        const s = Math.max(0, (nx * baked.sunDir[0] + ny * baked.sunDir[1] + nz * baked.sunDir[2]) * 0.85 + 0.15) * vis;
        const h = 0.5 + 0.5 * ny;
        for (let c = 0; c < 3; c++) col[v * 3 + c] = baked.sun[c]! * s + (baked.ground[c]! + (baked.sky[c]! - baked.ground[c]!) * h) * amb + lamp[c]!;
      }
      g.setAttribute('aLight', new THREE.BufferAttribute(col, 3));
    }
    k.parts.push(g);
  });
  for (const [kit, k] of byKit) {
    const mat = baked ? bakedPropMaterial(k.map) : new THREE.MeshToonMaterial({ map: k.map, gradientMap: toonGradient() });
    const mesh = new THREE.Mesh(mergeGeometries(k.parts)!, mat);
    for (const g of k.parts) g.dispose();
    mesh.name = `map:props:${kit}`;
    mesh.castShadow = !baked;
    mesh.receiveShadow = !baked;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
}

let glowTex: THREE.Texture | null = null;
/** A soft additive halo at every lit lamp: one draw call for all of them. */
function lampGlows(map: MapDef): THREE.Points {
  if (!glowTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.75)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.18)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    glowTex = new THREE.CanvasTexture(c);
  }
  const lights = map.lights!.filter((l) => !l.bakedOnly);
  const pos = new Float32Array(lights.length * 3);
  const col = new Float32Array(lights.length * 3);
  const tmp = new THREE.Color();
  lights.forEach((l, i) => {
    pos.set(l.p, i * 3);
    tmp.setHex(l.color, THREE.SRGBColorSpace);
    col.set([tmp.r, tmp.g, tmp.b], i * 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const pts = new THREE.Points(g, new THREE.PointsMaterial({ map: glowTex, size: 1.5, sizeAttenuation: true, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  pts.name = 'map:lamp-glows';
  pts.frustumCulled = false;
  return pts;
}

/**
 * Anti-aliased pixels on a face's edge are shaded at the pixel's centre, which can lie just outside the face: the lightmap
 * was then read outside the face's rectangle in the atlas, in some other face's light, and edges far away or seen at a
 * low angle showed a row of dots. `centroid` keeps the reading inside the face.
 */
function centroidLightmap(mat: THREE.MeshBasicMaterial) {
  const fix = (src: string, chunk: 'uv_pars_vertex' | 'uv_pars_fragment') =>
    src.replace(`#include <${chunk}>`, THREE.ShaderChunk[chunk].replace('varying vec2 vLightMapUv', 'centroid varying vec2 vLightMapUv'));
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = fix(shader.vertexShader, 'uv_pars_vertex');
    shader.fragmentShader = fix(shader.fragmentShader, 'uv_pars_fragment');
  };
  mat.customProgramCacheKey = () => 'baked-map';
}

/** Window panes: you see through them, and see that they are there (a faint sheen, stronger at a low angle). */
function glassPanes(map: MapDef): THREE.Mesh {
  const parts = map.blocks.filter((b) => b.glass).map((b) => new THREE.BoxGeometry(...b.s).applyMatrix4(blockMatrix(b)));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uClubDark: clubUniforms.uClubDark },
    transparent: true,
    depthWrite: false,
    vertexShader: 'varying vec3 vP, vN; void main() { vP = position; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec3 vP, vN;
      uniform float uClubDark;
      void main() {
        vec3 v = normalize(cameraPosition - vP);
        float low = pow(1.0 - abs(dot(normalize(vN), v)), 3.0);
        // Two soft streaks of the room's light across each few metres of glass
        float s = fract((vP.x + vP.z + vP.y * 0.7) / 4.5);
        float streak = smoothstep(0.1, 0.16, s) * smoothstep(0.42, 0.34, s) + 0.6 * smoothstep(0.5, 0.53, s) * smoothstep(0.62, 0.58, s);
        gl_FragColor = vec4(vec3(0.42, 0.47, 0.55) * (1.0 - 0.8 * uClubDark), 0.035 + 0.035 * streak + 0.3 * low);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(mergeGeometries(parts)!, mat);
  for (const g of parts) g.dispose();
  mesh.name = 'map:glass';
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 2; // after the city behind it
  return mesh;
}

/** `only` draws a subset of the blocks (the map viewer splits roofs off); `props: false` leaves the models out. */
export function buildMapMeshes(
  map: MapDef,
  anisotropy: number,
  opts: { only?: (b: Block) => boolean; props?: boolean } = {},
): MapGroup {
  const group = new THREE.Group() as MapGroup;
  group.name = 'map';
  const toon = map.look === 'toon';
  // Baked lighting: one unlit mesh × lightmap. If the baked files are missing or older than the map, fall back to live lighting.
  const layout = map.lightmap ? lightmapLayout(map, map.lightmap.density) : null;
  const baked = layout ? bakedFiles(map, layout.signature) : null;
  const meta = baked?.meta;
  const waits: Promise<unknown>[] = [];
  if (map.props?.length && opts.props !== false)
    waits.push(addProps(group, map.props, meta).catch((e) => console.error('map props failed to load', e)));
  const lightTex = baked?.light;
  if (map.lampsOn && map.lights?.length && opts.props !== false) group.add(lampGlows(map));
  if (map.city && opts.props !== false) group.add(buildCity(map.city));
  if (map.club && opts.props !== false) group.add(buildClub(map, meta ?? Promise.resolve(null), baked?.fog ?? Promise.resolve(null)));
  if (opts.props !== false && map.blocks.some((b) => b.glass)) group.add(glassPanes(map));
  if (opts.props !== false) { if (map.water) group.add(buildWater(map)); else waterOff(); }
  let drawnIndex = 0;
  const bySurface = new Map<Surface, Buffers>();
  const drawn = drawnBlocks(map);
  const lines = map.seamless ? edgeLines(drawn) : undefined;
  for (const b of drawn) {
    if (opts.only && !opts.only(b)) {
      drawnIndex++;
      continue;
    }
    let buf = bySurface.get(b.surface);
    if (!buf) bySurface.set(b.surface, (buf = { pos: [], nrm: [], uv: [], uv1: [], col: [], beat: [], idx: [] }));
    addBlock(buf, b, toon, layout ? { rects: layout.rects, at: drawnIndex * 6, w: layout.width, h: layout.height } : undefined, lines);
    drawnIndex++;
  }
  for (const [surface, buf] of bySurface) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(buf.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
    if (buf.uv1.length) g.setAttribute('uv1', new THREE.Float32BufferAttribute(buf.uv1, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(buf.col, 3));
    g.setIndex(buf.idx);
    g.computeBoundingSphere();
    // Light panels ignore the light: full colour, no lightmap, no shadows.
    if (surface === 'glow') {
      const glow = new THREE.MeshBasicMaterial({ vertexColors: true });
      if (map.club) {
        g.setAttribute('aBeat', new THREE.Float32BufferAttribute(buf.beat, 1));
        const col = map.blocks.filter((b) => b.beat === 3).map((b) => b.p[1]);
        patchBeatGlow(glow, Math.min(...col), Math.max(...col));
      }
      const panel = new THREE.Mesh(g, glow);
      panel.name = 'map:glow';
      panel.matrixAutoUpdate = false;
      group.add(panel);
      continue;
    }
    const mat = toon
      ? new THREE.MeshToonMaterial({ map: minimalTexture(surface, anisotropy), vertexColors: true, gradientMap: toonGradient() })
      : new THREE.MeshLambertMaterial({ map: surfaceTexture(surface, anisotropy), vertexColors: true });
    const mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material> = new THREE.Mesh(g, mat);
    mesh.name = `map:${surface}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    if (lightTex) {
      waits.push(lightTex.then(async (l) => {
        if (!l) return;
        // Unlit: block colour × minimal texture × baked light. (three scales a basic material's lightmap by 1/π.)
        const lit = new THREE.MeshBasicMaterial({ map: minimalTexture(surface, anisotropy), lightMap: l.tex, lightMapIntensity: l.range * Math.PI, vertexColors: true });
        centroidLightmap(lit);
        const share = await baked!.beat;
        if (share) patchBeatLightmap(lit, share, await baked!.night);
        mesh.material.dispose();
        mesh.material = lit;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      }));
    }
  }
  group.ready = Promise.all(waits).then(() => {});
  return group;
}

/** A built map: `ready` resolves once its baked light and props are in (never rejects). */
export type MapGroup = THREE.Group & { ready: Promise<void> };

interface BakedFiles {
  meta: Promise<LightmapMeta | null>;
  light: Promise<{ tex: THREE.Texture; range: number } | null>;
  /** Clubs: the share of the light that moves with the music, and the fog (ClubShader). */
  beat: Promise<THREE.Texture | null> | null;
  fog: Promise<THREE.Texture | null> | null;
  /** Clubs: the light left in a blackout. */
  night: Promise<NightLight | null> | null;
}
const bakedCache = new Map<string, BakedFiles>();
const texLoader = new THREE.TextureLoader();

/**
 * A map's baked files (`<file>.light.json` / `.light.webp`), loaded once per page and
 * shared by every build of that map. Missing or stale bakes resolve null (live lighting).
 */
function bakedFiles(map: MapDef, signature: string): BakedFiles {
  const file = map.lightmap!.file;
  const key = `${file}|${signature}`;
  let hit = bakedCache.get(key);
  if (hit) return hit;
  const meta = fetchJson<LightmapMeta>(`/maps/${file}.light.json`).then((m) => {
    if (m && m.signature === signature) return m;
    console.warn(`${map.name}: baked lighting is missing or stale; run "npm run bake:maps". Using live lighting.`);
    return null;
  });
  // One lightmap texture shared by every surface mesh (uses the second UV set).
  const light = meta.then((m) =>
    m
      ? texLoader.loadAsync(`/maps/${file}.light.webp`).then((tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.generateMipmaps = false;
          tex.minFilter = tex.magFilter = THREE.LinearFilter;
          tex.channel = 1;
          tex.needsUpdate = true;
          return { tex, range: m.range };
        })
      : null,
  ).catch(() => null);
  const extra = (name: string, topFirst = false) =>
    light.then((l) =>
      l
        ? texLoader.loadAsync(`/maps/${file}.${name}.webp`).then((t) => {
            t.colorSpace = THREE.NoColorSpace;
            t.generateMipmaps = false;
            t.minFilter = t.magFilter = THREE.LinearFilter;
            if (topFirst) t.flipY = false; // read by place, not by lightmap UV
            return t;
          })
        : null,
    ).catch(() => null);
  hit = { meta, light, beat: map.club ? extra('beat') : null, fog: map.club ? extra('fog', true) : null, night: null };
  if (map.club) hit.night = Promise.all([meta, extra('night')]).then(([m, tex]) => (m?.night && tex ? { tex, color: new THREE.Vector3(...m.night) } : null));
  // A failed download shouldn't stick for the rest of the page: forget it so the next build tries again.
  void light.then((l) => l || bakedCache.get(key) !== hit || bakedCache.delete(key));
  bakedCache.set(key, hit);
  return hit;
}

/**
 * Downloads and decodes everything a map needs (baked light, props) without building it, so the build
 * later is instant (the loading tablet / idle warm-up, docs/design/LOADING.md). Never rejects.
 */
export function preloadMapAssets(map: MapDef): Promise<void> {
  const jobs: Promise<unknown>[] = (map.props ?? []).map((p) => loadProp(p.model).catch(() => null));
  if (map.water) jobs.push(loadCaustics());
  if (map.lightmap) {
    const b = bakedFiles(map, lightmapLayout(map, map.lightmap.density).signature);
    jobs.push(b.light);
    for (const t of [b.beat, b.fog, b.night]) if (t) jobs.push(t);
  }
  return Promise.all(jobs).then(() => {});
}
