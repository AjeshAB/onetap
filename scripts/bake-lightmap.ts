/**
 * Bakes a map's static lighting into a lightmap image: `npm run bake:maps`.
 *
 * For every texel of every drawn block face it traces rays against ALL the map's
 * blocks (including visual-only and collider-only ones):
 *   - sun: a small cone of rays toward the sun  → soft-edged shadows that widen with distance
 *   - sky: a hemisphere of short rays           → ambient occlusion in corners, doorways and alleys
 *   - bounce: a second pass gathers the light that lit surfaces throw back (tinted by their colour), so shade next
 *     to a sunlit wall or a lamp is filled in instead of dropping straight to black
 * Output: apps/client/public/maps/<file>.light.webp + <file>.light.json (see LightmapMeta)
 * Images are lossless WebP (docs/design/LOADING.md: half the size of PNG, same pixels). To try lossy,
 * set LIGHTMAP_QUALITY=1..100 (lossy WebP blurs colour across the atlas, which can show as seams at face edges).
 * The client then draws the map unlit × lightmap, with no realtime shadow pass.
 *
 * Each time of day a map has (see `mapAt`) gets its own bake. At night the map's lamps (`lights`) are lit:
 * every texel also gets each lamp it can see, with distance falloff.
 *
 * Re-run after ANY change to a baked map's blocks, props or lights.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import RAPIER from '@dimforge/rapier3d-compat';
import type { BeatGroup, Block, MapDef } from '../packages/shared/src/map.ts';
import { LM_FACES, lightmapLayout, type LightmapMeta } from '../packages/shared/src/lightmap.ts';
import { MAPS, mapAt, timesOf } from '../packages/shared/src/maps/index.ts';
import { blockQuat } from '../packages/shared/src/physics/world.ts';

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/client/public/maps');

const SUN_SCALE = 0.4; // sun.intensity × this = light on a face that looks straight at the sun
const AMBIENT_SCALE = 0.43; // ambient.intensity × this = ambient light with an open sky
const AO_FLOOR = 0.35; // share of ambient that survives full occlusion
const SUN_SAMPLES = 24;
const SUN_CONE = (2.2 * Math.PI) / 180; // half-angle: bigger = softer shadow edges
const SKY_SAMPLES = 32;
const SKY_REACH = 7; // metres an occluder can be away and still darken a texel
const EPS = 0.02;
const PROP_LAMP_MAX = 0.22; // most lamp light a model prop can pick up
const LAMP_FIXTURE_MAX = 0.8; // ...except the lamp posts and lanterns themselves
const LAMP_RADIUS = 0.3; // lamps are small glowing balls, not points: gives their shadows soft edges
const LAMP_SAMPLES = 8;
const BOUNCE_SAMPLES = 128; // rays per bounce sample
const BOUNCE_STEP = 3; // one bounce sample per 3×3 lightmap texels (0.5 m at density 6)
const BOUNCE_CLAMP = 0.9; // brightest a single bounce ray may report
const GLOW_EMIT = 1; // light a `glow` block gives off, × its colour
const BOUNCE_REACH = 40;
const BOUNCE_GAIN = 1.5; // one gathered bounce, scaled up a little to stand in for the later ones
// A club's blackout (`<map>.night.webp`): only what really gets in from outside (owner: lighter outside, much darker inside)
const NIGHT_CITY = 0.26; // the city's light from the side: all that windows and doors let in
const NIGHT_CLOUDS = 0.5; // the clouds overhead, lit up by the city: only the open air gets those
const NIGHT_INSIDE = 0.042; // light that is everywhere, less in corners: a room without windows is near dark, not black
const NIGHT_HUE: [number, number, number] = [0.72, 1, 1.6]; // cool, a neutral blue (owner)

type V3 = [number, number, number];
const srgbToLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linToSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const hexLin = (hex: number, k = 1): V3 => [srgbToLin(((hex >> 16) & 255) / 255) * k, srgbToLin(((hex >> 8) & 255) / 255) * k, srgbToLin((hex & 255) / 255) * k];
const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Two unit vectors perpendicular to n. */
function basis(n: V3): [V3, V3] {
  const a: V3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const t = norm(cross(a, n));
  return [t, cross(n, t)];
}
function rotate(q: { x: number; y: number; z: number; w: number }, v: V3): V3 {
  const { x, y, z, w } = q;
  const ix = w * v[0] + y * v[2] - z * v[1];
  const iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0];
  const iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
}

/** Fixed, well-spread sample directions (same for every texel, so the result is smooth, not noisy). */
function coneDirs(axis: V3, halfAngle: number, n: number): V3[] {
  const [t, b] = basis(axis);
  const out: V3[] = [];
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt((i + 0.5) / n) * Math.tan(halfAngle);
    const a = i * 2.39996323;
    out.push(norm([axis[0] + (t[0] * Math.cos(a) + b[0] * Math.sin(a)) * r, axis[1] + (t[1] * Math.cos(a) + b[1] * Math.sin(a)) * r, axis[2] + (t[2] * Math.cos(a) + b[2] * Math.sin(a)) * r]));
  }
  return out;
}
/** Cosine-weighted hemisphere around +Z of a local frame: [x, y, z] with z along the normal. */
const HEMI: V3[] = Array.from({ length: SKY_SAMPLES }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / SKY_SAMPLES);
  const a = i * 2.39996323;
  return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)] as V3;
});

/**
 * How much of a light belongs to each of the three shares that move by themselves (`<map>.beat.webp`): the rings' west
 * half, their east half, the bar. The column's light can't be told from the rings' on a wall.
 */
const sharesOf = (b: BeatGroup | undefined, x: number): V3 => (!b ? [0, 0, 0] : b === 2 ? [0, 0, 1] : Math.abs(x) < 0.1 ? [0.5, 0.5, 0] : x < 0 ? [1, 0, 0] : [0, 1, 0]);

/** Lossless WebP (or lossy at LIGHTMAP_QUALITY) from raw 8-bit RGB or grey pixels. */
function webp(width: number, height: number, px: Uint8Array, channels: 1 | 3 = 3): Promise<Buffer> {
  const q = Number(process.env.LIGHTMAP_QUALITY) || 0;
  return sharp(Buffer.from(px.buffer, px.byteOffset, px.byteLength), { raw: { width, height, channels } })
    .webp(q ? { quality: q, smartSubsample: true, effort: 6 } : { lossless: true, effort: 6 })
    .toBuffer();
}

async function bake(id: string, map: MapDef) {
  const lm = map.lightmap!;
  const t0 = Date.now();
  const layout = lightmapLayout(map, lm.density);
  const { width: W, height: H } = layout;

  // Every block casts and occludes, whether or not players collide with it.
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const blockOf = new Map<number, number>(); // collider handle → index in map.blocks
  map.blocks.forEach((b, i) => {
    if (b.noShade) return;
    const c = world.createCollider(RAPIER.ColliderDesc.cuboid(b.s[0] / 2, b.s[1] / 2, b.s[2] / 2).setTranslation(b.p[0], b.p[1], b.p[2]).setRotation(blockQuat(b)), body);
    blockOf.set(c.handle, i);
  });
  world.step();
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
  /** Distance to the first hit along d (Infinity if none within `max`). 0 = the origin is inside a block. */
  const trace = (o: V3, d: V3, max: number): number => {
    ray.origin.x = o[0]; ray.origin.y = o[1]; ray.origin.z = o[2];
    ray.dir.x = d[0]; ray.dir.y = d[1]; ray.dir.z = d[2];
    const hit = world.castRay(ray, max, true) as { timeOfImpact?: number; toi?: number } | null;
    return hit ? (hit.timeOfImpact ?? hit.toi ?? 0) : Infinity;
  };
  /** Like `trace`, but also says which block was hit (-1 = nothing). */
  const traceBlock = (o: V3, d: V3, max: number): [number, number] => {
    ray.origin.x = o[0]; ray.origin.y = o[1]; ray.origin.z = o[2];
    ray.dir.x = d[0]; ray.dir.y = d[1]; ray.dir.z = d[2];
    const hit = world.castRay(ray, max, true) as { timeOfImpact?: number; toi?: number; collider: { handle: number } } | null;
    return hit ? [hit.timeOfImpact ?? hit.toi ?? 0, blockOf.get(hit.collider.handle) ?? -1] : [Infinity, -1];
  };

  const sunDir = norm(map.sun.dir);
  const sunDirs = coneDirs(sunDir, SUN_CONE, SUN_SAMPLES);
  const sun = hexLin(map.sun.color, map.sun.intensity * SUN_SCALE);
  const ambient = map.ambient.intensity * AMBIENT_SCALE * (lm.ambient ?? 1);
  const sky = hexLin(map.ambient.sky, ambient);
  const ground = hexLin(map.ambient.ground, ambient);
  const lamps = (map.lampsOn ? (map.lights ?? []) : []).map((l) => ({ p: l.p, range: l.range, color: hexLin(l.color, l.intensity), shares: sharesOf(l.beat, l.p[0]) }));
  /**
   * Which light to work out: 0 = all of it, 1 to 3 = only one share of a club's music lights (sharesOf). The game
   * needs to know how much of the light on a surface that is (`<map>.beat.webp`). 4 = none of the club's own light: what
   * the city leaves in a blackout (`<map>.night.webp`).
   */
  let solo: 0 | 1 | 2 | 3 | 4 = 0;
  // Points spread over a small ball: a surface sees part of the lamp at a shadow's edge, which softens it.
  const LAMP_OFFSETS: V3[] = Array.from({ length: LAMP_SAMPLES }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / LAMP_SAMPLES;
    const r = Math.sqrt(1 - y * y);
    const a = i * 2.39996323;
    return [r * Math.cos(a) * LAMP_RADIUS, y * LAMP_RADIUS, r * Math.sin(a) * LAMP_RADIUS] as V3;
  });
  /**
   * Lamp light reaching a point. `n` = surface normal, or null for a prop (lit from all sides).
   * Falloff: 1 / (1 + d²), windowed so it reaches exactly zero at the lamp's range.
   */
  const lampLight = (o: V3, n: V3 | null): V3 => {
    const out: V3 = [0, 0, 0];
    if (solo === 4) return out;
    for (const l of lamps) {
      const part = solo ? l.shares[solo - 1]! : 1;
      if (!part) continue;
      const d: V3 = [l.p[0] - o[0], l.p[1] - o[1], l.p[2] - o[2]];
      const dist = Math.hypot(d[0], d[1], d[2]);
      if (dist >= l.range || dist < 1e-4) continue;
      const dir: V3 = [d[0] / dist, d[1] / dist, d[2] / dist];
      const facing = n ? n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] : 0.7;
      if (facing <= 0) continue;
      let seen = 0;
      if (!n) seen = trace(o, dir, dist - 0.05) === Infinity ? 1 : 0;
      else {
        for (const off of LAMP_OFFSETS) {
          const e: V3 = [d[0] + off[0], d[1] + off[1], d[2] + off[2]];
          const el = Math.hypot(e[0], e[1], e[2]);
          if (trace(o, [e[0] / el, e[1] / el, e[2] / el], el - 0.05) === Infinity) seen++;
        }
        seen /= LAMP_SAMPLES;
      }
      if (!seen) continue;
      const win = 1 - (dist / l.range) ** 2;
      const k = (part * seen * facing * win * win) / (1 + dist * dist);
      out[0] += l.color[0] * k; out[1] += l.color[1] * k; out[2] += l.color[2] * k;
    }
    return out;
  };

  /** What the city and the sky give a point when the club has no power: the light that gets in through windows and doors. */
  const NIGHT_DIRS: V3[] = Array.from({ length: 192 }, (_, k) => {
    const r = Math.sqrt((k + 0.5) / 192), a = k * 2.39996323;
    return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)];
  });
  const nightAt = (o: V3, n: V3): [number, number, number, number] => {
    const [t, b] = basis(n);
    let sum = 0, near = 0;
    for (const h of NIGHT_DIRS) {
      const d: V3 = [t[0] * h[0] + b[0] * h[1] + n[0] * h[2], t[1] * h[0] + b[1] * h[1] + n[1] * h[2], t[2] * h[0] + b[2] * h[1] + n[2] * h[2]];
      const dist = trace(o, d, 150);
      if (dist === Infinity) sum += NIGHT_CITY + (NIGHT_CLOUDS - NIGHT_CITY) * Math.max(0, d[1]);
      near += Math.min(1, (dist / SKY_REACH) ** 2);
    }
    const l = (sum + NIGHT_INSIDE * near) / NIGHT_DIRS.length;
    return [l * NIGHT_HUE[0], l * NIGHT_HUE[1], l * NIGHT_HUE[2], 0];
  };

  /**
   * Light arriving at a point with normal n, plus how much open sky it sees (4th value: what a lightning flash lights).
   * Returns null if the point is inside a block.
   */
  const lightAt = (o: V3, n: V3): [number, number, number, number] | null => {
    if (trace(o, n, 0.001) === 0) return null;
    if (solo && solo !== 4) return [...lampLight(o, n), 0];
    if (solo === 4) return nightAt(o, n);
    let vis = 0;
    const ndl = n[0] * sunDir[0] + n[1] * sunDir[1] + n[2] * sunDir[2];
    if (ndl > 0) {
      for (const d of sunDirs) if (trace(o, d, 300) === Infinity) vis++;
      vis /= SUN_SAMPLES;
    }
    const [t, b] = basis(n);
    let open = 0;
    for (const h of HEMI) {
      const d: V3 = [t[0] * h[0] + b[0] * h[1] + n[0] * h[2], t[1] * h[0] + b[1] * h[1] + n[1] * h[2], t[2] * h[0] + b[2] * h[1] + n[2] * h[2]];
      const dist = trace(o, d, SKY_REACH);
      open += dist === Infinity ? 1 : (dist / SKY_REACH) ** 2;
    }
    const amb = AO_FLOOR + (1 - AO_FLOOR) * (open / SKY_SAMPLES);
    const k = 0.5 + 0.5 * n[1];
    const s = Math.max(ndl, 0) * vis;
    const lamp = lampLight(o, n);
    return [
      sun[0] * s + (ground[0] + (sky[0] - ground[0]) * k) * amb + lamp[0],
      sun[1] * s + (ground[1] + (sky[1] - ground[1]) * k) * amb + lamp[1],
      sun[2] * s + (ground[2] + (sky[2] - ground[2]) * k) * amb + lamp[2],
      // Lightning lights the sky side of things: open sky seen, weighted towards upward-facing surfaces
      (open / SKY_SAMPLES) * (0.35 + 0.65 * k),
    ];
  };

  const skyv = new Float32Array(W * H); // open sky per texel (see lightAt)
  let texels = 0;
  /** The light on every texel (see `solo`), and at single points (`probes`; null = inside a block). */
  const solve = (probes: { o: V3; n: V3 }[]) => {
    const light = new Float32Array(W * H * 3);
    const lit = new Uint8Array(W * H); // texels that are out in the open (not buried in another block)
    layout.drawn.forEach((blk: Block, bi) => {
      const q = blockQuat(blk);
      const half = [blk.s[0] / 2, blk.s[1] / 2, blk.s[2] / 2];
      for (let f = 0; f < 6; f++) {
        const face = LM_FACES[f]!;
        const r = layout.rects[bi * 6 + f]!;
        const na = face.n.findIndex((x) => x !== 0);
        const n = rotate(q, face.n);
        const valid = new Uint8Array(r.w * r.h);
        const at = (i: number, j: number) => ((r.y + j) * W + r.x + i) * 3;
        for (let j = 0; j < r.h; j++)
          for (let i = 0; i < r.w; i++) {
            const local: V3 = [0, 0, 0];
            local[na] = face.n[na]! * half[na]!;
            local[face.u] = (-1 + (2 * (i + 0.5)) / r.w) * half[face.u]!;
            local[face.v] = (-1 + (2 * (j + 0.5)) / r.h) * half[face.v]!;
            const p = rotate(q, local);
            const l = lightAt([blk.p[0] + p[0] + n[0] * EPS, blk.p[1] + p[1] + n[1] * EPS, blk.p[2] + p[2] + n[2] * EPS], n);
            if (!solo) texels++;
            if (!l) continue;
            valid[j * r.w + i] = 1;
            lit[(r.y + j) * W + r.x + i] = 1;
            light.set([l[0], l[1], l[2]], at(i, j));
            if (!solo) skyv[(r.y + j) * W + r.x + i] = l[3];
          }
        // Texels buried in another block (under a wall, behind a decal) take their lit neighbours' value,
        // so darkness never bleeds out from under things.
        for (let pass = 0; pass < 6; pass++) {
          const next = valid.slice();
          let changed = false;
          for (let j = 0; j < r.h; j++)
            for (let i = 0; i < r.w; i++) {
              if (valid[j * r.w + i]) continue;
              let cnt = 0;
              const acc = [0, 0, 0, 0];
              for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
                const ii = i + di, jj = j + dj;
                if (ii < 0 || jj < 0 || ii >= r.w || jj >= r.h || !valid[jj * r.w + ii]) continue;
                const k = at(ii, jj);
                acc[0] += light[k]!; acc[1] += light[k + 1]!; acc[2] += light[k + 2]!;
                acc[3] += skyv[(r.y + jj) * W + r.x + ii]!;
                cnt++;
              }
              if (!cnt) continue;
              light.set([acc[0]! / cnt, acc[1]! / cnt, acc[2]! / cnt], at(i, j));
              skyv[(r.y + j) * W + r.x + i] = acc[3]! / cnt;
              next[j * r.w + i] = 1;
              changed = true;
            }
          valid.set(next);
          if (!changed) break;
        }
      }
    });

    // ── Bounce: what each texel receives from the surfaces around it ──
    // Per block: everything needed to turn a hit point back into a lightmap texel.
    const drawnIndex = new Map<Block, number>();
    layout.drawn.forEach((b, i) => drawnIndex.set(b, i));
    const info = map.blocks.map((b) => {
      const q = blockQuat(b);
      return { b, inv: { x: -q.x, y: -q.y, z: -q.z, w: q.w }, half: [b.s[0] / 2, b.s[1] / 2, b.s[2] / 2], albedo: hexLin(b.color, 0.9), di: drawnIndex.get(b) ?? -1 };
    });
    // A seamless map's texels belong to its surface pieces, not to its blocks: which piece lies at a point of a plane.
    type Piece = (typeof info)[number];
    const pieces = new Map<string, Piece[]>();
    const planeKey = (axis: number, plus: boolean, c: number) => `${axis}${plus ? '+' : '-'}${Math.round(c * 1000)}`;
    if (map.seamless)
      layout.drawn.forEach((b, di) => {
        for (let f = 0; f < 6; f++) {
          if (b.r || ((b.buried ?? 0) >> f) & 1) continue;
          const axis = f >> 1, plus = !(f & 1), key = planeKey(axis, plus, b.p[axis]! + ((plus ? 1 : -1) * b.s[axis]!) / 2);
          const piece: Piece = { b, inv: { x: 0, y: 0, z: 0, w: 1 }, half: [b.s[0] / 2, b.s[1] / 2, b.s[2] / 2], albedo: hexLin(b.color, 0.9), di };
          const l = pieces.get(key);
          if (l) l.push(piece); else pieces.set(key, [piece]);
        }
      });
    /** Direct light leaving the surface of block `bi` at world point p (already multiplied by the surface colour). */
    const radiance = (bi: number, p: V3, out: V3) => {
      let k = info[bi]!;
      if (k.b.surface === 'glow') { // light panels shine by themselves
        const part = solo === 4 ? 0 : solo ? sharesOf(k.b.beat, p[0])[solo - 1]! : 1;
        for (let c = 0; c < 3; c++) out[c] += k.albedo[c]! * GLOW_EMIT * part;
        return;
      }
      if (map.seamless && !k.b.r) {
        let axis = 0;
        for (let a = 1; a < 3; a++) if (Math.abs(p[a]! - k.b.p[a]!) / k.half[a]! > Math.abs(p[axis]! - k.b.p[axis]!) / k.half[axis]!) axis = a;
        const plus = p[axis]! > k.b.p[axis]!;
        const face = pieces.get(planeKey(axis, plus, k.b.p[axis]! + (plus ? 1 : -1) * k.half[axis]!))?.find((q) => {
          for (let a = 0; a < 3; a++) if (a !== axis && Math.abs(p[a]! - q.b.p[a]!) > q.half[a]! + 1e-3) return false;
          return true;
        });
        if (!face) return;
        k = face;
      }
      if (k.di < 0) return; // collider-only block under a model prop: no texels to read
      const local = rotate(k.inv, [p[0] - k.b.p[0], p[1] - k.b.p[1], p[2] - k.b.p[2]]);
      let axis = 0;
      for (let a = 1; a < 3; a++) if (Math.abs(local[a]!) / k.half[a]! > Math.abs(local[axis]!) / k.half[axis]!) axis = a;
      let f = axis * 2 + (local[axis]! > 0 ? 0 : 1);
      if (map.seamless && !k.b.r) f = 31 - Math.clz32(63 & ~k.b.buried!); // a surface piece has one drawn side
      const face = LM_FACES[f]!;
      const r = layout.rects[k.di * 6 + f]!;
      const i = Math.min(r.w - 1, Math.max(0, Math.floor(((local[face.u]! / k.half[face.u]! + 1) / 2) * r.w)));
      const j = Math.min(r.h - 1, Math.max(0, Math.floor(((local[face.v]! / k.half[face.v]! + 1) / 2) * r.h)));
      const t = ((r.y + j) * W + r.x + i) * 3;
      out[0] += light[t]! * k.albedo[0]; out[1] += light[t + 1]! * k.albedo[1]; out[2] += light[t + 2]! * k.albedo[2];
    };
    // Bounced light is smooth, so it is gathered on a coarse grid (one sample per BOUNCE_STEP² texels) with many
    // rays each, then interpolated. Few rays per texel looked blotchy: a small bright patch (the pool under a lamp)
    // is hit by one texel's rays and missed by its neighbour's.
    const gatherDirs: V3[] = Array.from({ length: BOUNCE_SAMPLES }, (_, k) => {
      const r = Math.sqrt((k + 0.5) / BOUNCE_SAMPLES);
      const a = k * 2.39996323;
      return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)] as V3;
    });
    /** Average light arriving at o from the lit surfaces it can see. `spin` turns the ray set so neighbours differ. */
    const gather = (o: V3, n: V3, spin: number): V3 => {
      const [t, b] = basis(n);
      const cs = Math.cos(spin), sn = Math.sin(spin);
      const acc: V3 = [0, 0, 0];
      const one: V3 = [0, 0, 0];
      for (const h of gatherDirs) {
        const hx = h[0] * cs - h[1] * sn, hy = h[0] * sn + h[1] * cs;
        const d: V3 = [t[0] * hx + b[0] * hy + n[0] * h[2], t[1] * hx + b[1] * hy + n[1] * h[2], t[2] * hx + b[2] * hy + n[2] * h[2]];
        const [dist, bi] = traceBlock(o, d, BOUNCE_REACH);
        if (bi < 0 || dist <= 0) continue;
        one[0] = one[1] = one[2] = 0;
        radiance(bi, [o[0] + d[0] * dist, o[1] + d[1] * dist, o[2] + d[2] * dist], one);
        // One ray landing right under a lamp must not dominate the whole sample.
        const peak = Math.max(one[0], one[1], one[2]);
        const cap = peak > BOUNCE_CLAMP ? BOUNCE_CLAMP / peak : 1;
        acc[0] += one[0] * cap; acc[1] += one[1] * cap; acc[2] += one[2] * cap;
      }
      const k = BOUNCE_GAIN / gatherDirs.length;
      return [acc[0] * k, acc[1] * k, acc[2] * k];
    };
    const bounce = new Float32Array(W * H * 3);
    layout.drawn.forEach((blk: Block, bi) => {
      const q = blockQuat(blk);
      const half = [blk.s[0] / 2, blk.s[1] / 2, blk.s[2] / 2];
      for (let f = 0; f < 6; f++) {
        const face = LM_FACES[f]!;
        const r = layout.rects[bi * 6 + f]!;
        const na = face.n.findIndex((x) => x !== 0);
        const n = rotate(q, face.n);
        const cw = Math.ceil(r.w / BOUNCE_STEP), ch = Math.ceil(r.h / BOUNCE_STEP);
        let grid = new Float32Array(cw * ch * 3);
        let ok = new Uint8Array(cw * ch);
        for (let cj = 0; cj < ch; cj++)
          for (let ci = 0; ci < cw; ci++) {
            // Sample at the cell's centre texel, or failing that any texel of the cell that is out in the open.
            let si = -1, sj = -1;
            const i0 = ci * BOUNCE_STEP, j0 = cj * BOUNCE_STEP;
            const mi = Math.min(r.w - 1, i0 + (BOUNCE_STEP >> 1)), mj = Math.min(r.h - 1, j0 + (BOUNCE_STEP >> 1));
            if (lit[(r.y + mj) * W + r.x + mi]) { si = mi; sj = mj; }
            else
              for (let j = j0; j < Math.min(r.h, j0 + BOUNCE_STEP) && si < 0; j++)
                for (let i = i0; i < Math.min(r.w, i0 + BOUNCE_STEP); i++)
                  if (lit[(r.y + j) * W + r.x + i]) { si = i; sj = j; break; }
            if (si < 0) continue;
            const local: V3 = [0, 0, 0];
            local[na] = face.n[na]! * half[na]!;
            local[face.u] = (-1 + (2 * (si + 0.5)) / r.w) * half[face.u]!;
            local[face.v] = (-1 + (2 * (sj + 0.5)) / r.h) * half[face.v]!;
            const p = rotate(q, local);
            const spin = (((ci * 73856093) ^ (cj * 19349663) ^ (bi * 83492791) ^ (f * 2654435761)) >>> 0) / 4294967296 * Math.PI * 2;
            grid.set(gather([blk.p[0] + p[0] + n[0] * EPS, blk.p[1] + p[1] + n[1] * EPS, blk.p[2] + p[2] + n[2] * EPS], n, spin), (cj * cw + ci) * 3);
            ok[cj * cw + ci] = 1;
          }
        // Smooth the coarse grid (and give buried cells their neighbours' value).
        for (let pass = 0; pass < 2; pass++) {
          const next = new Float32Array(grid.length);
          const nextOk = ok.slice();
          for (let cj = 0; cj < ch; cj++)
            for (let ci = 0; ci < cw; ci++) {
              let wsum = 0;
              const acc = [0, 0, 0];
              for (let dj = -1; dj <= 1; dj++)
                for (let di = -1; di <= 1; di++) {
                  const ii = ci + di, jj = cj + dj;
                  if (ii < 0 || jj < 0 || ii >= cw || jj >= ch || !ok[jj * cw + ii]) continue;
                  const w = di === 0 && dj === 0 ? 4 : di === 0 || dj === 0 ? 2 : 1;
                  const k = (jj * cw + ii) * 3;
                  acc[0] += grid[k]! * w; acc[1] += grid[k + 1]! * w; acc[2] += grid[k + 2]! * w;
                  wsum += w;
                }
              if (!wsum) continue;
              next.set([acc[0]! / wsum, acc[1]! / wsum, acc[2]! / wsum], (cj * cw + ci) * 3);
              nextOk[cj * cw + ci] = 1;
            }
          grid = next;
          ok = nextOk;
        }
        // Interpolate back up to texels.
        for (let j = 0; j < r.h; j++)
          for (let i = 0; i < r.w; i++) {
            const gx = Math.min(cw - 1, Math.max(0, (i + 0.5) / BOUNCE_STEP - 0.5));
            const gy = Math.min(ch - 1, Math.max(0, (j + 0.5) / BOUNCE_STEP - 0.5));
            const x0 = Math.floor(gx), y0 = Math.floor(gy);
            const x1 = Math.min(cw - 1, x0 + 1), y1 = Math.min(ch - 1, y0 + 1);
            const fx = gx - x0, fy = gy - y0;
            const o = ((r.y + j) * W + r.x + i) * 3;
            for (let c = 0; c < 3; c++) {
              const a = grid[(y0 * cw + x0) * 3 + c]! * (1 - fx) + grid[(y0 * cw + x1) * 3 + c]! * fx;
              const b2 = grid[(y1 * cw + x0) * 3 + c]! * (1 - fx) + grid[(y1 * cw + x1) * 3 + c]! * fx;
              bounce[o + c] = a * (1 - fy) + b2 * fy;
            }
          }
      }
    });
    // The probes: single points, direct and bounced light together
    const at = probes.map(({ o, n }): V3 | null => {
      const l = lightAt(o, n);
      if (!l) return null;
      const b = gather(o, n, 0);
      return [l[0] + b[0], l[1] + b[1], l[2] + b[2]];
    });
    for (let i = 0; i < light.length; i++) light[i] = light[i]! + bounce[i]!;
    // 1-texel border = copy of the edge, so bilinear filtering never reads a neighbouring face.
    for (const r of layout.rects) {
      const at = (i: number, j: number) => ((r.y + j) * W + r.x + i) * 3;
      for (let j = -1; j <= r.h; j++)
        for (let i = -1; i <= r.w; i++) {
          if (i >= 0 && i < r.w && j >= 0 && j < r.h) continue;
          const si = Math.min(r.w - 1, Math.max(0, i)), sj = Math.min(r.h - 1, Math.max(0, j));
          const src = at(si, sj);
          light.copyWithin(at(i, j), src, src + 3);
          skyv[(r.y + j) * W + r.x + i] = skyv[(r.y + sj) * W + r.x + si]!;
        }
    }
    // A seamless map's walls and floors are drawn as several pieces. Where a piece goes on into the next one, its border
    // takes the light of that piece instead, so the two blend and the joint doesn't show as a step in brightness.
    if (map.seamless) {
      const own = light.slice();
      const read = (q: Piece, f: number, u: number, v: number, out: V3) => {
        const face = LM_FACES[f]!, r = layout.rects[q.di * 6 + f]!;
        const x = Math.min(r.w - 1, Math.max(0, ((u - q.b.p[face.u] + q.half[face.u]!) / (2 * q.half[face.u]!)) * r.w - 0.5));
        const y = Math.min(r.h - 1, Math.max(0, ((v - q.b.p[face.v] + q.half[face.v]!) / (2 * q.half[face.v]!)) * r.h - 0.5));
        const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(r.w - 1, x0 + 1), y1 = Math.min(r.h - 1, y0 + 1);
        for (let c = 0; c < 3; c++) {
          const t = (i: number, j: number) => own[((r.y + j) * W + r.x + i) * 3 + c]!;
          out[c] = (t(x0, y0) * (x1 - x || +(x0 === x1)) + t(x1, y0) * (x0 === x1 ? 0 : x - x0)) * (y0 === y1 ? 1 : y1 - y) + (t(x0, y1) * (x1 - x || +(x0 === x1)) + t(x1, y1) * (x0 === x1 ? 0 : x - x0)) * (y0 === y1 ? 0 : y - y0);
        }
      };
      const got: V3 = [0, 0, 0];
      for (const list of pieces.values())
        for (const k of list) {
          const f = 31 - Math.clz32(63 & ~k.b.buried!), face = LM_FACES[f]!, r = layout.rects[k.di * 6 + f]!;
          for (let j = -1; j <= r.h; j++)
            for (let i = -1; i <= r.w; i++) {
              if (i >= 0 && i < r.w && j >= 0 && j < r.h) continue;
              const u = k.b.p[face.u] + (-1 + (2 * (i + 0.5)) / r.w) * k.half[face.u]!, v = k.b.p[face.v] + (-1 + (2 * (j + 0.5)) / r.h) * k.half[face.v]!;
              const next = list.find((q) => q !== k && Math.abs(u - q.b.p[face.u]) <= q.half[face.u]! && Math.abs(v - q.b.p[face.v]) <= q.half[face.v]!);
              if (!next) continue;
              read(next, f, u, v, got);
              light.set(got, ((r.y + j) * W + r.x + i) * 3);
            }
        }
    }
    return { light, at };
  };

  // A club's fog and speaker cones aren't on the map's surfaces: the light they stand in is worked out point by point.
  const club = map.club;
  const FOG_STEP = 0.75;
  const fogArea = club?.fog.area ?? [0, 0, 0, 0];
  const fog = { x0: fogArea[0] - FOG_STEP, z0: fogArea[2] - FOG_STEP, step: FOG_STEP, nx: Math.ceil((fogArea[1] - fogArea[0]) / FOG_STEP) + 3, nz: Math.ceil((fogArea[3] - fogArea[2]) / FOG_STEP) + 3 };
  const probes: { o: V3; n: V3 }[] = [];
  if (club) {
    for (let j = 0; j < fog.nz; j++)
      for (let i = 0; i < fog.nx; i++) {
        const x = fog.x0 + i * FOG_STEP, z = fog.z0 + j * FOG_STEP;
        const y = club.fog.floors.find((f) => x > f[1] && x < f[2] && z > f[3] && z < f[4])?.[0] ?? 0;
        probes.push({ o: [x, y + 0.3, z], n: [0, 1, 0] });
      }
    for (const w of club.woofers) {
      const n: V3 = [0, 0, 0], o: V3 = [...w.p];
      n[w.axis] = w.out; o[w.axis] = o[w.axis]! + w.out * 0.1;
      probes.push({ o, n });
    }
  }
  const { light, at: probed } = solve(probes);

  // The image stores light / RANGE. Fit RANGE to this bake (ignoring the few hottest texels right under a lamp),
  // so a dark night map keeps its 8 bits for the dark end. Night vision can then brighten it without banding.
  const sorted = Float32Array.from(light).sort();
  const RANGE = Math.min(4, Math.max(0.25, sorted[Math.floor(sorted.length * 0.9995)]! * 1.05));
  const rgb = new Uint8Array(W * H * 3);
  for (let i = 0; i < light.length; i++) rgb[i] = Math.round(255 * linToSrgb(Math.min(1, light[i]! / RANGE)));

  // Props are lit per vertex on the client; here we only work out how much sun and sky each one gets.
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const props: number[][] = (map.props ?? []).map((p) => {
    const o: V3 = [p.p[0], p.p[1] + 1.2, p.p[2]];
    for (let k = 0; k < 6 && trace(o, [0, 1, 0], 0.001) === 0; k++) o[1] += 0.5;
    let vis = 0;
    for (const d of sunDirs) if (trace(o, d, 300) === Infinity) vis++;
    let open = 0;
    for (const h of HEMI) {
      const dist = trace(o, [h[0], h[2], h[1]], SKY_REACH);
      open += dist === Infinity ? 1 : (dist / SKY_REACH) ** 2;
    }
    const lamp = lampLight(o, null);
    // A prop right next to a lamp would blow out to pure colour, so its lamp light is capped (keeping the hue).
    const peak = Math.max(lamp[0], lamp[1], lamp[2]);
    // The lamp fixtures themselves stand in their own light, so they are allowed far more of it than other props.
    const most = p.model.startsWith('lamps/') ? LAMP_FIXTURE_MAX : PROP_LAMP_MAX;
    const cap = peak > most ? most / peak : 1;
    return [r2(vis / SUN_SAMPLES), r2(open / SKY_SAMPLES), r2(lamp[0] * cap), r2(lamp[1] * cap), r2(lamp[2] * cap)];
  });

  const meta: LightmapMeta = { signature: layout.signature, range: RANGE, sun, sunDir, sky, ground, aoFloor: AO_FLOOR, props };
  mkdirSync(OUT_DIR, { recursive: true });
  if (club) {
    const lum = (a: ArrayLike<number>, i = 0) => 0.2126 * a[i]! + 0.7152 * a[i + 1]! + 0.0722 * a[i + 2]!;
    const parts = ([1, 2, 3] as const).map((g) => { solo = g; return solve(probes); });
    solo = 0;
    // How much of each texel's light moves with the music: red, green = the rings' west and east half, blue = the bar
    const share = new Uint8Array(W * H * 3);
    for (let i = 0; i < W * H; i++) {
      const all = lum(light, i * 3);
      parts.forEach((p, g) => (share[i * 3 + g] = all > 1e-5 ? Math.round(255 * Math.min(1, lum(p.light, i * 3) / all)) : 0));
    }
    writeFileSync(resolve(OUT_DIR, `${lm.file}.beat.webp`), await webp(W, H, share));
    // The light left when the power goes. One colour (it is all the city's glow), its brightness as a square root: the
    // dark end needs the steps.
    solo = 4;
    const dark = solve([]).light;
    solo = 0;
    const lums = new Float32Array(W * H), sum: V3 = [0, 0, 0];
    for (let i = 0; i < W * H; i++) { lums[i] = lum(dark, i * 3); for (let c = 0; c < 3; c++) sum[c]! += dark[i * 3 + c]!; }
    const brightest = Float32Array.from(lums).sort()[Math.floor(W * H * 0.9995)]!, tone = lum(sum);
    const night8 = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) night8[i] = Math.round(255 * Math.sqrt(Math.min(1, lums[i]! / brightest)));
    writeFileSync(resolve(OUT_DIR, `${lm.file}.night.webp`), await webp(W, H, night8, 1));
    meta.night = sum.map((v) => Math.round((v / tone) * brightest * 10000) / 10000) as V3;
    // The fog, seen from above. Left half: the light in it. Right half: red = how thick, green and blue = the rings' and the bar's share.
    const { nx, nz } = fog, img = new Uint8Array(nx * 2 * nz * 3);
    const free = new Uint8Array(nx * nz), thick = new Float32Array(nx * nz);
    const col = Array.from({ length: nx * nz }, (_, i) => probed[i] ?? ([0, 0, 0] as V3));
    const part = (i: number, g: number) => (probed[i] && parts[g]!.at[i] ? lum(parts[g]!.at[i]!) / Math.max(1e-5, lum(probed[i]!)) : 0);
    const sh = Array.from({ length: nx * nz }, (_, i) => [Math.min(1, part(i, 0) + part(i, 1)), Math.min(1, part(i, 2))]);
    for (let i = 0; i < nx * nz; i++) {
      const o = probes[i]!.o;
      free[i] = probed[i] ? 1 : 0;
      thick[i] = probed[i] && o[0] > fogArea[0] && o[0] < fogArea[1] && o[2] > fogArea[2] && o[2] < fogArea[3] ? 1 : 0;
    }
    // Thins out over a couple of metres towards the way outside
    for (let pass = 0; pass < 6; pass++) {
      const was = thick.slice();
      for (let j = 0; j < nz; j++)
        for (let i = 0; i < nx; i++) {
          const k = j * nx + i;
          if (!free[k] || was[k] === 0) continue;
          let s = was[k]! * 2, w = 2;
          for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const a = i + di, b = j + dj, m = b * nx + a;
            if (a < 0 || b < 0 || a >= nx || b >= nz || !free[m]) continue;
            s += was[m]!; w++;
          }
          thick[k] = s / w;
        }
    }
    // Points inside walls take their neighbours' values: the texture is read with smoothing
    for (let pass = 0; pass < 4; pass++) {
      const had = free.slice();
      for (let j = 0; j < nz; j++)
        for (let i = 0; i < nx; i++) {
          const k = j * nx + i;
          if (had[k]) continue;
          const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([di, dj]) => [i + di!, j + dj!]).filter(([a, b]) => a! >= 0 && b! >= 0 && a! < nx && b! < nz && had[b! * nx + a!]).map(([a, b]) => b! * nx + a!);
          if (!near.length) continue;
          for (let c = 0; c < 3; c++) col[k]![c] = near.reduce((s, m) => s + col[m]![c]!, 0) / near.length;
          sh[k] = [0, 1].map((g) => near.reduce((s, m) => s + sh[m]![g]!, 0) / near.length);
          thick[k] = near.reduce((s, m) => s + thick[m]!, 0) / near.length;
          free[k] = 1;
        }
    }
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i, l = (j * nx * 2 + i) * 3, r = l + nx * 3;
        for (let c = 0; c < 3; c++) img[l + c] = Math.round(255 * linToSrgb(Math.min(1, col[k]![c]!)));
        img[r] = Math.round(255 * thick[k]!); img[r + 1] = Math.round(255 * sh[k]![0]!); img[r + 2] = Math.round(255 * sh[k]![1]!);
      }
    writeFileSync(resolve(OUT_DIR, `${lm.file}.fog.webp`), await webp(nx * 2, nz, img));
    meta.fog = fog;
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    meta.woofers = club.woofers.map((_, i) => {
      const k = nx * nz + i, c = probed[k] ?? ([0, 0, 0] as V3);
      return [r3(c[0]), r3(c[1]), r3(c[2]), r3(Math.min(1, part(k, 0) + part(k, 1)))];
    });
  }
  const image = await webp(W, H, rgb);
  writeFileSync(resolve(OUT_DIR, `${lm.file}.light.webp`), image);
  writeFileSync(resolve(OUT_DIR, `${lm.file}.light.json`), JSON.stringify(meta));
  // Older bakes wrote PNGs.
  for (const old of ['light', 'sky']) rmSync(resolve(OUT_DIR, `${lm.file}.${old}.png`), { force: true });
  console.log(`${id} (${lm.file}): ${W}×${H} atlas, ${texels} texels, ${lamps.length} lamps, range ${RANGE.toFixed(2)}, ${(image.length / 1024).toFixed(0)} KB, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

await RAPIER.init();
// Optional filters, any order: a time of day and/or a map id, e.g. `npm run bake:maps -- night` or `-- saffron`.
const args = process.argv.slice(2);
const onlyTime = args.find((a) => a === 'day' || a === 'night');
const onlyMaps = args.filter((a) => a !== onlyTime);
for (const m of MAPS)
  if (m.def.lightmap && (!onlyMaps.length || onlyMaps.includes(m.id)))
    for (const time of timesOf(m.def)) if (!onlyTime || onlyTime === time) await bake(`${m.id} ${time}`, mapAt(m.def, time));
