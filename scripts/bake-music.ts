/**
 * Bake how a club's music travels through its map: `npm run bake:music` (docs/design/ACOUSTICS.md, "Club music").
 *
 * From every speaker in `map.club.speakers` the sound spreads through the open air of a half-metre grid, round corners
 * and through doorways, by the shortest way there is. Each point then knows how far the sound has come, how much it had
 * to turn on the way (each corner makes it quieter and duller) and where it comes from last: the speaker itself, or the
 * doorway it got in by. The bass also goes straight through walls.
 *
 * Output: apps/client/public/maps/<id>.music.json + .bin (gzipped; packages/shared/src/clubsound.ts).
 * Re-run after changing a club map's blocks or speakers.
 */
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import RAPIER from '@dimforge/rapier3d-compat';
import type { MapDef } from '../packages/shared/src/map.ts';
import { MAPS } from '../packages/shared/src/maps/index.ts';
import { blockQuat } from '../packages/shared/src/physics/world.ts';
import { CLUB_SOUND_STRIDE, clubSilence, clubSoundSignature, packCutoff, packLevel, sampleClubSound, type ClubSoundHeader } from '../packages/shared/src/clubsound.ts';

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/client/public/maps');
type V3 = [number, number, number];
const CELL = 0.5; // the grid the sound spreads through
const STEP: V3 = [1.25, 1.5, 1.25]; // the points that are kept
const NEAR = 4; // m: levels are measured from here
const FADE = 14; // dB per ten times the distance (20 = open air; a room gives some back)
const BEND_DB = 3.2; // lost per 90° of corner
const BEND_CUT = 0.42; // what's left of the treble cutoff per 90° of corner
const BASS_FADE = 9, BASS_BEND_DB = 0.8, BASS_WALL_DB = 6.5; // the bass hardly minds: per wall straight through

function bake(id: string, map: MapDef) {
  const club = map.club!, t0 = Date.now();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  for (const b of map.blocks) {
    if (b.noCollide || (b.noShade && !b.glass)) continue; // (invisible walls stop players, not sound)
    world.createCollider(RAPIER.ColliderDesc.cuboid(b.s[0] / 2, b.s[1] / 2, b.s[2] / 2).setTranslation(b.p[0], b.p[1], b.p[2]).setRotation(blockQuat(b)), body);
  }
  world.step();
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
  /** Distance to the first wall from a towards b, or Infinity if b is in sight. 0 = a is inside one. */
  const trace = (a: V3, b: V3): number => {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1e-6;
    ray.origin.x = a[0]; ray.origin.y = a[1]; ray.origin.z = a[2];
    ray.dir.x = (b[0] - a[0]) / d; ray.dir.y = (b[1] - a[1]) / d; ray.dir.z = (b[2] - a[2]) / d;
    return world.castRay(ray, d, true)?.timeOfImpact ?? Infinity;
  };
  const sees = (a: V3, b: V3) => trace(a, b) === Infinity;
  /** Walls crossed in a straight line. */
  const walls = (a: V3, b: V3): number => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), u: V3 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, (b[2] - a[2]) / L];
    let n = 0, was = false;
    for (let d = 0; d < L; d += 0.15) {
      const p: V3 = [a[0] + u[0] * d, a[1] + u[1] * d, a[2] + u[2] * d];
      const inside = trace(p, [p[0], p[1] + 0.001, p[2]]) === 0;
      if (inside && !was) n++;
      was = inside;
    }
    return n;
  };

  // ── The open air ──
  const lo: V3 = [-map.size[0] / 2 - 2, Math.min(0, ...club.fog.floors.map((f) => f[0])) + 0.02, -map.size[1] / 2 - 2];
  const hi: V3 = [-lo[0], 10, -lo[2]];
  const g = [0, 1, 2].map((a) => Math.ceil((hi[a]! - lo[a]!) / CELL)) as V3;
  const size = g[0] * g[1] * g[2];
  const at = (i: number): V3 => {
    const x = i % g[0], r = (i - x) / g[0], z = r % g[2], y = (r - z) / g[2];
    return [lo[0] + (x + 0.5) * CELL, lo[1] + (y + 0.5) * CELL, lo[2] + (z + 0.5) * CELL];
  };
  const free = new Uint8Array(size);
  for (let i = 0; i < size; i++) { const p = at(i); free[i] = trace(p, [p[0], p[1] + 0.001, p[2]]) === 0 ? 0 : 1; }
  const dirs: { d: number; o: number; v: V3 }[] = [];
  for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) for (let x = -1; x <= 1; x++) if (x || y || z) dirs.push({ d: Math.hypot(x, y, z) * CELL, o: (y * g[2] + z) * g[0] + x, v: [x, y, z] });
  // Which neighbours each cell is open to (26 bits)
  const open = new Uint32Array(size);
  for (let i = 0; i < size; i++) {
    if (!free[i]) continue;
    const x = i % g[0], r = (i - x) / g[0], z = r % g[2], y = (r - z) / g[2], p = at(i);
    dirs.forEach(({ o, v }, k) => {
      if (k < 13) return; // each pair once
      const a = x + v[0], b = y + v[1], c = z + v[2], j = i + o;
      if (a < 0 || b < 0 || c < 0 || a >= g[0] || b >= g[1] || c >= g[2] || !free[j] || !sees(p, at(j))) return;
      open[i]! |= 1 << k;
      open[j]! |= 1 << (25 - k);
    });
  }
  const cellAt = (p: V3) => {
    const c = [0, 1, 2].map((a) => Math.max(0, Math.min(g[a]! - 1, Math.floor((p[a]! - lo[a]!) / CELL))));
    return (c[1]! * g[2] + c[2]!) * g[0] + c[0]!;
  };
  /** The nearest open cell in sight of p, or −1. */
  const cellNear = (p: V3): number => {
    const c = cellAt(p);
    let best = -1, bd = Infinity;
    for (const o of [0, ...dirs.map((d) => d.o)]) {
      const i = c + o;
      if (i < 0 || i >= size || !free[i]) continue;
      const q = at(i), d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      if (d < bd && sees(p, q)) { bd = d; best = i; }
    }
    return best;
  };

  // ── The kept points, and where each one listens ──
  const origin: V3 = [lo[0], 0.1, lo[2]];
  const n: V3 = [Math.ceil((hi[0] - lo[0]) / STEP[0]) + 1, 6, Math.ceil((hi[2] - lo[2]) / STEP[2]) + 1];
  const count = n[0] * n[1] * n[2];
  const points = Array.from({ length: count }, (_, k): { p: V3; cell: number } => {
    const x = k % n[0], r = (k - x) / n[0], z = r % n[2], y = (r - z) / n[2];
    const p: V3 = [origin[0] + x * STEP[0], origin[1] + y * STEP[1], origin[2] + z * STEP[2]];
    return { p, cell: trace(p, [p[0], p[1] + 0.001, p[2]]) === 0 ? -1 : cellNear(p) };
  });
  const energy = [new Float64Array(count), new Float64Array(count)];
  const cut = [new Float64Array(count), new Float64Array(count)];
  const dir = [new Float64Array(count * 3), new Float64Array(count * 3)];
  const bass = new Float64Array(count);

  const dist = new Float64Array(size), from = new Int32Array(size);
  for (const sp of club.speakers) {
    // Shortest way from this speaker to everywhere (Dijkstra, buckets of 5 cm)
    const start = cellNear(sp.p);
    if (start < 0) throw new Error(`${id}: the speaker at ${sp.p} is inside a wall`);
    dist.fill(Infinity); from.fill(-1);
    dist[start] = 0;
    const buckets: number[][] = [[start]];
    for (let b = 0; b < buckets.length; b++) {
      const q = buckets[b];
      if (!q) continue;
      for (let h = 0; h < q.length; h++) {
        const i = q[h]!, di = dist[i]!;
        if (Math.floor(di / 0.05) !== b) continue;
        const m = open[i]!;
        for (let k = 0; k < 26; k++) {
          if (!((m >> k) & 1)) continue;
          const j = i + dirs[k]!.o, nd = di + dirs[k]!.d;
          if (nd >= dist[j]! - 1e-9) continue;
          dist[j] = nd; from[j] = i;
          (buckets[Math.floor(nd / 0.05)] ??= []).push(j);
        }
      }
    }
    const db0 = 20 * Math.log10(sp.gain);
    points.forEach(({ p, cell }, k) => {
      if (cell < 0) return;
      const add = (e: number) => { bass[k]! += e; };
      const L = Math.hypot(p[0] - sp.p[0], p[1] - sp.p[1], p[2] - sp.p[2]);
      let through = -Infinity;
      if (L > 0.1) through = db0 - BASS_FADE * Math.log10(Math.max(2, L) / NEAR) - BASS_WALL_DB * walls(p, sp.p);
      if (dist[cell] === Infinity) return add(10 ** (through / 10));
      // Pull the way there straight: from here to the farthest point of it in sight, and on from there
      const way: V3[] = [];
      for (let i = cell; i >= 0; i = from[i]!) way.push(at(i));
      way.push(sp.p);
      let a = p, i = 0, len = 0, turn = 0;
      let first: V3 | null = null, last: V3 | null = null;
      while (i < way.length - 1) {
        let j = way.length - 1;
        while (j > i + 1 && !sees(a, way[j]!)) j--;
        const b = way[j]!, l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1e-6;
        const u: V3 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l];
        if (last) turn += Math.acos(Math.max(-1, Math.min(1, u[0] * last[0] + u[1] * last[1] + u[2] * last[2])));
        first ??= u;
        last = u; len += l; a = b; i = j;
      }
      const corners = turn / (Math.PI / 2);
      const e = 10 ** ((db0 - FADE * Math.log10(Math.max(2, len) / NEAR) - BEND_DB * corners) / 10);
      energy[sp.side]![k]! += e;
      cut[sp.side]![k]! += e * Math.log(16000 * BEND_CUT ** corners);
      for (let c = 0; c < 3; c++) dir[sp.side]![k * 3 + c]! += e * first![c]!;
      add(10 ** (Math.max(through, db0 - BASS_FADE * Math.log10(Math.max(2, len) / NEAR) - BASS_BEND_DB * corners) / 10));
    });
  }

  // 0 dB = the loudest point anywhere
  const top = Math.max(...points.map((_, k) => energy[0]![k]! + energy[1]![k]!)), topBass = Math.max(...bass);
  const bytes = new Uint8Array(count * CLUB_SOUND_STRIDE);
  const done = new Uint8Array(count);
  points.forEach(({ cell }, k) => {
    if (cell < 0) return;
    done[k] = 1;
    for (const s of [0, 1]) {
      const e = energy[s]![k]!, o = k * CLUB_SOUND_STRIDE + s * 5;
      bytes[o] = e ? packLevel(10 * Math.log10(e / top)) : 0;
      // (in steps nobody can hear: the file packs to half the size)
      for (let c = 0; c < 3; c++) bytes[o + 1 + c] = Math.min(255, 8 * Math.round((127.5 / 8) * (1 + (e ? dir[s]![k * 3 + c]! / e : 0))));
      bytes[o + 4] = 4 * Math.floor(packCutoff(e ? Math.exp(cut[s]![k]! / e) : 0) / 4);
    }
    bytes[k * CLUB_SOUND_STRIDE + 10] = packLevel(10 * Math.log10(bass[k]! / topBass));
  });
  // Points inside walls take a neighbour's values
  for (let pass = 0; pass < 6; pass++) {
    const had = done.slice();
    for (let k = 0; k < count; k++) {
      if (had[k]) continue;
      const x = k % n[0], r = (k - x) / n[0], z = r % n[2], y = (r - z) / n[2];
      for (const [a, b, c] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]] as const) {
        const i = x + a, j = y + b, l = z + c, m = (j * n[2] + l) * n[0] + i;
        if (i < 0 || j < 0 || l < 0 || i >= n[0] || j >= n[1] || l >= n[2] || !had[m]) continue;
        bytes.copyWithin(k * CLUB_SOUND_STRIDE, m * CLUB_SOUND_STRIDE, (m + 1) * CLUB_SOUND_STRIDE);
        done[k] = 1;
        break;
      }
    }
  }
  const head: ClubSoundHeader = { signature: clubSoundSignature(map), origin, step: STEP, n };
  const packed = gzipSync(bytes, { level: 9 });
  writeFileSync(resolve(OUT_DIR, `${id}.music.json`), JSON.stringify(head));
  writeFileSync(resolve(OUT_DIR, `${id}.music.bin`), packed);
  console.log(`${id}: ${n.join('×')} points, ${(packed.length / 1024).toFixed(0)} KB, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  // What it comes to round the map
  const out = clubSilence(), db = (v: number) => (v ? (20 * Math.log10(v)).toFixed(0) : '-').padStart(4);
  for (const [name, p] of listen[id] ?? []) {
    sampleClubSound(head, bytes, ...p, out, (x, y, z) => sees(p, [x, y, z]));
    const side = out.sides.map((s) => `${db(s.level)} dB from (${[s.x, s.y, s.z].map((v) => v.toFixed(1)).join(', ')}) under ${(s.cutoff / 1000).toFixed(1)} kHz`);
    console.log(`  ${name.padEnd(22)} all ${db(Math.hypot(out.sides[0]!.level, out.sides[1]!.level))}  bass ${db(out.bass)}   west ${side[0]}   east ${side[1]}`);
  }
  world.free();
}

/** Places to print, per map (ear height). */
const listen: Record<string, [string, V3][]> = {
  afterhours: [
    ['floor, by the tower W', [-5.5, 1.6, 0]], ['floor, by the tower S', [0, 1.6, 6]], ['floor, corner', [9.5, 1.6, 9]], ['balcony/VIP', [16, 5.2, -5]],
    ['front lobby', [0, 1.6, -17]], ['bar', [25, 1.6, 4]], ['blue', [-17.6, 1.6, -12.5]], ['green', [-17.6, 1.6, 12.5]], ['violet', [-23, 1.6, 0]],
    ['amber', [17, 1.6, -16]], ['red', [17, 1.6, 16]], ['terrace', [-30, 1.6, 10]], ['front roof', [-4, 1.6, -24.3]], ['front spawn', [-7, 1.6, -32]], ['back spawn', [-7, 1.6, 32]],
  ],
};

await RAPIER.init();
const only = process.argv.slice(2);
for (const m of MAPS) if (m.def.club && (!only.length || only.includes(m.id))) bake(m.id, m.def);
