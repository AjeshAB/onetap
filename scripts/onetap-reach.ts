/**
 * Where One Tap's high jumps get you that ordinary ones don't: rooftops, and holes in the map.
 *   npx tsx scripts/onetap-reach.ts [map=saffron] [--bare]      (--bare: without the map's oneTapWalls)
 * Every place you can stand, on a grid, flooded from the spawns by walking and jumping, once with each gravity. Generous on purpose:
 * a jump counts if its arc (or straight up, then over) is clear for a thin body, off a slide too. Prints what only high jumps reach.
 *   OUT     outside the ground people normally walk on
 *   EDGE    a hop off it into nothing: you'd fall out of the map
 *   HIDDEN  under 5% of that ground sees somebody standing there
 *   TRAP    you get in and not out again
 * Exit code 1 if there is any of these.
 */
import { MOVE, ONETAP, PLAYER, RAPIER, createMapWorld, initPhysics, mapById, oneTapMap } from '@blockops/shared';

const args = process.argv.slice(2), bare = args.includes('--bare'), id = args.find((a) => !a.startsWith('-')) ?? 'saffron';
await initPhysics();
const def = mapById(id).def, map = bare ? def : oneTapMap(def), world = createMapWorld(map);
const CELL = 0.5, STEP = 0.45, SPEED = MOVE.slide.maxSpeed, V = MOVE.jumpVelocity, AROUND = 10;
const blocked = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
  const dx = bx - ax, dy = by - ay, dz = bz - az, d = Math.hypot(dx, dy, dz);
  return d > 1e-3 && !!world.castRay(new RAPIER.Ray({ x: ax, y: ay, z: az }, { x: dx / d, y: dy / d, z: dz / d }), d, true);
};

// Every place to stand: the tops of things, with room for somebody crouching
let X0 = Infinity, X1 = -Infinity, Z0 = Infinity, Z1 = -Infinity;
for (const s of [...def.spawns, ...(def.ffa ?? [])]) (X0 = Math.min(X0, s.p[0])), (X1 = Math.max(X1, s.p[0])), (Z0 = Math.min(Z0, s.p[2])), (Z1 = Math.max(Z1, s.p[2]));
X0 = Math.min(X0, -def.size[0] / 2) - AROUND; X1 = Math.max(X1, def.size[0] / 2) + AROUND; Z0 = Math.min(Z0, -def.size[1] / 2) - AROUND; Z1 = Math.max(Z1, def.size[1] / 2) + AROUND;
const W = Math.ceil((X1 - X0) / CELL), D = Math.ceil((Z1 - Z0) / CELL);
const nothing = new Uint8Array(W * D);
interface Spot { x: number; y: number; z: number; i: number; k: number; patch: number }
const cells: Spot[][] = Array.from({ length: W * D }, () => []), spots: Spot[] = [];
const room = new RAPIER.Capsule((PLAYER.crouchHeight - 0.4) / 2, 0.2), NOROT = { x: 0, y: 0, z: 0, w: 1 };
for (let i = 0; i < W; i++) for (let k = 0; k < D; k++) {
  const x = X0 + (i + 0.5) * CELL, z = Z0 + (k + 0.5) * CELL, tops: number[] = [];
  world.intersectionsWithRay(new RAPIER.Ray({ x, y: 60, z }, { x: 0, y: -1, z: 0 }), 85, true, (h) => (h.normal.y > 0.7 && tops.push(60 - h.timeOfImpact), true));
  if (!tops.length) nothing[i * D + k] = 1;
  for (const y of tops.sort((a, b) => a - b)) {
    const list = cells[i * D + k]!;
    if (list.length && y - list[list.length - 1]!.y < 0.05) continue;
    if (world.intersectionWithShape({ x, y: y + 0.06 + PLAYER.crouchHeight / 2, z }, NOROT, room)) continue;
    const s: Spot = { x, y, z, i, k, patch: -1 };
    list.push(s);
    spots.push(s);
  }
}
// Patches: what you can walk across
const patches: Spot[][] = [];
for (const s of spots) {
  if (s.patch >= 0) continue;
  const p: Spot[] = [s], n = patches.push(p) - 1;
  s.patch = n;
  for (let q = 0; q < p.length; q++) {
    const a = p[q]!;
    for (const [di, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const i = a.i + di, k = a.k + dk;
      if (i < 0 || k < 0 || i >= W || k >= D) continue;
      for (const b of cells[i * D + k]!) if (b.patch < 0 && Math.abs(b.y - a.y) <= STEP && !blocked(a.x, Math.max(a.y, b.y) + 0.55, a.z, b.x, Math.max(a.y, b.y) + 0.55, b.z)) (b.patch = n), p.push(b);
    }
  }
}

/** Does one jump get you from a to b? Dropping down is a jump too. */
function jumps(a: Spot, b: Spot, g: number, top: number): boolean {
  const h = b.y - a.y;
  if (h > top) return false;
  const gap = Math.max(0, Math.hypot(b.x - a.x, b.z - a.z) - PLAYER.radius), t = (V + Math.sqrt(Math.max(0, V * V - 2 * g * h))) / g;
  if (gap > SPEED * t) return false;
  const arc = (lift: number) => {
    let px = a.x, py = a.y + lift, pz = a.z;
    for (let n = 1; n <= 8; n++) {
      const u = n / 8, s = u * t, x = a.x + (b.x - a.x) * u, y = Math.max(n === 8 ? b.y : -Infinity, a.y + V * s - (g / 2) * s * s) + lift, z = a.z + (b.z - a.z) * u;
      if (blocked(px, py, pz, x, y, z)) return false;
      (px = x), (py = y), (pz = z);
    }
    return true;
  };
  if (arc(0.4) && arc(1.1)) return true;
  const up = a.y + top;
  return gap < 3 && !blocked(a.x, a.y + 0.3, a.z, a.x, up + 1.1, a.z) && [0.15, 1.1].every((l) => !blocked(a.x, up + l, a.z, b.x, up + l, b.z)) && !blocked(b.x, up + 0.15, b.z, b.x, b.y + 0.1, b.z);
}
/** The patches you get to from the spawns. */
function flood(g: number, top: number): Set<number> {
  const got = new Set<number>(), queue: number[] = [];
  const add = (p: number) => { if (!got.has(p)) got.add(p), queue.push(p); };
  for (const s of [...def.spawns, ...(def.ffa ?? [])]) {
    const list = cells[Math.floor((s.p[0] - X0) / CELL) * D + Math.floor((s.p[2] - Z0) / CELL)]!;
    const near = list.reduce<Spot | null>((m, c) => (!m || Math.abs(c.y - s.p[1]) < Math.abs(m.y - s.p[1]) ? c : m), null);
    if (near && Math.abs(near.y - s.p[1]) < 1) add(near.patch);
  }
  while (queue.length) {
    const from = patches[queue.pop()!]!;
    for (const a of from) {
      // (only from a patch's edge: inside it there's nowhere new to go that its edge doesn't get to, but up)
      const R = Math.ceil((SPEED * 2 * V) / g / CELL);
      const edge = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([di, dk]) => !cells[(a.i + di!) * D + a.k + dk!]?.some((c) => c.patch === a.patch));
      const r = edge ? R : 3;
      for (let i = Math.max(0, a.i - r); i <= Math.min(W - 1, a.i + r); i++) for (let k = Math.max(0, a.k - r); k <= Math.min(D - 1, a.k + r); k++) for (const b of cells[i * D + k]!) if (!got.has(b.patch) && jumps(a, b, g, top)) add(b.patch);
    }
  }
  return got;
}
const t0 = performance.now(), usual = flood(MOVE.gravity, 1.18), high = flood(ONETAP.gravity, 2.36);
const ground = spots.filter((s) => usual.has(s.patch));
const gx0 = Math.min(...ground.map((s) => s.x)) - 1, gx1 = Math.max(...ground.map((s) => s.x)) + 1, gz0 = Math.min(...ground.map((s) => s.z)) - 1, gz1 = Math.max(...ground.map((s) => s.z)) + 1;
const eyes = ground.filter((_, n) => n % Math.max(1, Math.floor(ground.length / 400)) === 0);
console.log(`${def.name}${bare ? ' (bare)' : ''}: ${spots.length} places to stand in ${patches.length} patches; ${usual.size} reached as usual, ${high.size} with high jumps (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
console.log(`usual ground: x ${gx0.toFixed(1)}..${gx1.toFixed(1)}, z ${gz0.toFixed(1)}..${gz1.toFixed(1)}`);
/** From these places, those where a step or a jump of up to 4 m gets you over nothing at all. */
const edges = (list: Spot[], top: number) => list.filter((s) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([di, dk]) => {
  for (let n = 1; n <= 8; n++) {
    const i = s.i + di! * n, k = s.k + dk! * n;
    if (i >= 0 && k >= 0 && i < W && k < D && !nothing[i * D + k]) continue;
    const x = s.x + di! * n * CELL, z = s.z + dk! * n * CELL;
    return [0.4, top + 0.2].some((l) => !blocked(s.x, s.y + 0.4, s.z, s.x, s.y + l, s.z) && !blocked(s.x, s.y + l, s.z, x, s.y + l, z));
  }
  return false;
}));
const was = edges(ground, 1.18).length;
if (was) console.log(`(${was} places at an edge as it is, without high jumps)`);
let bad = 0;
const off = edges(spots.filter((s) => high.has(s.patch)), 2.36).filter((s) => !usual.has(s.patch) || !was);
if (off.length) {
  bad++;
  console.log(`EDGE    ${String(off.length).padStart(5)} spots  ${(['x', 'y', 'z'] as const).map((c) => `${c} ${Math.min(...off.map((s) => s[c])).toFixed(1)}..${Math.max(...off.map((s) => s[c])).toFixed(1)}`).join(', ')}`);
}
for (const n of [...high].filter((p) => !usual.has(p)).sort((a, b) => patches[b]!.length - patches[a]!.length)) {
  const p = patches[n]!, out = p.filter((s) => s.x < gx0 || s.x > gx1 || s.z < gz0 || s.z > gz1).length;
  let best = 0;
  for (let q = 0; q < p.length; q += Math.max(1, Math.floor(p.length / 12))) {
    const s = p[q]!;
    best = Math.max(best, eyes.filter((e) => !blocked(e.x, e.y + PLAYER.standEye, e.z, s.x, s.y + 1.3, s.z)).length / eyes.length);
  }
  const box = (['x', 'y', 'z'] as const).map((c) => `${c} ${Math.min(...p.map((s) => s[c])).toFixed(1)}..${Math.max(...p.map((s) => s[c])).toFixed(1)}`).join(', ');
  const why = out ? 'OUT' : best < 0.05 ? 'HIDDEN' : '';
  if (why) bad++;
  console.log(`${why.padEnd(7)} ${String(p.length).padStart(5)} spots  ${box}  seen by ${(best * 100).toFixed(0)}%`);
}
// Places a high jump gets you into and none gets you out of
const home = new Set(usual), up = [...high].filter((p) => !usual.has(p)), Rout = Math.ceil((SPEED * 2 * V) / ONETAP.gravity / CELL);
/** Just walking off the edge (under a low ceiling there's no jumping). */
const walksOff = (a: Spot, b: Spot) => b.y < a.y && Math.hypot(b.x - a.x, b.z - a.z) < 1.6 && [0.3, 1.1].every((l) => !blocked(a.x, a.y + l, a.z, b.x, a.y + l, b.z)) && !blocked(b.x, a.y + 0.3, b.z, b.x, b.y + 0.1, b.z);
const leaves = (p: number) => patches[p]!.some((a) => {
  for (let i = Math.max(0, a.i - Rout); i <= Math.min(W - 1, a.i + Rout); i++) for (let k = Math.max(0, a.k - Rout); k <= Math.min(D - 1, a.k + Rout); k++) for (const b of cells[i * D + k]!) if (home.has(b.patch) && (walksOff(a, b) || jumps(a, b, ONETAP.gravity, 2.36))) return true;
  return false;
});
for (let more = true; more; ) {
  more = false;
  for (const p of up) if (!home.has(p) && leaves(p)) home.add(p), (more = true);
}
for (const n of up) if (!home.has(n)) bad++, console.log(`TRAP    ${String(patches[n]!.length).padStart(5)} spots  at ${patches[n]![0]!.x.toFixed(1)}, ${patches[n]![0]!.y.toFixed(1)}, ${patches[n]![0]!.z.toFixed(1)}`);
console.log(bad ? `${bad} to close` : 'nothing to close');
process.exit(bad ? 1 : 0);
