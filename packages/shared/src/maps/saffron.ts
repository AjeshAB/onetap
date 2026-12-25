import { skyWalls } from '../map.ts';
import type { Block, LightDef, MapDef, PropDef, SpawnPoint, Surface, WaterDef } from '../map.ts';

/**
 * "Saffron" — an original three-lane market-town map, 84 × 72 m.
 *
 *   West  = CANAL     sunken canal, knee-deep in water, 44 m sightline, footbridge in the middle (long range)
 *   Mid   = BAZAAR    roofed market street between two arches, plaza + fountain at each end (mid range)
 *   East  = WORKSHOPS two-floor building with a balcony over a broken-up alley (close range)
 *
 * The map is mirrored north/south (z → −z) so both teams get the same ground.
 * The north half carries teal accents and the south half orange ones, so players
 * can tell at a glance whose side they are on.
 *
 * Axes: +X east, +Z south, +Y up. Ground is y = 0, the canal bed is y = −2.4.
 * Fly around or walk it on its own at /mapview.html on the dev server.
 *
 * Look: flat toon colours. Buildings and ground are blocks; palms, boats, barrels, boxes and stalls are
 * Kenney models (Pirate Kit + Survival Kit, CC0) sitting on `hidden` collider blocks.
 */
const C = {
  sand: 0xd9c08c,
  paving: 0xcdbf9d,
  pavingDark: 0xb9aa88,
  stone: 0xaaa28f,
  stoneDark: 0x8d8676,
  canalBed: 0x8f948c,
  plaster: 0xe9e0ca,
  plasterWarm: 0xe2cfa6,
  plasterDark: 0xc7b995,
  ochre: 0xd9a441,
  terracotta: 0xb8664c,
  trim: 0x9a8a6a,
  wood: 0x7a5536,
  woodLight: 0xa87c4f,
  crate: 0xc08a4e,
  window: 0x3b4a57,
  leaf: 0x5f9a4a,
  white: 0xf3eee0,
  /** North-side accent. The mirror swaps it for `orange` on the south side. */
  teal: 0x2f9a93,
  orange: 0xe8842c,
};

type V3 = [number, number, number];
interface Opt {
  noCollide?: boolean;
  /** Collider only, not drawn (the shape under a model prop). */
  hidden?: boolean;
  r?: V3;
  /** You can see its underside although it is below street level (the bake skips those otherwise). */
  under?: boolean;
}

const blocks: Block[] = [];

/** The texture a block gets, worked out from what it is (its authoring surface + colour). */
function surfaceFor(surface: Surface, color: number): Surface {
  if (color === C.wood || color === C.woodLight) return 'wood';
  if (color === C.sand) return 'sand';
  if (color === C.trim) return 'flat'; // roof caps and wall copings
  if (surface === 'grass' || surface === 'metal') return 'flat'; // cloth, panels, rails
  if (surface === 'tile') return 'stone';
  if (surface === 'concrete') return color === C.canalBed ? 'concrete' : 'plaster';
  return surface;
}

/** Axis-aligned box from its extents. */
function ext(
  x0: number, x1: number, y0: number, y1: number, z0: number, z1: number,
  surface: Surface, color: number, opt: Opt = {},
) {
  const b: Block = {
    p: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2],
    s: [Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)],
    surface: surfaceFor(surface, color),
    color,
  };
  if (opt.r) b.r = opt.r;
  if (opt.noCollide) b.noCollide = true;
  if (opt.hidden) b.hidden = true;
  if (opt.under) b.buried = 0;
  blocks.push(b);
}

const props: PropDef[] = [];
const lights: LightDef[] = [];
/** Model prop with its base at (x, y, z). Visual only. */
function prop(model: string, x: number, y: number, z: number, yaw = 0, scale = 1) {
  props.push({ model, p: [x, y, z], yaw, scale });
}
/** Stable pseudo-random 0..1 from a position, so props vary without changing between builds. */
const rand = (x: number, z: number) => {
  const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

/** Box from centre + size (for rotated pieces). */
function box(p: V3, s: V3, surface: Surface, color: number, opt: Opt = {}) {
  const b: Block = { p, s, surface: surfaceFor(surface, color), color };
  if (opt.r) b.r = opt.r;
  if (opt.noCollide) b.noCollide = true;
  blocks.push(b);
}

/** Runs `fn` (which authors the NORTH half) and adds a z-mirrored copy with orange accents. */
function mirrored(fn: () => void) {
  const start = blocks.length;
  const pStart = props.length;
  const lStart = lights.length;
  fn();
  const end = blocks.length;
  const pEnd = props.length;
  const lEnd = lights.length;
  for (let i = lStart; i < lEnd; i++) {
    const l = lights[i]!;
    lights.push({ ...l, p: [l.p[0], l.p[1], -l.p[2]] });
  }
  for (let i = pStart; i < pEnd; i++) {
    const p = props[i]!;
    props.push({ model: p.model, p: [p.p[0], p.p[1], -p.p[2]], yaw: 180 - (p.yaw ?? 0), scale: p.scale ?? 1 });
  }
  for (let i = start; i < end; i++) {
    const b = blocks[i]!;
    const m: Block = {
      p: [b.p[0], b.p[1], -b.p[2]],
      s: b.s,
      surface: b.surface,
      color: b.color === C.teal ? C.orange : b.color,
    };
    if (b.r) m.r = [-b.r[0], -b.r[1], b.r[2]];
    if (b.noCollide) m.noCollide = true;
    if (b.hidden) m.hidden = true;
    blocks.push(m);
  }
}

interface Gap {
  /** Range along the wall. */
  a: number;
  b: number;
  /** Opening bottom / top, relative to the wall base. Defaults: 0 and full height. */
  lo?: number;
  hi?: number;
}

/**
 * A wall with door / window openings.
 * axis 'x' = runs along X at z = `fixed`; axis 'z' = runs along Z at x = `fixed`.
 */
function wall(
  axis: 'x' | 'z', fixed: number, from: number, to: number, y0: number, h: number, t: number,
  surface: Surface, color: number, gaps: Gap[] = [],
) {
  const seg = (a: number, b: number, lo: number, hi: number) => {
    if (b - a < 1e-3 || hi - lo < 1e-3) return;
    if (axis === 'x') ext(a, b, y0 + lo, y0 + hi, fixed - t / 2, fixed + t / 2, surface, color);
    else ext(fixed - t / 2, fixed + t / 2, y0 + lo, y0 + hi, a, b, surface, color);
  };
  let cur = from;
  for (const g of [...gaps].sort((p, q) => p.a - q.a)) {
    seg(cur, g.a, 0, h);
    seg(g.a, g.b, 0, g.lo ?? 0);
    seg(g.a, g.b, g.hi ?? h, h);
    cur = g.b;
  }
  seg(cur, to, 0, h);
}

/** Solid building volume with a darker roof cap. */
function building(x0: number, x1: number, z0: number, z1: number, h: number, color: number) {
  ext(x0, x1, 0, h, z0, z1, 'concrete', color);
  ext(x0 - 0.15, x1 + 0.15, h, h + 0.3, z0 - 0.15, z1 + 0.15, 'concrete', C.trim);
}

/** Flat visual-only panel on a wall facing ±X (`side` = which way it sticks out). */
function decalX(x: number, side: 1 | -1, z0: number, z1: number, y0: number, y1: number, color: number) {
  ext(x, x + side * 0.07, y0, y1, z0, z1, 'grass', color, { noCollide: true });
}
/** Flat visual-only panel on a wall facing ±Z. */
function decalZ(z: number, side: 1 | -1, x0: number, x1: number, y0: number, y1: number, color: number) {
  ext(x0, x1, y0, y1, z, z + side * 0.07, 'grass', color, { noCollide: true });
}

/** Cardboard box (Kenney) on a cube collider. */
function crate(x: number, z: number, size = 1, stack = 1, y = 0) {
  for (let i = 0; i < stack; i++) {
    ext(x - size / 2, x + size / 2, y + i * size, y + (i + 1) * size, z - size / 2, z + size / 2, 'crate', C.crate, { hidden: true });
    prop('survival/box', x, y + i * size, z, Math.floor(rand(x + i, z) * 4) * 90, size / 0.255);
  }
}

/** Oil drum (Kenney). `open` picks the open-topped one. */
function barrel(x: number, z: number, open = false, y = 0) {
  ext(x - 0.35, x + 0.35, y, y + 1.0, z - 0.35, z + 0.35, 'metal', C.terracotta, { hidden: true });
  prop(open ? 'survival/barrel-open' : 'survival/barrel', x, y, z, rand(x, z) * 360, 2.95);
}

const PALMS = ['pirate/palm-straight', 'pirate/palm-bend', 'pirate/palm-detailed-straight', 'pirate/palm-detailed-bend'];
/** Palm (Kenney) with a solid trunk. */
function palm(x: number, z: number, h = 4.2) {
  ext(x - 0.2, x + 0.2, 0, h * 0.8, z - 0.2, z + 0.2, 'tile', C.wood, { hidden: true });
  const straight = rand(z, x) < 0.6;
  const detailed = rand(x, z) < 0.5;
  prop(PALMS[(straight ? 0 : 1) + (detailed ? 2 : 0)]!, x, 0, z, rand(x + 1, z) * 360, h / 4.2);
}

/** Market stall: solid counter under a Kenney frame. `canvas` = yellow cloth roof, otherwise planks. */
function stall(x: number, z: number, alongZ: boolean, canvas: boolean) {
  const hx = alongZ ? 0.5 : 1.3;
  const hz = alongZ ? 1.3 : 0.5;
  ext(x - hx, x + hx, 0, 1.0, z - hz, z + hz, 'tile', C.woodLight);
  if (canvas) prop('survival/structure-canvas', x, 0, z, alongZ ? 0 : 90, 5.6);
  else prop('pirate/structure', x, 0, z, alongZ ? 0 : 90, 1.15);
  prop('pirate/crate-bottles', x + (alongZ ? 0 : 0.6), 1.0, z + (alongZ ? 0.6 : 0), alongZ ? 90 : 0, 0.5);
  prop('survival/bucket', x - (alongZ ? 0 : 0.7), 1.0, z - (alongZ ? 0.7 : 0), 0, 2.4);
}

const LAMP_WARM = 0xffb25a;
// Kenney Graveyard Kit models (CC0). `lightY` = height of the flame above the model's base.
const LAMP_POST = { model: 'lamps/lightpost-single', scale: 2.4, lightY: 2.35, arm: 0.62 };
const LANTERN = { model: 'lamps/lantern-candle', scale: 1.6, lightY: 0.32 };
/**
 * Street lamp on a post (Kenney). Lit only at night: throws a warm pool about 9 m across.
 * `yaw` turns the arm; the light sits at the lantern.
 */
function lampPost(x: number, z: number, yaw = 0) {
  ext(x - 0.12, x + 0.12, 0, 2.6, z - 0.12, z + 0.12, 'tile', C.wood, { hidden: true });
  prop(LAMP_POST.model, x, 0, z, yaw, LAMP_POST.scale);
  // The lantern hangs from the end of the arm (the model's +Z), a little below the top.
  const a = (yaw * Math.PI) / 180;
  lights.push({ p: [x + Math.sin(a) * LAMP_POST.arm, LAMP_POST.lightY, z + Math.cos(a) * LAMP_POST.arm], color: LAMP_WARM, intensity: 6, range: 11 });
}
/** Small lantern at a point (on a wall, a counter, hanging from a beam). A tighter, dimmer pool than a post. */
function lantern(x: number, y: number, z: number, intensity = 3.2, range = 8) {
  prop(LANTERN.model, x, y, z, rand(x, z) * 360, LANTERN.scale);
  lights.push({ p: [x, y + LANTERN.lightY, z], color: LAMP_WARM, intensity, range });
}

// ───────────────────────────── Ground ─────────────────────────────
ext(-42, -38, -3, 0, -36, 36, 'tile', C.stone); // west quay
ext(-30, -26, -3, 0, -22, 22, 'tile', C.stone); // east quay
ext(-38, -30, -3.4, -2.4, -22, 22, 'concrete', C.canalBed); // canal bed
ext(-26, 42, -3, 0, -36, 36, 'grass', C.sand); // town
ext(-8, 8, 0, 0.03, -12, 12, 'tile', C.pavingDark, { noCollide: true }); // bazaar floor

mirrored(() => {
  ext(-38, -26, -3, 0, -36, -22, 'grass', C.sand); // canal end cap
  // Ramp from the street down into the canal (2.4 m over 7 m ≈ 19°)
  box([-34, -1.389, -18.5], [8, 0.4, 7.42], 'tile', C.stoneDark, { r: [18.92, 0, 0] });
  ext(-8, 8, 0, 0.03, -22, -12, 'tile', C.paving, { noCollide: true }); // plaza paving
});

// ─────────────────────────── Perimeter ────────────────────────────
ext(-43, -42, 0, 7, -37, 37, 'concrete', C.plasterDark); // west wall
mirrored(() => {
  ext(-42, 43, 0, 7, -37, -36, 'concrete', C.plasterDark); // north wall
  building(-42, -20, -36, -27.6, 7.5, C.plaster); // NW corner block
  building(20, 42, -36, -27.6, 6.5, C.ochre); // NE corner block
  building(36, 42, -27.6, -9, 7, C.plaster); // east facade
  // Spawn yard wall with three exits
  wall('x', -27.3, -20, 20, 0, 3.4, 0.6, 'brick', C.terracotta, [
    { a: -17, b: -13 },
    { a: -2.5, b: 2.5 },
    { a: 13, b: 17 },
  ]);
  ext(-20.2, 20.2, 3.4, 3.6, -27.7, -26.9, 'concrete', C.trim);
  // Team banners on the yard wall
  for (const x of [-8, 8]) decalZ(-27.0, 1, x - 1.2, x + 1.2, 1.2, 2.8, C.teal);
});
building(36, 42, -9, 9, 8.2, C.terracotta); // east facade, centre

// ─────────────────────── West: canal lane ─────────────────────────
/** The north boat; the south one is its mirror image. */
const BOAT = { x: -35.7, z: -12.5, yaw: 8, scale: 1.5 };
// Footbridge (deck flush with the quays) + pier
ext(-38, -30, -0.3, 0, -2, 2, 'tile', C.stoneDark, { under: true });
ext(-38, -30, 0, 1.0, -2, -1.75, 'tile', C.stone);
ext(-38, -30, 0, 1.0, 1.75, 2, 'tile', C.stone);
ext(-34.5, -33.5, -2.4, -0.3, -2, 2, 'tile', C.stone);

mirrored(() => {
  // Steps from the canal bed up to the east quay
  for (let k = 1; k <= 6; k++)
    ext(-31.5, -30, -2.4, -2.4 + 0.4 * k, -8 - 0.5 * k, -8 - 0.5 * (k - 1), 'tile', C.stoneDark);
  // Moored boat = cover in the canal
  ext(-36.6, -34.8, -2.4, -1.45, -14.6, -10.4, 'tile', C.wood, { hidden: true });
  prop('pirate/boat-row-large', BOAT.x, -2.4, BOAT.z, BOAT.yaw, BOAT.scale);
  // Rock pile by the canal wall
  ext(-31.9, -30.3, -2.4, -1.1, -14.4, -12.8, 'tile', C.stone, { hidden: true });
  prop('pirate/rocks-sand-b', -31.1, -2.4, -13.6, 40, 0.45);
  crate(-32, -4.5, 1.1, 1, -2.4);
  // Quay cover
  crate(-40.6, -11, 1.2);
  crate(-40.7, -9.7, 1);
  barrel(-38.5, -17);
  barrel(-27, -19.5, true);
  barrel(-27.1, -18.6);
});

// ───────────────── Blocks between canal and bazaar ────────────────
mirrored(() => {
  building(-26, -18, -22, -4, 7, C.plaster); // A1
  building(-15, -8, -22, -4, 5.6, C.ochre); // A2 (back alley x −18…−15 between them)
  // A1 west face (canal side)
  for (const z of [-19, -15, -11, -7]) decalX(-26, -1, z - 0.6, z + 0.6, 3.6, 5.0, C.window);
  decalX(-26, -1, -13.6, -12.4, 0, 2.2, C.wood);
  // North faces (street side)
  for (const x of [-24, -20]) decalZ(-22, -1, x - 0.6, x + 0.6, 3.6, 5.0, C.window);
  for (const x of [-13, -10]) decalZ(-22, -1, x - 0.6, x + 0.6, 2.8, 4.1, C.window);
  decalZ(-22, -1, -12.1, -10.9, 0, 2.2, C.wood);
  // A2 east face (plaza side) + awning
  for (const z of [-19.5, -15.5]) decalX(-8, 1, z - 0.6, z + 0.6, 2.8, 4.1, C.window);
  box([-7.3, 2.55, -17.5], [1.6, 0.08, 4.5], 'grass', C.teal, { noCollide: true, r: [0, 0, -14] });
  // South faces (connector side)
  decalZ(-4, 1, -23, -21.8, 0, 2.2, C.wood);
  for (const x of [-24.5, -19.5]) decalZ(-4, 1, x - 0.6, x + 0.6, 3.6, 5.0, C.window);
  decalZ(-4, 1, -12.2, -10.8, 2.8, 4.1, C.window);
  // Back-alley cover and street cover
  crate(-17.4, -12, 1.1);
  crate(-22, -24.8, 1.4);
  crate(-20.6, -24.6, 1, 2);
});
// West connector: planter with a palm on the centre line
ext(-18.5, -14.5, 0, 1.1, -1, 1, 'tile', C.stone);
ext(-18.2, -14.8, 1.1, 1.15, -0.7, 0.7, 'grass', C.leaf, { noCollide: true });
for (const x of [-17.8, -15.2]) prop('pirate/grass-plant', x, 1.12, 0, x * 40, 1.3);
palm(-16.5, 0, 4.6);

// ───────────────────────── Mid: bazaar ────────────────────────────
mirrored(() => {
  // Arch wall
  wall('x', -12, -8, 8, 0, 6, 0.8, 'concrete', C.plaster, [{ a: -2.75, b: 2.75, hi: 3.8 }]);
  ext(-8.1, 8.1, 6, 6.3, -12.55, -11.45, 'concrete', C.trim);
  decalZ(-12.4, -1, -2, 2, 4.2, 5.4, C.teal);
  // Stalls
  stall(-6.6, -8, true, true);
  stall(6.6, -6.2, true, false);
  barrel(3.6, -10.6, true);
  barrel(4.4, -10.8);
  crate(-4.6, -3.4, 1.1);
  // Fountain plaza
  ext(-2, 2, 0, 0.5, -19, -15, 'tile', C.stone);
  ext(-2, 2, 0.5, 0.85, -19, -18.6, 'tile', C.stone);
  ext(-2, 2, 0.5, 0.85, -15.4, -15, 'tile', C.stone);
  ext(-2, -1.6, 0.5, 0.85, -18.6, -15.4, 'tile', C.stone);
  ext(1.6, 2, 0.5, 0.85, -18.6, -15.4, 'tile', C.stone);
  ext(-0.4, 0.4, 0.5, 2.6, -17.4, -16.6, 'tile', C.stoneDark);
  ext(-0.9, 0.9, 2.6, 2.85, -17.9, -16.1, 'tile', C.stone);
  palm(-6.6, -20.4);
  palm(6.6, -20.4);
  crate(5.6, -14.2, 1.2);
  // Yard dressing
  palm(-18.6, -34.2, 4.8);
  palm(18.6, -34.2, 4.8);
  crate(-7, -34.6, 1.2);
  crate(7.4, -34.8, 1, 2);
});
// Roof beams + cloth strips over the market street
ext(-7.95, -7.65, 4.8, 5.0, -11.6, 11.6, 'tile', C.wood);
ext(7.65, 7.95, 4.8, 5.0, -11.6, 11.6, 'tile', C.wood);
[C.teal, C.white, C.ochre, C.ochre, C.white, C.orange].forEach((color, i) => {
  const z = -10 + i * 4;
  ext(-7.9, 7.9, 5.0, 5.08, z - 1.5, z + 1.5, 'grass', color);
});
// Centre cart: breaks the arch-to-arch line
ext(-1.6, 1.6, 0, 0.8, -1, 1, 'tile', C.wood);
crate(-1.0, 0, 1, 1, 0.8);
crate(0.1, 0, 1, 2, 0.8);
crate(1.1, 0.05, 0.9, 1, 0.8);

// ─────────────────────── East: workshops ──────────────────────────
mirrored(() => {
  const W = C.plasterWarm;
  // Outer walls (footprint x 8…28, z −22…−4, two 3.2 m floors)
  wall('x', -21.75, 8, 28, 0, 6.4, 0.5, 'concrete', W, [{ a: 11, b: 13.4, hi: 2.8 }]);
  wall('x', -4.25, 8, 28, 0, 6.4, 0.5, 'concrete', W, [
    { a: 12, b: 14.4, hi: 2.8 },
    { a: 20, b: 25, lo: 4.2, hi: 5.5 },
  ]);
  wall('z', 8.25, -21.5, -4.5, 0, 6.4, 0.5, 'concrete', W, [{ a: -18, b: -15.6, hi: 2.8 }]);
  wall('z', 27.75, -21.5, -4.5, 0, 3.2, 0.5, 'concrete', W, [{ a: -9, b: -6.6, hi: 2.8 }]);
  wall('z', 27.75, -21.5, -4.5, 3.2, 3.2, 0.5, 'concrete', W, [{ a: -15.2, b: -12.8, hi: 2.6 }]);
  // Partition: tall west hall | two-floor east side
  wall('z', 18, -21.5, -4.5, 0, 3.2, 0.5, 'concrete', C.plasterDark, [{ a: -8.5, b: -6.1, hi: 2.8 }]);
  wall('z', 18, -21.5, -4.5, 3.2, 3.2, 0.5, 'concrete', C.plasterDark, [
    { a: -17.4, b: -15.6, hi: 2.6 },
    { a: -13, b: -9, lo: 1.0, hi: 2.2 },
  ]);
  // Stairs in the hall (0.4 m steps) + landing at the upper door
  for (let k = 1; k <= 8; k++)
    ext(16.25, 17.75, 0, 0.4 * k, -11.5 - 0.5 * k, -11.5 - 0.5 * (k - 1), 'tile', C.woodLight);
  ext(16.25, 17.75, 0, 3.2, -17.5, -15.5, 'tile', C.woodLight);
  // Upper floor + roof
  ext(18.25, 27.5, 2.9, 3.2, -21.5, -4.5, 'tile', C.wood);
  ext(7.85, 28.15, 6.4, 6.7, -22.15, -3.85, 'concrete', C.trim);
  // Balcony over the alley
  ext(28, 30.25, 2.9, 3.2, -18, -10, 'tile', C.wood);
  ext(30.15, 30.25, 3.2, 4.2, -18, -10, 'metal', C.teal);
  ext(28, 30.25, 3.2, 4.2, -18, -17.9, 'metal', C.teal);
  ext(28, 30.25, 3.2, 4.2, -10.1, -10, 'metal', C.teal);
  ext(29.95, 30.25, 0, 2.9, -18, -17.7, 'tile', C.wood);
  ext(29.95, 30.25, 0, 2.9, -10.3, -10, 'tile', C.wood);
  // Inside cover
  crate(10.2, -7, 1.2);
  crate(11.4, -6.6, 1);
  crate(9.6, -20.4, 1.2, 2);
  crate(24, -14, 1.1);
  crate(22, -8, 1, 1, 3.2);
  crate(25.6, -19.6, 1.1, 1, 3.2);
  // Facade details
  for (const z of [-11, -7.5]) decalX(8, -1, z - 0.6, z + 0.6, 3.8, 5.1, C.window);
  box([7.3, 2.95, -16.8], [1.6, 0.08, 3.4], 'grass', C.teal, { noCollide: true, r: [0, 0, 14] });
  for (const x of [17, 21, 25]) decalZ(-22, -1, x - 0.6, x + 0.6, 3.8, 5.1, C.window);
  // East alley: cover + facade
  crate(34.6, -14, 1.2, 2);
  crate(33.4, -14.3, 1);
  barrel(35.4, -22.5);
  barrel(34.6, -22.8, true);
  for (const z of [-24, -20, -16, -12]) decalX(36, -1, z - 0.6, z + 0.6, 3.6, 5.0, C.window);
  decalX(36, -1, -18.6, -17.4, 0, 2.2, C.wood);
  // Corner-block faces on the street
  for (const x of [24, 28, 32]) decalZ(-27.6, 1, x - 0.6, x + 0.6, 3.4, 4.8, C.window);
  for (const x of [-38, -34, -30, -26]) decalZ(-27.6, 1, x - 0.6, x + 0.6, 3.8, 5.2, C.window);
});
// Gatehouse: narrows the alley at the halfway line so it isn't a second sniper lane
building(31.5, 36, -3, 3, 4.5, C.ochre);
decalX(31.5, -1, -0.6, 0.6, 2.4, 3.6, C.window);
// East connector: planter on the centre line
ext(16, 20, 0, 1.1, -1, 1, 'tile', C.stone);
ext(16.3, 19.7, 1.1, 1.15, -0.7, 0.7, 'grass', C.leaf, { noCollide: true });
for (const x of [16.7, 19.3]) prop('pirate/grass-plant', x, 1.12, 0, x * 40, 1.3);
palm(18, 0, 4.6);
for (const z of [-5, 5]) decalX(36, -1, z - 0.6, z + 0.6, 4.2, 5.6, C.window);

// ───────────────────────── Extra dressing ─────────────────────────
mirrored(() => {
  // Flags at the yard's side exits (cloth runs along the wall, clear of its coping)
  prop('pirate/flag-high', -11.8, 0, -28.4, 0, 1.3);
  prop('pirate/flag-high', 11.8, 0, -28.4, 180, 1.3);
  // Signposts where the links meet the lanes
  prop('survival/signpost', -24.8, 0, -3.4, 60, 4);
  prop('survival/signpost', 26.6, 0, -3.4, -60, 4);
  // Workshop: bench in the hall, chest upstairs
  ext(8.8, 10, 0, 1.15, -13.1, -11.9, 'tile', C.wood, { hidden: true });
  prop('survival/workbench', 9.4, 0, -12.5, 90, 4);
  ext(26.1, 27.1, 3.2, 4.0, -5.9, -4.9, 'tile', C.wood, { hidden: true });
  prop('pirate/chest', 26.6, 3.2, -5.4, 200, 0.72);
  // Loose bits
  prop('survival/bucket', 2.7, 0, -14.5, 0, 3);
  prop('survival/resource-planks', -5.4, 0, -10.4, 20, 3);
  prop('survival/resource-planks', 14.5, 0, -20.4, 75, 3);
  prop('pirate/platform-planks', 32.6, 0, -24.6, 15, 0.9);
  prop('pirate/grass-plant', -39.4, 0, -21.2, 0, 1.2);
  prop('pirate/grass-plant', 35.2, 0, -8.2, 70, 1.2);
});

// ───────────────────────── Lamps (night) ──────────────────────────
// Every lamp is fixed to something: posts stand against a wall with the arm reaching out over the path,
// lanterns sit on a surface. Deliberately sparse: the yards, the bazaar and a few corners are lit; the
// canal, the quays, the back alleys, the links and most of the workshops are left to the moon.
mirrored(() => {
  // Yard: either side of the centre gate, against the inside of the yard wall
  lampPost(-3.3, -27.95, 180);
  lampPost(3.3, -27.95, 180);
  // Fountain plaza: against the arch wall, beside the arch
  lampPost(-3.7, -12.75, 180);
  // Street above the canal ramp: on the corner of the block
  lampPost(-25.4, -22.35, 180);
  // Top of the east alley: against the east facade
  lampPost(35.65, -24, 270);
  // Stall counters
  lantern(-6.6, 1.0, -8.9);
  lantern(6.6, 1.0, -5.3);
  // Workshop hall: on the workbench
  lantern(9.4, 1.16, -12.5, 2.6, 7);
});
lantern(0.1, 2.8, 0, 4, 9); // on top of the crates on the bazaar's centre cart
lantern(-34, 1.0, -1.88, 3, 8); // on the bridge parapet
lantern(33.75, 4.8, 0, 3.2, 9); // on the gatehouse roof

// ───────────────────────────── Water ──────────────────────────────
// Looks and sounds only (docs/design/WATER.md): you walk on the canal bed and the fountain's floor as before.
const NS = (z0: number, z1: number, s: number): [number, number] => (s < 0 ? [z0, z1] : [-z1, -z0]);
/** Inside the boat's planks, [x, z] on the model: flat stern, straight sides, pointed bow. */
const HULL: [number, number][] = [[-0.51, -1.21], [0.51, -1.21], [0.51, 0.56], [0.24, 1.05], [0, 1.17], [-0.24, 1.05], [-0.51, 0.56]];
const hull = (s: number): [number, number][] => {
  const a = ((s < 0 ? BOAT.yaw : 180 - BOAT.yaw) * Math.PI) / 180, k = BOAT.scale;
  return HULL.map(([x, z]) => [BOAT.x + k * (x * Math.cos(a) + z * Math.sin(a)), -s * BOAT.z + k * (z * Math.cos(a) - x * Math.sin(a))]);
};
const waters = (canal: number, fountain: number): WaterDef[] => [
  {
    // Up to where it meets the ramps. Knee-deep: a crouching player's eyes are 1.05 m over the bed
    area: [-38, -30, -17, 17], y: -1.85, floor: -2.4, wind: 0.6, speed: 6, color: canal, clear: 1.7,
    solids: [
      [-34.5, -33.5, -2, 2], // the bridge's pier
      ...[-1, 1].flatMap((s): [number, number, number, number][] => [
        [-31.5, -30, ...NS(-11, -8.5, s)], // steps
        [-31.9, -30.3, ...NS(-14.4, -12.8, s)], // rocks
        [-32.55, -31.45, ...NS(-5.05, -3.95, s)], // crate
      ]),
    ],
    dry: [hull(-1), hull(1)],
  },
  ...[-1, 1].map((s): WaterDef => ({
    area: [-1.6, 1.6, ...NS(-18.6, -15.4, s)], y: 0.72, floor: 0.5, wind: 0.3, color: fountain, clear: 1.1, solids: [[-0.4, 0.4, ...NS(-17.4, -16.6, s)]],
  })),
];

// ───────────────────────────── Spawns ─────────────────────────────
const SPAWN_X = [-15, -9, -3, 3, 9, 15];
const north: SpawnPoint[] = SPAWN_X.map((x) => ({ p: [x, 0.05, -32], yaw: 180, team: 1 })); // Teal
const south: SpawnPoint[] = SPAWN_X.map((x) => ({ p: [x, 0.05, 32], yaw: 0, team: 0 })); // Orange

/** Callout names with their plan position [x, z]. */
export const SAFFRON_AREAS: { name: string; p: [number, number] }[] = [
  { name: 'North Yard', p: [0, -32] },
  { name: 'South Yard', p: [0, 32] },
  { name: 'Canal', p: [-34, 9] },
  { name: 'Bridge', p: [-34, 0] },
  { name: 'North Fountain', p: [0, -17] },
  { name: 'South Fountain', p: [0, 17] },
  { name: 'Bazaar', p: [0, 4] },
  { name: 'North Workshop', p: [18, -13] },
  { name: 'South Workshop', p: [18, 13] },
  { name: 'Alley', p: [32, 9] },
  { name: 'Gatehouse', p: [33.7, 0] },
  { name: 'West Link', p: [-21, 0] },
  { name: 'East Link', p: [23, 0] },
  { name: 'Back Alley N', p: [-16.5, -17] },
  { name: 'Back Alley S', p: [-16.5, 17] },
];

export const SAFFRON: MapDef = {
  name: 'Saffron',
  size: [86, 74],
  sky: { top: 0x3b82d9, horizon: 0xcfe4f5, bottom: 0xe9dcc0 },
  fog: { color: 0xdfe6e6, near: 60, far: 190 },
  sun: { dir: [-0.5, 1, 0.38], color: 0xfff0d2, intensity: 2.3 },
  ambient: { sky: 0xd6e8ff, ground: 0x9a8562, intensity: 1.35 },
  look: 'toon',
  lightmap: { file: 'saffron', density: 6 },
  lights,
  // Night: a blue crescent moon from the east, almost no fill light, lamps on.
  night: {
    lightmapFile: 'saffron-night',
    sky: { top: 0x02040b, horizon: 0x0a1226, bottom: 0x04060c },
    fog: { color: 0x050912, near: 22, far: 120 },
    sun: { dir: [0.55, 0.8, -0.35], color: 0x9fbcff, intensity: 0.4 },
    ambient: { sky: 0x34508a, ground: 0x0c1424, intensity: 0.45 },
    water: waters(0x0c2230, 0x16323c),
  },
  water: waters(0x4a9a98, 0x58b0b8),
  blocks,
  props,
  spawns: [...north, ...south],
  // One Tap: the quiet corners (scripts/ffa-spawns.ts)
  ffa: [
    { p: [-16.25, 0, -10.75], yaw: 173 },
    { p: [-16.25, 0, 10.75], yaw: 8 },
    { p: [26.25, 0, -20.25], yaw: 158 },
    { p: [26.25, 0, 20.25], yaw: 23 },
    { p: [34.75, 0, -4.25], yaw: 15 },
    { p: [9.75, 0, -10.75], yaw: -15 },
    { p: [9.75, 0, 10.75], yaw: -165 },
    { p: [23.75, 0, 5.75], yaw: 173 },
    { p: [-40.75, 0, -26.75], yaw: -112 },
    { p: [-40.75, 0, 26.75], yaw: -22 },
    { p: [34.75, 0, 11.75], yaw: 45 },
    { p: [22.25, 0, -7.25], yaw: -7 },
    { p: [-4.75, 0, -13.25], yaw: -22 },
    { p: [-4.75, 0, 13.25], yaw: -157 },
    { p: [-27.25, 0, -20.75], yaw: 158 },
    { p: [-27.25, 0, 20.75], yaw: 90 },
  ],
  oneTapWalls: skyWalls(-41.8, 35.8, -35.8, 35.8, 6, 30), // the roofs are yours, the top of the outer wall and what lies behind it is not
  targets: [
    { p: [3.5, 0, -20], yaw: 180 },
    { p: [-34, -2.4, 9], yaw: 0 },
    { p: [32, 0, 10], yaw: 0 },
    { p: [23, 3.2, -13], yaw: 90 },
  ],
};
