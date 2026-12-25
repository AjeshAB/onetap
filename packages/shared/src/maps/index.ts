import type { MapDef, TimeOfDay } from '../map.ts';
import { AFTERHOURS } from './afterhours.ts';
import { SAFFRON } from './saffron.ts';

// Arena is no longer playable (owner, 2026-12-13); its definition stays for the dev tools' studio lighting.
export { ARENA } from './arena.ts';
export { SAFFRON, SAFFRON_AREAS } from './saffron.ts';
export { AFTERHOURS, AFTERHOURS_AREAS } from './afterhours.ts';

/** Every playable map. The id is what goes over the wire and into room options. */
export const MAPS: { id: string; def: MapDef }[] = [
  { id: 'saffron', def: SAFFRON },
  { id: 'afterhours', def: AFTERHOURS },
];
export const DEFAULT_MAP_ID = 'saffron';

/** Times of day a map can be played at. */
export function timesOf(map: MapDef): TimeOfDay[] {
  if (map.night) return ['day', 'night'];
  return [map.time ?? 'day']; // night-only maps (Afterhours) say so on themselves
}

const nights = new Map<MapDef, MapDef>();
/**
 * The map as it is at a time of day: same geometry, different sky / light / lightmap, lamps lit at night. Unknown values, or
 * ones the map doesn't have, fall back to the plain map. Results are cached, so identity is stable.
 */
export function mapAt(map: MapDef, time: unknown): MapDef {
  if (time !== 'night' || !map.night) return map;
  let hit = nights.get(map);
  if (!hit) {
    const { lightmapFile, ...mood } = map.night;
    hit = { ...map, ...mood, time: 'night', lampsOn: true };
    if (map.lightmap) hit.lightmap = { file: lightmapFile, density: map.lightmap.density };
    nights.set(map, hit);
  }
  return hit;
}

/** Map for an id from the network or a form; anything unknown falls back to the default. */
export function mapById(id: unknown): { id: string; def: MapDef } {
  return MAPS.find((m) => m.id === id) ?? MAPS.find((m) => m.id === DEFAULT_MAP_ID)!;
}
