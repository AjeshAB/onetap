/**
 * How a map plays, in numbers, so layouts can be compared (docs/design/MAP_AFTERHOURS.md).
 *   npx tsx scripts/map-metrics.ts saffron afterhours [path/to/map.ts ...]
 *
 * Measured on every spot a player can walk to (the bots' nav grid, main component):
 *   area      walkable floor (m²)
 *   width     the narrowest way through each spot (wall to wall at chest height): median, and the share under 3 m
 *   openness  mean distance to a wall all round: median
 *   ceiling   median height above the floor (open sky counts as 12 m), and the share under 3.5 m
 *   exposure  floor that can see each spot, standing eye to eye (m²): median and 95th percentile
 *   sightline the longest line from each spot: median, 95th percentile, map maximum
 *   to centre sprint time from each team's spawns to the middle of the map
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MAPS, MOVE, RAPIER, createMapWorld, initPhysics, navFor, type MapDef } from '@blockops/shared';

await initPhysics();
const rows: Record<string, string>[] = [];
const q = (a: number[], p: number) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))]! : NaN;

for (const arg of process.argv.slice(2)) {
  let map: MapDef | undefined = MAPS.find((m) => m.id === arg)?.def;
  if (!map) {
    const mod = await import(pathToFileURL(resolve(arg)).href) as Record<string, unknown>;
    map = Object.values(mod).find((v): v is MapDef => !!v && typeof v === 'object' && 'blocks' in v && 'spawns' in v);
  }
  if (!map) throw new Error('no map ' + arg);
  const world = createMapWorld(map);
  const nav = navFor(map, world);
  const main = nav.comp[nav.nearest(...map.spawns[0]!.p)]!;
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
  const cast = (x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number) => {
    ray.origin.x = x; ray.origin.y = y; ray.origin.z = z;
    ray.dir.x = dx; ray.dir.y = dy; ray.dir.z = dz;
    const h = world.castRay(ray, max, true);
    return h ? h.timeOfImpact : max;
  };
  const nodes: number[] = [];
  for (let k = 0; k < nav.count; k++) if (nav.comp[k] === main) nodes.push(k);
  const N = 16, FAR = 120;
  const width: number[] = [], open: number[] = [], ceil: number[] = [], line: number[] = [], expo: number[] = [];
  nodes.forEach((k, i) => {
    if (i % 2) return;
    const x = nav.px[k]!, y = nav.py[k]!, z = nav.pz[k]!;
    const d: number[] = [];
    for (let a = 0; a < N; a++) {
      const t = (a / N) * Math.PI * 2;
      d.push(cast(x, y + 1.3, z, Math.cos(t), 0, Math.sin(t), 30));
    }
    let w = Infinity;
    for (let a = 0; a < N / 2; a++) w = Math.min(w, d[a]! + d[a + N / 2]!);
    width.push(w);
    open.push(d.reduce((s, v) => s + v, 0) / N);
    ceil.push(cast(x, y + 1, z, 0, 1, 0, 11) + 1);
  });
  // Eye to eye between a sample of spots and a grid of the rest
  const from = nodes.filter((_, i) => i % 23 === 0), to = nodes.filter((_, i) => i % 5 === 0);
  let worst = { d: 0, a: '', b: '' };
  for (const a of from) {
    const x = nav.px[a]!, y = nav.py[a]! + 1.62, z = nav.pz[a]!;
    let seen = 0, far = 0;
    for (const b of to) {
      const dx = nav.px[b]! - x, dy = nav.py[b]! + 1.62 - y, dz = nav.pz[b]! - z;
      const l = Math.hypot(dx, dy, dz);
      if (l < 0.3) continue;
      if (cast(x, y, z, dx / l, dy / l, dz / l, Math.min(l, FAR)) < l - 1e-3) continue;
      seen++;
      if (l > far) far = l;
      if (l > worst.d) worst = { d: l, a: `${x.toFixed(0)},${z.toFixed(0)}`, b: `${nav.px[b]!.toFixed(0)},${nav.pz[b]!.toFixed(0)}` };
    }
    expo.push(seen * 5 * 0.25);
    line.push(far);
  }
  for (const a of [width, open, ceil, line, expo]) a.sort((p, r) => p - r);
  const share = (a: number[], v: number) => `${Math.round((a.filter((k) => k < v).length / a.length) * 100)}%`;
  const centre = nav.nearest(0, 0, 3);
  const time = (team: number) => {
    const ts = map!.spawns.filter((s) => s.team === team).map((s) => {
      const p = nav.findPath(nav.nearest(...s.p), centre, 400000);
      if (!p) return NaN;
      let d = 0;
      for (let i = 1; i < p.length; i++) d += Math.hypot(nav.px[p[i]!]! - nav.px[p[i - 1]!]!, nav.py[p[i]!]! - nav.py[p[i - 1]!]!, nav.pz[p[i]!]! - nav.pz[p[i - 1]!]!);
      return d / MOVE.sprintSpeed;
    });
    return ts.reduce((s, v) => s + v, 0) / ts.length;
  };
  rows.push({
    map: arg.split(/[\\/]/).pop()!,
    blocks: String(map.blocks.length),
    'area m²': (nodes.length * 0.25).toFixed(0),
    'width med': q(width, 0.5).toFixed(1), 'width<3': share(width, 3), 'open med': q(open, 0.5).toFixed(1),
    'ceil med': q(ceil, 0.5).toFixed(1), 'ceil<3.5': share(ceil, 3.5),
    'expo med': q(expo, 0.5).toFixed(0), 'expo p95': q(expo, 0.95).toFixed(0),
    'line med': q(line, 0.5).toFixed(0), 'line p95': q(line, 0.95).toFixed(0), 'line max': `${worst.d.toFixed(0)} (${worst.a} > ${worst.b})`,
    'to centre s': `${time(1).toFixed(1)} / ${time(0).toFixed(1)}`,
  });
}
const cols = Object.keys(rows[0]!);
const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => r[c]!.length)));
console.log(cols.map((c, i) => c.padEnd(w[i]!)).join('  '));
for (const r of rows) console.log(cols.map((c, i) => r[c]!.padEnd(w[i]!)).join('  '));
