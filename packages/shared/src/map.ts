import type { ClubSet } from './clubset.ts';

/** Surface texture styles. Each maps to one merged draw call on the client. */
export type Surface =
  | 'tile' | 'brick' | 'concrete' | 'crate' | 'metal' | 'grass'
  // Added for the toon look (the pixel look draws them with the nearest of the six above):
  | 'sand' | 'plaster' | 'stone' | 'wood' | 'flat'
  // Light panels: drawn at full colour whatever the light (never baked or shaded):
  | 'glow';

export interface Block {
  /** Centre position (m). */
  p: [number, number, number];
  /** Full size (m). */
  s: [number, number, number];
  /** Optional Euler rotation in degrees (XYZ order) — use for ramps. */
  r?: [number, number, number];
  surface: Surface;
  /** Hex tint, e.g. 0xd8c9a3. */
  color: number;
  /** Purely visual (no collider). */
  noCollide?: boolean;
  /** Collider only (not drawn): the shape under a model prop. */
  hidden?: boolean;
  /** An invisible wall in the open air: stops players, but the light bake looks straight through it. */
  noShade?: boolean;
  /** Stops people only: bullets go through (the invisible walls round a map). */
  peopleOnly?: boolean;
  /** A window pane: a collider the light and the eye go through, drawn as glass (set `hidden` and `noShade` too). */
  glass?: boolean;
  /** Steel, whatever `surface` it's drawn with: bullets and blades strike sparks off it. */
  steel?: boolean;
  /**
   * Faces that can never be seen (bit `1 << f`, faces in LM_FACES order: +X −X +Y −Y +Z −Z). They are not drawn and
   * get one lightmap texel. When set, it replaces the default guess (undersides at or below the ground are hidden).
   */
  buried?: number;
  /** A `glow` block that moves with the club's music, and what it lights with it: see BEAT. */
  beat?: BeatGroup;
}

/**
 * What a club's light strips and lamps follow (render/ClubShow.ts): 1 the rings over the floor (the kick),
 * 2 the bar (the bass, slowly), 3 the column (each kick runs up it). For the baked light, 3 counts as 1. Nothing else on
 * the map moves: the coloured corridor ceilings are callouts, they stay steady.
 */
export type BeatGroup = 1 | 2 | 3;

type P3 = [x: number, y: number, z: number];
/** A club's sound system and light show, all driven by the song that's on. */
export interface ClubDef {
  /** Its songs, and which one plays when. */
  set: ClubSet;
  /** The room the show plays in (inside faces). */
  room: [x0: number, x1: number, y0: number, y1: number, z0: number, z1: number];
  /**
   * Where the music comes from. `side`: which of the two moving sources it belongs to (0 = west, 1 = east). How it
   * reaches the rest of the map is baked: `npm run bake:music`.
   */
  speakers: { p: P3; side: 0 | 1; gain: number }[];
  /** Speaker cones that move with the kick: centre on the cabinet's face, the axis and way they look, radius. */
  woofers: { p: P3; axis: 0 | 2; out: 1 | -1; r: number }[];
  /** Equalizer screens on a wall facing `out` along Z: bars on both sides of the middle, |x| from x0 to x1. */
  screens: { z: number; out: 1 | -1; x0: number; x1: number; y0: number; y1: number }[];
  /** Moving spotlights and the places on the floor [x, z] each one goes round. */
  spots: { p: P3; to: [x: number, z: number][] }[];
  /** Lasers: `n` beams from one point, fanned `spread` degrees round `yaw` (0 = −Z) at `pitch`. Keep them overhead. */
  lasers: { p: P3; n: number; yaw: number; pitch: number; spread: number }[];
  /** Low fog on the floor inside `area` [x0, x1, z0, z1]. The floor is y = 0 but for these [y, x0, x1, z0, z1]. */
  fog: { area: [number, number, number, number]; floors: [y: number, x0: number, x1: number, z0: number, z1: number][] };
  /** Open air [x0, x1, z0, z1], three at most: who and what stands there keeps the city's light in a blackout. */
  open: [x0: number, x1: number, z0: number, z1: number][];
}

/** A decorative model. Visual only: give it a `hidden` block if it should block players and bullets. */
export interface PropDef {
  /** Path under /models/props/ without the extension, e.g. 'pirate/barrel'. */
  model: string;
  /** Position of the model's base (m). */
  p: [number, number, number];
  /** Degrees around +Y. */
  yaw?: number;
  scale?: number;
}

export interface SpawnPoint {
  p: [number, number, number];
  /** Degrees. 0 = facing -Z. */
  yaw: number;
  /** Team id (see TEAMS) this spawn belongs to. Omitted = anyone. */
  team?: number;
}

export interface TargetDef {
  p: [number, number, number];
  yaw: number;
  /** Optional strafe path: moves along local X by ±range metres. */
  strafe?: { range: number; speed: number };
}

export type TimeOfDay = 'day' | 'night';

/** A lamp: a fixed light that is baked into the lightmap. Only lit in times of day that say so. */
export interface LightDef {
  p: [number, number, number];
  color: number;
  /** Brightness 1 m away (same scale as the sun's light on a surface). */
  intensity: number;
  /** Metres at which it has faded to nothing. */
  range: number;
  /** Baked only: no glowing halo drawn at it and no live light for players and guns. */
  bakedOnly?: boolean;
  /** This lamp's light moves with the club's music (see BeatGroup). */
  beat?: BeatGroup;
}

/** The parts of a map that change with the time of day. */
export interface MapMood {
  sky: { top: number; horizon: number; bottom: number };
  fog: { color: number; near: number; far: number };
  /** The sun, or the moon at night. */
  sun: { dir: [number, number, number]; color: number; intensity: number };
  ambient: { sky: number; ground: number; intensity: number };
}

/** A night city round the map: scenery only, drawn unlit in a few draw calls. */
export interface CityDef {
  /** Street level (m). Below 0 the map stands on a hill, looking down on the roofs. */
  ground: number;
  /** Half size of the empty area round the map's centre (m) [x, z]. */
  clear: [number, number];
}

/**
 * Standing water: a pool, a canal, a flooded cellar (render/Water.ts). Looks only: players walk on the bottom under it and
 * bullets go through. It mirrors what stands round it, bends what is under it, and ripples where someone wades or a bullet
 * goes in.
 */
export interface WaterDef {
  /** The surface: [x0, x1, z0, z1] and its height when still. Maps with several: all at one height (one mirror serves them all). */
  area: [x0: number, x1: number, z0: number, z1: number];
  y: number;
  /** The bottom (m), for how deep it looks. */
  floor: number;
  /** What stands in it [x0, x1, z0, z1]: ripples bounce off. */
  solids?: [number, number, number, number][];
  /** Outlines ([x, z] all round) with no water inside: the hull of a boat. Ripples bounce off these too. */
  dry?: [x: number, z: number][][];
  /** Waves: 0 = a mirror, 0.35 = a sheltered pool, 1 = open water on a windy day. */
  wind: number;
  /** How fast the waves travel: 1 = a pool (about 0.15 m/s), 6 = a canal in a breeze. Higher waves want more. */
  speed?: number;
  /** The colour deep water turns to, and how far you can see through it (m). */
  color: number;
  clear: number;
}

export interface MapDef {
  name: string;
  size: [number, number];
  sky: { top: number; horizon: number; bottom: number };
  fog: { color: number; near: number; far: number };
  sun: { dir: [number, number, number]; color: number; intensity: number };
  ambient: { sky: number; ground: number; intensity: number };
  /** Scales `ambient` on other players only (not your gun, smoke or the baked map): readable people in a dark room. */
  playerLight?: number;
  /** 'pixel' (default) = textured pixel blocks. 'toon' = flat colours with banded shading, to sit with model props. */
  look?: 'pixel' | 'toon';
  /**
   * Baked lighting (see lightmap.ts + scripts/bake-lightmap.ts). `file` = name under /maps/, `density` = texels per metre.
   * The map is then drawn unlit × lightmap and the realtime sun shadow is switched off.
   */
  lightmap?: { file: string; density: number; /** Scales `ambient` in the bake only: a dark room whose players stay readable. */ ambient?: number };
  /** Lamps. Off by day; a time of day turns them on with `lampsOn` (see `night`). */
  lights?: LightDef[];
  /**
   * Night version of this map: its own sky, moon, ambient and baked lightmap, with the lamps lit.
   * Same blocks and props as the day map, so collision and layout are identical. Resolve with `mapAt()`.
   */
  night?: MapMood & { lightmapFile: string; water?: WaterDef[] };
  /**
   * Set by `mapAt()`: which time of day this resolved definition is, and whether its lamps are lit.
   * A map that is ALWAYS dark (Afterhours) sets `time: 'night', lampsOn: true` on itself and has no `night`.
   */
  time?: TimeOfDay;
  lampsOn?: boolean;
  /** Night sky without moon or stars. */
  overcast?: boolean;
  /** Draw and bake the blocks' outer surface instead of every box's sides: no flicker, seams or gaps where boxes meet (skin.ts). */
  seamless?: boolean;
  /** Pools and other standing water. */
  water?: WaterDef[];
  /** City skyline outside the map (render/City.ts). */
  city?: CityDef;
  /** A nightclub's music, speakers, lights and fog. */
  club?: ClubDef;
  /** The bots' nav grid leaves out the undersides of thin floors (maps with stacked storeys). See NavGrid. */
  navNoUndersides?: boolean;
  blocks: Block[];
  props?: PropDef[];
  spawns: SpawnPoint[];
  /** One Tap: everyone for themselves, so spread over the whole map. (`spawns`: practice, and the menu's camera.) */
  ffa?: SpawnPoint[];
  /** What keeps you in the map with One Tap's high jumps (oneTapMap; scripts/onetap-reach.ts finds the gaps). Not in the light bake. */
  oneTapWalls?: Block[];
  targets: TargetDef[];
}

/** Four invisible walls round a map, from y0 to y1, their inner sides at x0, x1, z0 and z1: they stop people, not bullets, light or the eye. */
export function skyWalls(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number): Block[] {
  const T = 1, y = (y0 + y1) / 2, h = y1 - y0, x = (x0 + x1) / 2, z = (z0 + z1) / 2;
  const at = (p: Block['p'], s: Block['s']): Block => ({ p, s, surface: 'flat', color: 0, hidden: true, noShade: true, peopleOnly: true });
  return [
    at([x0 - T / 2, y, z], [T, h, z1 - z0 + 2 * T]), at([x1 + T / 2, y, z], [T, h, z1 - z0 + 2 * T]),
    at([x, y, z0 - T / 2], [x1 - x0, h, T]), at([x, y, z1 + T / 2], [x1 - x0, h, T]),
  ];
}
