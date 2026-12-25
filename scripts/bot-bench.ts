/**
 * Bot nav benchmark: nav grid build time and A* + smoothing cost per map.
 *   npx tsx scripts/bot-bench.ts
 */
import { MAPS, createMapWorld, initPhysics, navFor } from '@blockops/shared';

await initPhysics();
for (const { id, def } of MAPS) {
  const nav = navFor(def, createMapWorld(def));
  const find = (a: number, b: number) => { const p = nav.findPath(a, b); return p ? nav.smooth(p) : null; };
  let fail = 0, worst = 0, total = 0, legs = 0;
  const n = 300;
  for (let i = 0; i < n; i++) {
    const a = nav.randomRoamNode(), b = nav.randomRoamNode();
    const t0 = performance.now();
    const s = find(a, b);
    const dt = performance.now() - t0;
    total += dt; worst = Math.max(worst, dt);
    if (!s) fail++; else legs += s.length;
  }
  // Every spawn should reach every other spawn.
  let spawnFail = 0;
  for (const a of def.spawns) for (const b of def.spawns) if (!find(nav.nearest(...a.p), nav.nearest(...b.p))) spawnFail++;
  console.log(`${id}: build ${nav.buildMs.toFixed(0)} ms, ${nav.count} nodes (${nav.roam.length} in main area); path+smooth avg ${(total / n).toFixed(2)} ms, worst ${worst.toFixed(2)} ms, ${fail} failed, ${(legs / Math.max(1, n - fail)).toFixed(1)} legs avg; spawn pairs unreachable: ${spawnFail}`);
}
