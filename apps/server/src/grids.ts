import { MAPS, createMapWorld, initPhysics, navFor, oneTapMap } from '@blockops/shared';

/**
 * The bots' grids of every map (nav/navFor.ts), all of them now: each takes up to a second, and made when the first room on a map
 * opens it would hold up every match on the server for as long.
 */
export async function buildGrids() {
  const t0 = performance.now();
  await initPhysics();
  for (const { def } of MAPS) navFor(oneTapMap(def), createMapWorld(oneTapMap(def)));
  console.log(`[blockops] grids of all maps made in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}
