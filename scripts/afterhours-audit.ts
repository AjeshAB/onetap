/**
 * Afterhours layout check (docs/design/MAP_AFTERHOURS.md). Rerun after every layout edit.
 *   npx tsx scripts/afterhours-audit.ts
 *
 * 1. Every key spot can be walked to from both spawns, and the sprint time to it (the map is mirrored, so the two
 *    teams match by construction; the times say where they meet).
 * 2. No walkable spot inside the club sees a spawn point.
 * 3. Angles: the separate places that can see each key spot, standing eye to eye. That's what you have to clear to
 *    hold it.
 */
import { AFTERHOURS as map, MOVE, RAPIER, createMapWorld, initPhysics, navFor } from '@blockops/shared';

await initPhysics();
const world = createMapWorld(map);
const nav = navFor(map, world);
const EYE = 1.62;
const main = nav.comp[nav.nearest(...map.spawns[0]!.p)]!;
const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
const sees = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
  const dx = bx - ax, dy = by - ay, dz = bz - az, d = Math.hypot(dx, dy, dz);
  ray.origin = { x: ax, y: ay, z: az };
  ray.dir = { x: dx / d, y: dy / d, z: dz / d };
  return !world.castRay(ray, d - 0.01, true);
};
let fail = 0;

const spots: { name: string; p: [number, number, number] }[] = [
  { name: 'Front Roof', p: [0, 0, -24] },
  { name: 'Terrace, front end of the deck', p: [-30, 0, -15] },
  { name: 'Terrace bar', p: [-35.5, 0, 0] },
  { name: 'Front Pool', p: [-34, -1.2, -10] },
  { name: 'Blue, half way', p: [-17.5, 0, -12] },
  { name: 'Violet, front side', p: [-17.6, 0, -2.6] },
  { name: 'Violet, terrace end', p: [-24, 0, 0] },
  { name: 'Front Lobby', p: [0, 0, -15] },
  { name: 'Main room, front', p: [0, 0, -11] },
  { name: 'Main room, dance floor west', p: [-5.5, -0.8, 0] },
  { name: 'DJ deck, front side', p: [0, 0.4, -1.2] },
  { name: 'VIP balcony', p: [10, 4, 0] },
  { name: 'VIP, front half', p: [18.5, 4, -5] },
  { name: 'Amber, foot of the stair', p: [13, 0, -18] },
  { name: 'Under the VIP, front', p: [17, 0, -5] },
  { name: 'Bar, middle', p: [25.2, 0, 0] },
  { name: 'Behind the bar', p: [28.3, 0, 0] },
];

console.log('Sprint time from spawn (s): the quickest spawn, team average');
for (const s of spots) {
  const goal = nav.nearest(...s.p);
  const row = [1, 0].map((team) => {
    const ts = map.spawns.filter((sp) => sp.team === team).map((sp) => {
      const path = nav.findPath(nav.nearest(...sp.p), goal, 400000);
      if (!path) { fail++; return NaN; }
      let d = 0;
      for (let i = 1; i < path.length; i++) d += Math.hypot(nav.px[path[i]!]! - nav.px[path[i - 1]!]!, nav.py[path[i]!]! - nav.py[path[i - 1]!]!, nav.pz[path[i]!]! - nav.pz[path[i - 1]!]!);
      return d / MOVE.sprintSpeed;
    });
    return `${Math.min(...ts).toFixed(1)} (${(ts.reduce((a, b) => a + b, 0) / ts.length).toFixed(1)})`;
  });
  console.log(`  ${s.name.padEnd(32)} front ${row[0]!.padEnd(11)} back ${row[1]}`);
}

const place = (x: number, y: number, z: number) => {
  const n = z < 0, az = Math.abs(z), side = n ? 'Front' : 'Back';
  if (az > 27.2) return `${side} Spawn`;
  if (az > 21) return `${side} Roof`;
  if (x < -27.9) return x < -32 && y < -0.3 ? `${side} Pool` : az < 3.5 && x < -32 ? 'Terrace bar' : 'Terrace deck';
  if (x < -11.5) return az < 4 ? 'Violet' : n ? 'Blue' : 'Green';
  if (x < 11.7) return az > 13 ? `${side} Lobby` : y > 3 ? 'VIP balcony' : Math.abs(x) < 2.7 && az < 3.2 ? 'DJ deck' : 'Main room';
  if (az > 11) return n ? 'Amber' : 'Red';
  return y > 3 ? 'VIP' : x < 20 ? 'Under the VIP' : 'Bar';
};

// Spawns: nothing inside the club, on the terrace or on the roof outside looks at one
{
  const bad = new Map<string, number>();
  let streetSees = 0;
  for (let k = 0; k < nav.count; k += 2) {
    if (nav.comp[k] !== main) continue;
    const x = nav.px[k]!, y = nav.py[k]!, z = nav.pz[k]!;
    if (Math.abs(z) > 27.2) continue;
    for (const sp of map.spawns) {
      if (!sees(x, y + EYE, z, sp.p[0], sp.p[1] + EYE, sp.p[2])) continue;
      const from = place(x, y, z);
      if (from.endsWith('Roof')) { streetSees++; continue; }
      const key = `${from} > spawn at x ${sp.p[0]}`;
      bad.set(key, (bad.get(key) ?? 0) + 1);
    }
  }
  console.log(`\nPlaces inside the club that see a spawn: ${bad.size}   (roof spots that do, spot × spawn: ${streetSees})`);
  for (const [k, n] of bad) console.log(`  ${k} (${n})`);
  if (bad.size) fail++;
}

console.log('\nAngles onto each spot (places that see it, m² of floor, distance):');
for (const s of spots) {
  const by = new Map<string, { n: number; lo: number; hi: number }>();
  const k0 = nav.nearest(...s.p);
  const x0 = nav.px[k0]!, y0 = nav.py[k0]!, z0 = nav.pz[k0]!;
  for (let k = 0; k < nav.count; k++) {
    if (nav.comp[k] !== main || k === k0) continue;
    const x = nav.px[k]!, y = nav.py[k]!, z = nav.pz[k]!;
    if (!sees(x0, y0 + EYE, z0, x, y + EYE, z)) continue;
    const d = Math.hypot(x - x0, z - z0), name = place(x, y, z);
    const e = by.get(name);
    if (!e) by.set(name, { n: 1, lo: d, hi: d });
    else { e.n++; e.lo = Math.min(e.lo, d); e.hi = Math.max(e.hi, d); }
  }
  const own = place(x0, y0, z0);
  const list = [...by].filter(([, e]) => e.n >= 6).sort((a, b) => b[1].n - a[1].n);
  console.log(`  ${s.name}: ${list.filter(([n]) => n !== own).length} other places`);
  console.log('      ' + list.map(([n, e]) => `${n === own ? '(own) ' : ''}${n} ${(e.n * 0.25).toFixed(0)} m² ${e.lo.toFixed(0)}-${e.hi.toFixed(0)} m`).join(' · '));
}
console.log(fail ? `\n${fail} problem(s)` : '\nPASS');
