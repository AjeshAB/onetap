/**
 * Bake the "sound map" of every map (docs/design/ACOUSTICS.md).
 *
 *   npm run bake:sound            all maps
 *   npm run bake:sound -- saffron one map
 *
 * A 3D grid of points (1.5 m across, 1 m up) covers each map. From every point in free space, 96 rays go out in all
 * directions through the map's colliders (the same ones the game collides with). From what they hit:
 *   room-ness  how much of the sky straight up (zenith cone) is covered: rooms, tunnels ≈ all of it;
 *              alleys see the sky above, so they stay outdoors (only a quiet slap off their walls)
 *   size       mean distance to what they hit (how big the space is)
 *   hard       how hard the hit surfaces are (concrete rings, sand soaks sound up)
 * →  wet (reverb send), decay (≈ RT60), boost (tight enclosed spaces are louder), hard.
 * Points inside solid geometry take their neighbours' values, so the client can interpolate freely.
 *
 * Output: apps/client/public/maps/<id>.sound.json + <id>.sound.bin (see packages/shared/src/acoustics.ts).
 * Geometry is the same at every time of day, so there is one sound map per map.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import RAPIER from '@dimforge/rapier3d-compat';
import type { Block, MapDef, Surface } from '../packages/shared/src/map.ts';
import { MAPS } from '../packages/shared/src/maps/index.ts';
import { blockQuat } from '../packages/shared/src/physics/world.ts';
import { ACOUSTIC_BOOST_MAX, ACOUSTIC_DECAY_MAX, acousticsSignature, type AcousticsHeader } from '../packages/shared/src/acoustics.ts';

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/client/public/maps');
const STEP_XZ = 1.5;
const STEP_Y = 1.0;
const RAYS = 160; // ~16 of them in the zenith cone that decides indoors / outdoors
const REACH = 40;

/** A ray is "straight up" above this y (cos 37°): the cone that decides indoors vs outdoors. */
const ZENITH = 0.8;
/** Share of the zenith cone that must be covered: room reverb starts at ROOM_FROM and is full at ROOM_FULL. */
const ROOM_FROM = 0.6;
const ROOM_FULL = 0.92;
/** Outdoor slap off nearby walls: reverb send at most this (a room is 0.3–1). */
const SLAP_WET = 0.08;
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** How hard (reflective) each surface is. */
const HARD: Record<Surface, number> = {
  concrete: 0.95, stone: 0.9, tile: 0.9, brick: 0.8, metal: 0.95, plaster: 0.85,
  wood: 0.5, crate: 0.45, flat: 0.4,
  sand: 0.15, grass: 0.15, glow: 0.8,
};

const DIRS: [number, number, number][] = Array.from({ length: RAYS }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / RAYS;
  const r = Math.sqrt(1 - y * y);
  const a = i * 2.39996323;
  return [r * Math.cos(a), y, r * Math.sin(a)];
});

type P3 = { x: number; y: number; z: number };
let ray: RAPIER.Ray;
/** Inside solid geometry? (a ray from inside a solid hits at distance 0) */
function solidAt(world: RAPIER.World, p: P3): boolean {
  ray.origin = p;
  ray.dir = { x: 0, y: 1, z: 0 };
  const hit = world.castRay(ray, 0.001, true);
  return !!hit && hit.timeOfImpact <= 0.0001;
}

/** What it sounds like at p, as it is stored: wet, decay, boost, hard, all 0..1. */
function listen(world: RAPIER.World, hardOf: Map<number, number>, p: P3): [number, number, number, number] {
  ray.origin = p;
  let hits = 0, dist = 0, hard = 0;
  let zenHit = 0, zenAll = 0, sideHit = 0, sideAll = 0;
  for (const d of DIRS) {
    ray.dir = { x: d[0], y: d[1], z: d[2] };
    const h = world.castRay(ray, REACH, true);
    // The sky straight above (within ~37° of vertical) decides indoors vs outdoors: a roof blocks all of it,
    // the walls of an alley or a trench only the rays leaning into them. Walls at head height: the slap.
    if (d[1] > ZENITH) zenAll++;
    else if (d[1] >= 0 && d[1] < 0.3) sideAll++;
    if (!h) continue;
    if (d[1] > ZENITH) zenHit++;
    else if (d[1] >= 0 && d[1] < 0.3 && h.timeOfImpact < 15) sideHit++;
    hits++;
    dist += h.timeOfImpact;
    hard += hardOf.get(h.collider.handle) ?? 0.5;
  }
  const mean = hits ? dist / hits : REACH;
  const hd = hits ? hard / hits : 0.3;
  // Room-ness: only when the zenith is (almost) fully covered. An alley between tall walls still sees the sky
  // straight up, so it stays outdoors (owner: "narrow alleys of Saffron are getting reverb").
  const zen = zenAll ? zenHit / zenAll : 0;
  const enc = smoothstep(ROOM_FROM, ROOM_FULL, zen);
  const side = sideAll ? sideHit / sideAll : 0;
  // Outdoors, walls nearby only give a short, quiet slap (a courtyard, an alley, a trench).
  const slapWet = SLAP_WET * side * (0.4 + 0.6 * hd);
  const wet = Math.min(1, 0.04 + enc ** 1.2 * (0.3 + 0.7 * hd) + slapWet * (1 - enc));
  // Fully enclosed spaces ring on even when small (a tunnel's flutter between close walls): enc³ term
  const decay = Math.min(ACOUSTIC_DECAY_MAX, (0.3 + 0.12 * side) * (1 - enc) + enc * (0.3 + mean * (0.06 + 0.26 * hd) + enc * enc * 0.45));
  const boost = Math.min(ACOUSTIC_BOOST_MAX, enc * enc * Math.max(0, 1 - mean / 10) * ACOUSTIC_BOOST_MAX);
  return [wet, decay / ACOUSTIC_DECAY_MAX, boost / ACOUSTIC_BOOST_MAX, hd];
}

function bake(id: string, map: MapDef) {
  const t0 = Date.now();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const hardOf = new Map<number, number>();
  for (const b of map.blocks as Block[]) {
    if (b.noCollide) continue;
    const c = world.createCollider(
      RAPIER.ColliderDesc.cuboid(b.s[0] / 2, b.s[1] / 2, b.s[2] / 2).setTranslation(b.p[0], b.p[1], b.p[2]).setRotation(blockQuat(b)),
      body,
    );
    // Hidden blocks are the colliders under model props (crates, logs, barrels): medium.
    hardOf.set(c.handle, b.hidden ? 0.45 : HARD[b.surface] ?? 0.5);
  }
  world.step();

  // Grid over the map (+ a margin), from below the deepest floor to above the roofs
  let ylo = Infinity, yhi = -Infinity;
  for (const b of map.blocks) {
    ylo = Math.min(ylo, b.p[1] - b.s[1] / 2);
    yhi = Math.max(yhi, b.p[1] + b.s[1] / 2);
  }
  const origin: [number, number, number] = [-map.size[0] / 2 - 2, Math.max(ylo, -8) + 0.5, -map.size[1] / 2 - 2];
  const n: [number, number, number] = [
    Math.ceil((map.size[0] + 4) / STEP_XZ) + 1,
    Math.ceil((Math.min(yhi, 14) + 2 - origin[1]) / STEP_Y) + 1,
    Math.ceil((map.size[1] + 4) / STEP_XZ) + 1,
  ];
  const count = n[0] * n[1] * n[2];
  const vals = new Float32Array(count * 4);
  const valid = new Uint8Array(count);
  let free = 0;
  for (let iy = 0; iy < n[1]; iy++)
    for (let iz = 0; iz < n[2]; iz++)
      for (let ix = 0; ix < n[0]; ix++) {
        const i = (iy * n[2] + iz) * n[0] + ix;
        const p = { x: origin[0] + ix * STEP_XZ, y: origin[1] + iy * STEP_Y, z: origin[2] + iz * STEP_XZ };
        // Inside solid geometry? (a ray from inside a solid hits at distance 0)
        if (solidAt(world, p)) continue;
        free++;
        vals.set(listen(world, hardOf, p), i * 4);
        valid[i] = 1;
      }
  // Points inside solids take the average of their valid neighbours (so interpolation never pulls in garbage).
  for (let pass = 0; pass < 6; pass++) {
    const next = valid.slice();
    for (let iy = 0; iy < n[1]; iy++)
      for (let iz = 0; iz < n[2]; iz++)
        for (let ix = 0; ix < n[0]; ix++) {
          const i = (iy * n[2] + iz) * n[0] + ix;
          if (valid[i]) continue;
          const acc = [0, 0, 0, 0];
          let c = 0;
          for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
            const x = ix + dx!, y = iy + dy!, z = iz + dz!;
            if (x < 0 || y < 0 || z < 0 || x >= n[0] || y >= n[1] || z >= n[2]) continue;
            const j = (y * n[2] + z) * n[0] + x;
            if (!valid[j]) continue;
            for (let k = 0; k < 4; k++) acc[k]! += vals[j * 4 + k]!;
            c++;
          }
          if (!c) continue;
          vals.set(acc.map((v) => v / c), i * 4);
          next[i] = 1;
        }
    valid.set(next);
  }
  const bytes = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    if (!valid[i]) {
      bytes.set([Math.round(0.05 * 255), Math.round((0.35 / ACOUSTIC_DECAY_MAX) * 255), 0, 77], i * 4); // open air
      continue;
    }
    for (let k = 0; k < 4; k++) bytes[i * 4 + k] = Math.round(255 * Math.max(0, Math.min(1, vals[i * 4 + k]!)));
  }
  const head: AcousticsHeader = { signature: acousticsSignature(map), origin, step: [STEP_XZ, STEP_Y, STEP_XZ], n };
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(resolve(OUT_DIR, `${id}.sound.json`), JSON.stringify(head));
  // Stored gzipped (a quarter of the size; the client unpacks it, whatever the server does): docs/design/LOADING.md.
  writeFileSync(resolve(OUT_DIR, `${id}.sound.bin`), gzipSync(bytes, { level: 9 }));
  console.log(`${id}: ${n.join('×')} points (${free} in free space), ${(bytes.length / 1024).toFixed(0)} KB, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  world.free();
}

await RAPIER.init();
ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
const only = process.argv.slice(2);
for (const m of MAPS) if (!only.length || only.includes(m.id)) bake(m.id, m.def);
