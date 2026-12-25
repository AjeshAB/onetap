import type { MapDef } from '../map.ts';
import type { RAPIER } from '../physics/world.ts';
import { NavGrid } from './NavGrid.ts';

const cache = new Map<MapDef, NavGrid>();
/** The nav grid for a map (built on first use; `world` must contain that map's colliders). */
export function navFor(map: MapDef, world: RAPIER.World): NavGrid {
  let nav = cache.get(map);
  if (!nav) {
    cache.set(map, (nav = new NavGrid(world, map)));
    console.log(`[bots] nav grid for ${map.name}: ${nav.count} nodes, ${nav.roam.length} reachable, ${nav.buildMs.toFixed(0)} ms`);
  }
  return nav;
}
