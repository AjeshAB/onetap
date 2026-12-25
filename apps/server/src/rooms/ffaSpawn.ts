import { STATIC_FILTER, RAPIER, type SpawnPoint, type Vec3 } from '@blockops/shared';

/**
 * Everyone for themselves: a spot nobody is looking at, with some room around it, and not always the same one. (The map's spots are in
 * its quiet corners already: scripts/ffa-spawns.ts.) `sight`: how far away (m) somebody still counts as seeing it.
 */
export function pickFfaSpawn(world: RAPIER.World, spots: readonly SpawnPoint[], others: readonly Readonly<Vec3>[], sight: number, rand: () => number = Math.random): SpawnPoint {
  let best = spots[0]!, bestScore = -Infinity;
  for (const sp of spots) {
    let near = 18, seen = 0;
    for (const f of others) {
      const d = Math.hypot(f.x - sp.p[0], f.y - sp.p[1], f.z - sp.p[2]);
      near = Math.min(near, d);
      if (d < sight && seesSpot(world, sp, f)) seen++;
    }
    const score = near - seen * 9 + rand() * 5;
    if (score > bestScore) (bestScore = score), (best = sp);
  }
  return best;
}

/** Is there nothing between somebody standing at `f` and the head of whoever spawns at `sp`? */
export function seesSpot(world: RAPIER.World, sp: SpawnPoint, f: Readonly<Vec3>): boolean {
  const dx = f.x - sp.p[0], dy = f.y - sp.p[1], dz = f.z - sp.p[2], d = Math.hypot(dx, dy, dz) || 1;
  return !world.castRay(new RAPIER.Ray({ x: sp.p[0], y: sp.p[1] + 1.5, z: sp.p[2] }, { x: dx / d, y: dy / d, z: dz / d }), d, true, undefined, STATIC_FILTER);
}
