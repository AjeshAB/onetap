import type { HitZone } from './combat.ts';
import type { MapDef } from './map.ts';
import { DEFAULT_LOADOUT, MELEES, PRIMARIES, SECONDARIES, type GunDef, type LoadoutIds, type WeaponDef } from './weapons/defs.ts';

/**
 * One Tap (docs/design/GAME_MODES.md; owner, 2026-12-25). Everyone against everyone with snipers, sidearms and knives: one
 * good shot decides it, nobody reloads, and you jump high. The weapons' own numbers are in weapons/defs.ts.
 */
export const ONETAP = {
  /** Minutes. When they run out: most kills, then fewest deaths. */
  timeLimit: 10,
  killLimits: [20, 30, 40, 50] as readonly number[],
  killLimit: 30,
  /** m/s2 (MoveInput.gravity), half of MOVE.gravity: jumps go 2.4 m up and take 1.3 s. */
  gravity: 11,
  /** At least this wide a view (degrees, top to bottom), except through a scope. */
  fov: 105,
  /** From how far somebody counts as seeing a spawn (m): from anywhere, everybody has a sniper. */
  spawnSight: Infinity,
  maps: ['afterhours', 'saffron'] as readonly string[],
} as const;

const has = (list: readonly WeaponDef[], id: unknown): id is string => list.some((w) => w.id === id);

/** What somebody asked to carry, with the defaults for whatever isn't allowed. */
export function oneTapLoadout(ids: unknown): LoadoutIds {
  const [a, b, c] = Array.isArray(ids) ? (ids as unknown[]) : [];
  return [has(PRIMARIES, a) ? a : DEFAULT_LOADOUT[0], has(SECONDARIES, b) ? b : DEFAULT_LOADOUT[1], has(MELEES, c) ? c : DEFAULT_LOADOUT[2]];
}

/** Does this hit kill, whatever the room's health? A sniper anywhere, a sidearm in the head, a knife with a stab (from any side). */
export function oneTapKills(def: WeaponDef, zone: HitZone, stab: boolean): boolean {
  if (def.kind === 'melee') return stab;
  return def.class === 'sniper' || zone === 'head';
}

/** The gun with the game's word on what kills in one, for whatever shows its numbers. */
export const oneTapGun = (g: GunDef): GunDef => ({ ...g, oneHit: g.class === 'sniper' ? 'any' : 'head' });

/** Everyone for themselves: each player is a team of one. */
export const ffaTeam = (id: number) => 100 + id;

export const hasOneTap = (mapId: string) => ONETAP.maps.includes(mapId);

/** The map as One Tap plays it: with the walls that high jumps need. The server and the client both build their world from this. */
export function oneTapMap(def: MapDef): MapDef {
  if (!def.oneTapWalls?.length) return def;
  let m = walled.get(def);
  if (!m) walled.set(def, (m = { ...def, blocks: [...def.blocks, ...def.oneTapWalls] }));
  return m;
}
const walled = new WeakMap<MapDef, MapDef>(); // (one each: nav grids and worlds are kept by map)
