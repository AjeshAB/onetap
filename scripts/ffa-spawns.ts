/**
 * Picks spots for a map's `ffa` spawns: spread over the whole map, off the open floors, seen from as little of
 * it as possible, away from the team spawns. Prints them for the map's file.
 *   npx tsx scripts/ffa-spawns.ts [map=afterhours] [count=16] [metres from the team spawns=14]
 */
import { RAPIER, createMapWorld, initPhysics, mapById, navFor } from '@blockops/shared';

const map = mapById(process.argv[2] ?? 'afterhours').def;
const COUNT = Number(process.argv[3]) || 16, AWAY = Number(process.argv[4] ?? 14);
await initPhysics();
const world = createMapWorld(map), nav = navFor(map, world);
const EYE = 1.62, main = nav.comp[nav.nearest(...map.spawns[0]!.p)]!;
const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
/** How far you see from p in a direction (m). */
const reach = (p: number[], dx: number, dy: number, dz: number, max: number) => {
  ray.origin = { x: p[0]!, y: p[1]!, z: p[2]! };
  ray.dir = { x: dx, y: dy, z: dz };
  return world.castRay(ray, max, true)?.timeOfImpact ?? max;
};
const RAYS = 48, dirs = Array.from({ length: RAYS }, (_, i) => { const a = (i / RAYS) * Math.PI * 2; return [Math.sin(a), -Math.cos(a)] as const; });
const wet = (x: number, z: number, y: number) => (map.water ?? []).some((w) => x > w.area[0] && x < w.area[1] && z > w.area[2] && z < w.area[3] && y < w.y + 0.1);

const cells: { p: [number, number, number]; open: number; yaw: number }[] = [];
for (let i = 0; i < nav.px.length; i++) {
  if (nav.comp[i] !== main) continue;
  const p: [number, number, number] = [nav.px[i]!, nav.py[i]!, nav.pz[i]!];
  if (map.spawns.some((s) => Math.hypot(s.p[0] - p[0], s.p[2] - p[2]) < AWAY) || wet(p[0], p[2], p[1])) continue;
  cells.push({ p, open: 0, yaw: 0 });
}
for (let i = cells.length - 1; i >= 0; i--) {
    const c = cells[i]!, { p } = c;
    // Room to stand and turn, on flat ground
    if (dirs.some(([dx, dz]) => reach([p[0], p[1] + 0.5, p[2]], dx, 0, dz, 0.8) < 0.8) || dirs.some(([dx, dz], k) => k % 6 === 0 && Math.abs(reach([p[0] + dx * 0.6, p[1] + 1, p[2] + dz * 0.6], 0, -1, 0, 3) - 1) > 0.06)) { cells.splice(i, 1); continue; }
    // Overhead cover and headroom don't matter; what matters is how much of the map looks at you
    const far = dirs.map(([dx, dz]) => reach([p[0], p[1] + EYE, p[2]], dx, 0, dz, 40)), open = far.reduce((a, b) => a + b, 0) / RAYS;
    c.open = open;
    let best = 0, yaw = 0;
    for (let k = 0; k < RAYS; k++) {
      let s = 0;
      for (let j = -3; j <= 3; j++) s += Math.min(14, far[(k + j + RAYS) % RAYS]!);
      if (s > best) { best = s; yaw = -(k / RAYS) * 360; }
    }
    c.yaw = Math.round((((yaw % 360) + 540) % 360) - 180);
}
console.log(`${cells.length} cells to choose from`);
const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, (a[1]! - b[1]!) * 2, a[2]! - b[2]!);
const picks: typeof cells = [];
while (picks.length < COUNT) {
  let best: (typeof cells)[0] | null = null, bs = -Infinity;
  for (const c of cells) {
    const near = picks.length ? Math.min(...picks.map((q) => dist(q.p, c.p))) : 10;
    const s = Math.min(near, 16) - c.open * 0.8;
    if (near > 5 && s > bs) { bs = s; best = c; }
  }
  if (!best) break;
  picks.push(best);
}
for (const c of picks) console.log(`    { p: [${c.p.map((v) => Number(v.toFixed(2))).join(', ')}], yaw: ${c.yaw} }, // sees ${c.open.toFixed(1)} m on average`);
