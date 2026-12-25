import { skyWalls } from '../map.ts';
import type { BeatGroup, Block, ClubDef, LightDef, MapDef, PropDef, SpawnPoint, Surface, WaterDef } from '../map.ts';
import { AFTERHOURS_SET } from '../clubset.ts';

/**
 * "Afterhours": an original nightclub map on the roof of a high-rise, 77 × 73 m. The owner approved the
 * layout on 2026-12-22; the music, light show and fog are in (`club`, below). See docs/design/MAP_AFTERHOURS.md.
 *
 *   West  = TERRACE    open air, a 42 m deck beside two pools you can wade through, the terrace bar in the middle (long range)
 *   Mid   = MAIN ROOM  23 × 26 m, 9.8 m high, a sunken dance floor round the DJ island (mid range)
 *   East  = BAR        a tall bar room with the VIP floor over half of it, looking onto the dance floor (close range)
 *
 * Mirrored north/south (z → −z) like Saffron, so both teams get the same ground. Walls are grey: colour is light, and it
 * means WHERE YOU ARE. Each corridor has one ceiling colour, and every doorway into it is trimmed in that colour.
 *
 *   NW Blue · SW Green · W centre Violet · NE Amber · SE Red
 *
 * The rooms have no coloured ceiling. Something in them glows instead: the rings over the dance floor (pink), the back
 * bar (teal). White ceilings are only near the spawns: spawn rooms, the roof outside them, lobbies.
 *
 * `seamless`: the map is drawn from its outer surface (skin.ts). A block laid exactly flush with an EARLIER block's face
 * paints that part of it (`paint`, the light strips), so there are no 2 cm overlays. Check every edit with
 * `npx tsx scripts/map-seams.ts afterhours` (flicker, slits, leaks), then rebake.
 *
 * Dressing (owner: "check Saffron, it is toon shaded, simple look"): one plain shape, two or three flat colours. The walls
 * stay as they are. No cars or roads: we are 34 m up. A model fills exactly the box that stops bullets.
 *
 * Between the lanes is solid building, not more rooms: every space has two to four ways in and nothing else to check.
 *
 * Axes: +X east, +Z south, +Y up. Ground is y = 0, the dance floor −0.8, the pools −1.2 (their water −0.3), the VIP floor +4.
 * Walk it on its own at /mapview.html?map=afterhours on the dev server.
 */
const C = {
  wall: 0x8b8b93,
  wallDark: 0x66666e,
  room: 0x9a9aa2,
  floor: 0x77777e,
  deck: 0x86807a,
  dance: 0x55525e,
  step: 0xa6a6ad,
  cover: 0xb9b2a6,
  black: 0x2a2a30,
  roof: 0x4c4c53,
  // Corridor colours. The mirror swaps blue → green and amber → red.
  blue: 0x2e7dff,
  green: 0x27d07a,
  violet: 0x9a55ff,
  amber: 0xffa326,
  red: 0xff3d3d,
  // Spawn side: plain light
  white: 0xe9ecf4,
  dimWhite: 0xcfd3de,
  // Rooms: what glows in them
  pink: 0xff2f86,
  teal: 0x18bfc4,
  warm: 0xffd9b0,
  // Dark rooms
  club: 0x62626c,
  clubFloor: 0x4c4c55,
  ceiling: 0x26262c,
  cab: 0x3a3a42,
  locker: 0xb4b6bd,
  lockerDark: 0x5a5c63,
  // The pools: pale tiles, a light under water that stays paler than the bar's teal
  pool: 0xa6c3c8,
  poolLight: 0xc4eef2,
  edge: 0x43454c, // the strip along a step's edge
};
const MIRROR: Record<number, number> = { [C.blue]: C.green, [C.amber]: C.red };

type Rect = [x0: number, x1: number, z0: number, z1: number];
interface Opt {
  noCollide?: boolean;
  hidden?: boolean;
  noShade?: boolean;
  glass?: boolean;
  steel?: boolean;
  beat?: BeatGroup;
}

const blocks: Block[] = [];
const lights: LightDef[] = [];
const props: PropDef[] = [];

/** Axis-aligned box from its extents. */
function ext(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, surface: Surface, color: number, opt: Opt = {}) {
  if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3 || z1 - z0 < 1e-3) return;
  const b: Block = { p: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], s: [x1 - x0, y1 - y0, z1 - z0], surface, color };
  if (opt.noCollide) b.noCollide = true;
  if (opt.hidden) b.hidden = true;
  if (opt.noShade) b.noShade = true;
  if (opt.glass) b.glass = true;
  if (opt.steel) b.steel = true;
  if (opt.beat) b.beat = opt.beat;
  blocks.push(b);
}

/** Runs `fn` (which authors the NORTH half) and adds a z-mirrored copy with the south's corridor colours. */
function mirrored(fn: () => void) {
  const b0 = blocks.length, l0 = lights.length, w0 = woofers.length, p0 = props.length;
  fn();
  const b1 = blocks.length, l1 = lights.length, w1 = woofers.length, p1 = props.length;
  for (let i = b0; i < b1; i++) {
    const b = blocks[i]!;
    blocks.push({ ...b, p: [b.p[0], b.p[1], -b.p[2]], color: MIRROR[b.color] ?? b.color });
  }
  for (let i = l0; i < l1; i++) {
    const l = lights[i]!;
    lights.push({ ...l, p: [l.p[0], l.p[1], -l.p[2]], color: MIRROR[l.color] ?? l.color });
  }
  for (let i = w0; i < w1; i++) {
    const w = woofers[i]!;
    woofers.push({ ...w, p: [w.p[0], w.p[1], -w.p[2]], out: w.axis === 2 ? (-w.out as 1 | -1) : w.out });
  }
  for (let i = p0; i < p1; i++) {
    const q = props[i]!;
    props.push({ ...q, p: [q.p[0], q.p[1], -q.p[2]], yaw: 180 - (q.yaw ?? 0) });
  }
}

/** Horizontal slab with rectangular holes, swept into as few boxes as rows allow. */
function slab(r: Rect, y0: number, y1: number, holes: Rect[], surface: Surface, color: number, beat?: BeatGroup) {
  const cuts = (lo: number, hi: number, at: number[]) => [...new Set([lo, hi, ...at])].filter((v) => v >= lo && v <= hi).sort((a, b) => a - b);
  const xs = cuts(r[0], r[1], holes.flatMap((h) => [h[0], h[1]]));
  const zs = cuts(r[2], r[3], holes.flatMap((h) => [h[2], h[3]]));
  for (let j = 0; j + 1 < zs.length; j++) {
    const z = (zs[j]! + zs[j + 1]!) / 2;
    let start = -1;
    for (let i = 0; i < xs.length; i++) {
      const x = (xs[i]! + (xs[i + 1] ?? 0)) / 2;
      const solid = i + 1 < xs.length && !holes.some((h) => x > h[0] && x < h[1] && z > h[2] && z < h[3]);
      if (solid && start < 0) start = i;
      if (!solid && start >= 0) {
        ext(xs[start]!, xs[i]!, y0, y1, zs[j]!, zs[j + 1]!, surface, color, { beat });
        start = -1;
      }
    }
  }
}

/** An opening in a wall: along the wall from a to b, from height lo to hi. */
interface Gap { a: number; b: number; lo?: number; hi: number }
/** Wall with openings. axis 'x' runs along X with z from t0 to t1; 'z' runs along Z with x from t0 to t1. */
function wall(axis: 'x' | 'z', t0: number, t1: number, from: number, to: number, y0: number, y1: number, color: number, gaps: Gap[] = [], surface: Surface = 'concrete') {
  const box = (a: number, b: number, lo: number, hi: number) =>
    axis === 'x' ? ext(a, b, lo, hi, t0, t1, surface, color) : ext(t0, t1, lo, hi, a, b, surface, color);
  const cuts = [...new Set([from, to, ...gaps.flatMap((g) => [g.a, g.b])])].filter((c) => c >= from && c <= to).sort((p, q) => p - q);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i]!, b = cuts[i + 1]!, mid = (a + b) / 2;
    let y = y0;
    for (const g of gaps.filter((o) => o.a < mid && o.b > mid).sort((p, q) => (p.lo ?? 0) - (q.lo ?? 0))) {
      box(a, b, y, g.lo ?? y0);
      y = Math.max(y, g.hi);
    }
    box(a, b, y, y1);
  }
}

/** Solid building between the lanes. */
const solid = (r: Rect, h: number, color = C.wall) => ext(r[0], r[1], 0, h, r[2], r[3], 'concrete', color);

/** Floor finish, flush with the ground slab. */
const paint = (r: Rect, surface: Surface, color: number, y = 0) => ext(r[0], r[1], y - 0.02, y, r[2], r[3], surface, color, { noCollide: true });
/**
 * A line or patch of light. Flush with an earlier block's face it is painted on, proud of it it is a light bar. Keep every
 * side you can see at least 10 cm thick: thinner ones break up into dots far away (mapview.dots). `beat`: it moves with
 * the music.
 */
const strip = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: number, beat?: BeatGroup) => ext(x0, x1, y0, y1, z0, z1, 'glow', color, { noCollide: true, beat });
/** Every speaker cone on the map: they move with the kick, so the client draws them (render/ClubShow.ts), not the blocks. */
const woofers: ClubDef['woofers'] = [];
/**
 * Speaker cabinets on a wall that faces ±X or ±Z: `cols` × `rows` of them, each 6 cm proud with a gap round it and a
 * cone in it. `at` = the wall's face, `out` = which way it looks.
 */
function speakers(axis: 'x' | 'z', at: number, out: 1 | -1, a0: number, a1: number, y0: number, y1: number, cols: number, rows: number) {
  const w = (a1 - a0) / cols, h = (y1 - y0) / rows;
  const plate = (a: number, b: number, lo: number, hi: number, deep: number, color: number) => {
    const t0 = out > 0 ? at : at - deep, t1 = out > 0 ? at + deep : at;
    if (axis === 'x') ext(t0, t1, lo, hi, a, b, 'flat', color, { noCollide: true });
    else ext(a, b, lo, hi, t0, t1, 'flat', color, { noCollide: true });
  };
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const ca = a0 + (i + 0.5) * w, cy = y0 + (j + 0.5) * h, half = Math.min(w, h) / 2;
      plate(ca - w / 2 + 0.03, ca + w / 2 - 0.03, cy - h / 2 + 0.03, cy + h / 2 - 0.03, 0.06, C.cab);
      const face = at + out * 0.06, r = half * 0.8;
      woofers.push(axis === 'x' ? { p: [face, cy, ca], axis: 0, out, r } : { p: [ca, cy, face], axis: 2, out, r });
    }
}

/** Baked lamp with no visible bulb. */
const lamp = (x: number, y: number, z: number, color: number, intensity: number, range: number, beat?: BeatGroup) =>
  lights.push({ p: [x, y, z], color, intensity, range, bakedOnly: true, ...(beat && { beat }) });
// ── Models ──
/** The Kenney kits Saffron uses. Visual only. */
const prop = (model: string, x: number, y: number, z: number, yaw = 0, scale = 1) => props.push({ model, p: [x, y, z], yaw, scale });
type Facing = 'n' | 'e' | 's' | 'w'; // −Z +X +Z −X
/**
 * The box `r`, y … y + h as something standing in it sees it: x across, −w/2 … w/2, z from −d/2 (its front) to d/2.
 * `draw` only shows, `body` only stops players and bullets, `both` does both.
 */
function stand(r: Rect, y: number, facing: Facing) {
  const cx = (r[0] + r[1]) / 2, cz = (r[2] + r[3]) / 2, turned = facing === 'e' || facing === 'w';
  const w = turned ? r[3] - r[2] : r[1] - r[0], d = turned ? r[1] - r[0] : r[3] - r[2];
  const put = (opt: Opt) => (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: number, surface: Surface = 'flat') => {
    const [a0, a1, b0, b1] = facing === 'n' ? [x0, x1, z0, z1] : facing === 's' ? [-x1, -x0, -z1, -z0] : facing === 'e' ? [-z1, -z0, x0, x1] : [z0, z1, -x1, -x0];
    ext(cx + a0!, cx + a1!, y + y0, y + y1, cz + b0!, cz + b1!, surface, color, opt);
  };
  return { x: w / 2, z: d / 2, draw: put({ noCollide: true }), body: put({ hidden: true, noShade: true }), both: put({}) };
}
/** An instrument case: black boards, steel edges and latches. */
function flightCase(r: Rect, h: number, facing: Facing) {
  const { x, z, draw, body } = stand(r, 0, facing), steel = 0x90939c, light = 0xb4b7bf, e = 0.015, t = 0.055, lo = 0.1, seam = 0.76;
  body(-x, x, 0, h, -z, z, C.black);
  draw(-x + 0.03, x - 0.03, 0, lo, -z + 0.03, z - 0.03, 0x141417);
  draw(-x + e, x - e, lo, h - e, -z + e, z - e, 0x222228);
  for (const y of [lo, h - t, seam]) { draw(-x, x, y, y + t, -z, -z + t, steel); draw(-x, x, y, y + t, z - t, z, steel); draw(-x, -x + t, y, y + t, -z, z, steel); draw(x - t, x, y, y + t, -z, z, steel); }
  for (const s of [-1, 1]) for (const c of [-1, 1]) {
    const x0 = s < 0 ? -x : x - t, z0 = c < 0 ? -z : z - t;
    draw(x0, x0 + t, lo, h, z0, z0 + t, steel);
    for (const y of [lo, h - 0.1]) draw(s < 0 ? -x : x - 0.1, s < 0 ? -x + 0.1 : x, y, y + 0.1, c < 0 ? -z : z - 0.1, c < 0 ? -z + 0.1 : z, light);
    draw(s * x * 0.54 - 0.08, s * x * 0.54 + 0.08, seam - 0.07, seam + 0.13, c < 0 ? -z : z - t, c < 0 ? -z + t : z, light); // latch
  }
  for (const c of [-1, 1]) { const z0 = c < 0 ? -z : z - t; draw(-0.2, 0.2, 0.38, 0.6, z0, z0 + t, steel); draw(-0.14, 0.14, 0.43, 0.55, z0, z0 + t, 0x141417); } // handle
}
/** A rooftop cooling unit: a pale box on a dark base, with vents cut in it. */
function coolingUnit(r: Rect, h: number, facing: Facing, sections: number) {
  const { x, z, draw, both } = stand(r, 0, facing), w = (2 * x) / sections, t = 0.05, vent = 0x2f3137;
  both(-x, x, 0, h, -z, z, 0x9fa1a7);
  draw(-x, x, 0, 0.14, -z, z, 0x3a3c42);
  draw(-x, x, h - 0.1, h, -z, z, 0x7c7e85);
  for (let y = 0.36; y + 0.3 < h; y += 0.32) {
    for (let i = 0; i < sections; i++) draw(-x + i * w + 0.18, -x + (i + 1) * w - 0.18, y, y + 0.14, -z, -z + t, vent);
    for (const s of [-1, 1]) draw(s < 0 ? -x : x - t, s < 0 ? -x + t : x, y, y + 0.14, -z + 0.25, z - 0.25, vent);
  }
}
/** The hut over a stairhead: the wall's own concrete, a roof slab, a door. */
function stairHut(r: Rect, h: number, facing: Facing) {
  const { x, draw, both, z } = stand(r, 0, facing), t = 0.05;
  both(-x, x, 0, h, -z, z, C.wall, 'concrete');
  draw(-x, x, h - 0.2, h, -z, z, C.wallDark);
  draw(-0.75, 0.75, 0, 2.05, -z, -z + t, C.wallDark);
  draw(-0.62, 0.62, 0, 1.95, -z, -z + t, 0x3a3c42);
  draw(0.38, 0.5, 0.92, 1.08, -z, -z + t, 0x90939c);
}
/** A locker's door, `w` wide, on the face the frame looks out of. */
function lockerDoors(f: ReturnType<typeof stand>, a0: number, a1: number, n: number) {
  const w = (a1 - a0) / n, { z, draw } = f;
  for (let i = 0; i < n; i++) {
    const x = a0 + (i + 0.5) * w;
    draw(x - w / 2 + 0.03, x + w / 2 - 0.03, 0.12, 2.04, -z - 0.03, -z, C.locker);
    draw(x - 0.16, x + 0.16, 1.68, 1.84, -z - 0.03, -z, C.lockerDark); // vent
    draw(x + 0.17, x + 0.21, 0.98, 1.16, -z - 0.05, -z - 0.03, C.black); // handle
  }
}
/** A counter: a plain body, a kick board, a top of another colour. */
function counter(r: Rect, h: number, color: number, top: number) {
  const { x, z, draw, both } = stand(r, 0, 'n');
  both(-x, x, 0, h, -z, z, color);
  draw(-x, x, 0, 0.12, -z, z, C.black);
  draw(-x, x, h - 0.1, h, -z, z, top);
}
/** A club sofa with a high back and sides, so it hides as much as a block. You can step onto the seat. */
function sofa(r: Rect, h: number, facing: Facing, y = 0) {
  const { x, z, draw, both } = stand(r, y, facing), arm = 0.26, back = 0.3, seat = 0.45, dark = 0x34323a, soft = 0x55515c;
  both(-x, x, 0, seat, -z, z, dark);
  both(-x, x, seat, h, z - back, z, dark);
  for (const s of [-1, 1]) both(s < 0 ? -x : x - arm, s < 0 ? -x + arm : x, seat, h, -z, z - back, dark);
  draw(-x, x, 0, 0.1, -z, z, C.black);
  const n = Math.max(1, Math.round((2 * (x - arm)) / 0.85)), w = (2 * (x - arm)) / n;
  for (let i = 0; i < n; i++) draw(-x + arm + i * w + 0.02, -x + arm + (i + 1) * w - 0.02, seat - 0.17, seat, -z, z - back, soft);
}
/** Cardboard boxes: a big one and two small, tape round each. */
function boxes(r: Rect, h: number, facing: Facing) {
  const { x, z, draw, body } = stand(r, 0, facing), m = -x + 2 * x * 0.6, k = 0.02;
  body(-x, x, 0, h, -z, z, C.black);
  for (const [a, b, lo, hi, c] of [[-x, m, 0, h, 0x7f6550], [m + k, x, 0, h * 0.52, 0x8c7059], [m + k, x, h * 0.52, h, 0x745b47]] as const) {
    draw(a, b, lo, hi, -z, z, c);
    draw((a + b) / 2 - 0.08, (a + b) / 2 + 0.08, lo, hi, -z, z, 0xa89071);
  }
}
/** A trough of earth with plants from Saffron's kit in it, or a palm. */
function planter(r: Rect, y: number, plants: [x: number, z: number][], palm = false) {
  const e = 0.12;
  ext(r[0], r[1], y, y + 1.1, r[2], r[3], 'flat', C.cover);
  ext(r[0] + e, r[1] - e, y + 1.05, y + 1.1, r[2] + e, r[3] - e, 'flat', 0x3b4a34, { noCollide: true });
  plants.forEach(([x, z], i) => prop('pirate/grass-plant', x, y + 1.1, z, 40 + i * 130, 1.1));
  if (!palm) return;
  const x = (r[0] + r[1]) / 2, z = (r[2] + r[3]) / 2;
  prop('pirate/palm-straight', x, y + 1.05, z, 30, 0.8);
  ext(x - 0.15, x + 0.15, y + 1.1, y + 3.6, z - 0.15, z + 0.15, 'wood', C.black, { hidden: true, noShade: true });
}
/**
 * One step: stone, with a dark strip along its edge so you can count them from any angle. `front`: the side you walk up
 * from (−Z or +Z). The strip is 5 cm high: an edge thinner than that turns into dashes far away.
 */
function step(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, front: 'n' | 's', color: number, edge = C.edge) {
  ext(x0, x1, y0, y1, z0, z1, 'stone', color);
  ext(x0, x1, y1 - 0.05, y1, front === 'n' ? z0 : z1 - 0.08, front === 'n' ? z0 + 0.08 : z1, 'flat', edge, { noCollide: true });
}
/** A lip round a hole in the floor (inside edge `r`), `w` wide and 10 cm deep: the floor's own finish is a 2 cm sheet, and its cut edge showed as a dashed line. */
function lip(r: Rect, w: number, y: number, color: number) {
  slab([r[0] - w, r[1] + w, r[2] - w, r[3] + w], y - 0.1, y, [r], 'flat', color);
}
/** A panel that hangs in a high hall: in a black tray, on four rods from the ceiling at `top`. */
function hungPanel(r: Rect, y: number, top: number, color: number, intensity: number, range: number) {
  panel(r, y, color, intensity, range);
  const [x0, x1, z0, z1] = r, e = 0.1, lo = y - 0.03, hi = y + 0.24;
  const bar = (a0: number, a1: number, y0: number, y1: number, b0: number, b1: number) => ext(a0, a1, y0, y1, b0, b1, 'flat', C.black, { noCollide: true });
  bar(x0, x1, y + 0.12, hi, z0, z1);
  bar(x0 - e, x0, lo, hi, z0 - e, z1 + e); bar(x1, x1 + e, lo, hi, z0 - e, z1 + e);
  bar(x0, x1, lo, hi, z0 - e, z0); bar(x0, x1, lo, hi, z1, z1 + e);
  for (const x of [x0 + 0.4, x1 - 0.4]) for (const z of [z0 + 0.4, z1 - 0.4]) bar(x - 0.05, x + 0.05, hi, top, z - 0.05, z + 0.05);
}
/** A big ceiling panel, its underside at `y`, and the light it throws. */
function panel(r: Rect, y: number, color: number, intensity = 7, range = 11) {
  ext(r[0], r[1], y, y + 0.12, r[2], r[3], 'glow', color, { noCollide: true });
  lamp((r[0] + r[1]) / 2, y - 0.5, (r[2] + r[3]) / 2, color, intensity, range);
}
/**
 * Glowing trim over a doorway whose top is at `y`, in the colour of the corridor it leads into. It starts 10 cm above the
 * opening: flush with it, its lit underside showed through the doorway as a line thinner than a pixel, a row of dots.
 */
const trim = (x0: number, x1: number, y: number, z0: number, z1: number, color: number) => strip(x0, x1, y + 0.1, y + 0.4, z0, z1, color);

// ───────────────────────────── Plan ─────────────────────────────
const XW = -38; // terrace's outer edge
const XG = -32; // pool | deck
const XC = -27.9; // the club's west face
const XH0 = -20, XH1 = -15.2; // Blue / Green hall
const XM = 11.5; // main room half width
const XV0 = 11.9, XV1 = 20; // VIP floor, and the low half of the bar under it
const XE = 30; // the club's east face
const ZL = 4; // Violet's half width
const ZM = 13; // main room half length
const ZB = 11; // bar room half length
const ZF = 21; // the club's front and back faces
const ZY = 27.2; // the far side of the roof outside: the yard wall
const ZE = 36; // the back of the yards
const H = 7.5; // building height
const HM = 9.8; // main room ceiling
const VIP = 4; // VIP floor
const PIT: Rect = [-7.5, 7.5, -9, 9];
const T = 0.4; // wall thickness

// ───────────────────────────── Ground ─────────────────────────────
slab([XW, XE + T, -ZE - T, ZE + T], -0.5, 0, [PIT, [XW, XG, -16, -5], [XW, XG, 5, 16]], 'concrete', C.floor);
// The dance floor: one step all the way round, so you can get in and out anywhere, and its edge is crouch cover.
slab(PIT, -1.1, -0.4, [[-6.7, 6.7, -8.2, 8.2]], 'stone', C.step);
ext(-6.7, 6.7, -1.1, -0.8, -8.2, 8.2, 'tile', C.dance);
slab([-XM, XM, -ZM, ZM], -0.02, 0, [PIT], 'tile', C.clubFloor);
lip(PIT, 0.12, 0, C.edge);
lip([-6.7, 6.7, -8.2, 8.2], 0.1, -0.4, C.edge);
paint([XM, XE, -ZB, ZB], 'tile', C.clubFloor);
mirrored(() => {
  paint([-25, 21, -ZE, -ZY - T], 'tile', C.room);
  // The pool, 1.2 m down: you wade through it, head-high to the deck. Steps down at both ends, the full width.
  ext(XW, XG, -1.5, -1.2, -16, -5, 'tile', C.pool);
  ext(XG, XG + 0.2, -1.5, -0.5, -16, -5, 'tile', C.pool); // its side, under the deck
  ext(XG, XG + 0.2, -0.5, -0.1, -16, -5, 'tile', C.pool);
  step(XW, XG, -1.2, -0.4, -16, -15.4, 's', C.pool);
  step(XW, XG, -1.2, -0.8, -15.4, -14.8, 's', C.pool);
  step(XW, XG, -1.2, -0.4, -5.6, -5, 'n', C.pool);
  step(XW, XG, -1.2, -0.8, -6.2, -5.6, 'n', C.pool);
  for (const z of [-13, -8]) { strip(XG, XG + 0.1, -0.95, -0.8, z - 0.7, z + 0.7, C.poolLight); lamp(XG - 0.5, -0.85, z, C.poolLight, 3.4, 7.5); }
  paint([XG, XC, -ZF, 0], 'flat', C.deck);
  paint([XW, XG, -ZF, -16], 'flat', C.deck);
  paint([XW, XG, -5, 0], 'flat', C.deck);
  // Its stone edge
  ext(XG, XG + 0.35, -0.1, 0, -16.35, -4.65, 'flat', C.step);
  ext(XW, XG, -0.1, 0, -16.35, -16, 'flat', C.step);
  ext(XW, XG, -0.1, 0, -5, -4.65, 'flat', C.step);
});

// ───────────────────────────── Spawn rooms and the roof outside them ─────────────────────────────
// The spawns are indoors (owner, 2026-12-22): a long staff room, dim white panels, lockers, windows onto the city.
const HY = 4.4; // their ceiling
const WINDOWS: [number, number][] = [[-23, -9.6], [-8, 4], [5.6, 19]];
mirrored(() => {
  // Back wall with three long windows, the glass in the middle of the wall
  wall('x', -ZE - T, -ZE, XW - T, XE + T, 0, HY + 0.3, C.wall, WINDOWS.map(([a, b]) => ({ a, b, lo: 1.1, hi: 3.3 })));
  for (const [a, b] of WINDOWS) {
    ext(a, b, 1.1, 3.3, -ZE - 0.22, -ZE - 0.18, 'flat', C.white, { hidden: true, noShade: true, glass: true });
    const n = Math.round((b - a) / 3.3), z0 = -ZE - 0.25, z1 = -ZE - 0.15;
    for (let i = 0; i <= n; i++) { const x = a + 0.04 + ((b - a - 0.08) * i) / n; ext(x - 0.04, x + 0.04, 1.1, 3.3, z0, z1, 'flat', C.black, { noCollide: true }); }
    for (const y of [1.1, 3.22]) ext(a, b, y, y + 0.08, z0, z1, 'flat', C.black, { noCollide: true });
  }
  ext(-25, 21, HY, HY + 0.3, -ZE, -ZY - T, 'flat', C.locker);
  for (const x of [-20.2, -11.1, -2, 7.1, 16.2]) {
    ext(x - 3.4, x + 3.4, HY - 0.12, HY, -33, -30.9, 'glow', C.dimWhite, { noCollide: true });
    for (const s of [-1, 1]) lamp(x + s * 1.9, HY - 0.75, -31.95, C.dimWhite, 5, 11);
  }
  // Lockers along the inside of the front wall
  for (const [a, n] of [[-18.6, 20], [3.2, 9], [14.6, 9]] as const) {
    const w = 0.62, z = -ZY - T - 0.45;
    ext(a, a + n * w, 0, 2.1, z, -ZY - T, 'flat', C.lockerDark, { steel: true });
    lockerDoors(stand([a, a + n * w, z, -ZY - T], 0, 'n'), (-n * w) / 2, (n * w) / 2, n);
  }
  // Two buildings and nothing else stands up here: the club, and this low one across the roof from it. The corners belong
  // to one or the other, at its height.
  solid([XW - T, -25, -ZE, -ZY], HY + 0.3);
  solid([21, XE + T, -ZE, -ZY], HY + 0.3);
  paint([XW - T, XE + T, -ZE - T, -ZY], 'flat', C.locker, HY + 0.3);
  solid([21, XE + T, -ZY, -ZF - T], H);
  // The front wall: three ways out, none lined up with a door into the club
  wall('x', -ZY - T, -ZY, -25, 21, 0, HY + 0.3, C.wall, [{ a: -23.6, b: -19.6, hi: 3.2 }, { a: -2, b: 2, hi: 3.2 }, { a: 10, b: 14, hi: 3.2 }]);
  for (const [a, b] of [[-23.6, -19.6], [-2, 2], [10, 14]] as const) { trim(a, b, 3.2, -ZY, -ZY + 0.08, C.white); lamp((a + b) / 2, 3.1, -26.6, C.white, 3, 8); }
  // Screens just inside each way out, so nobody in the club looks through one at a spawn
  // (more lockers, on the side the room sees)
  for (const [r, facing, n] of [[[-19.6, -19.2, -31, -ZY - T], 'e', 5], [[9.6, 10, -31, -ZY - T], 'w', 5], [[-5.6, 5.6, -31, -30.6], 'n', 18]] as [Rect, Facing, number][]) {
    const f = stand(r, 0, facing);
    f.both(-f.x, f.x, 0, 2.4, -f.z, f.z, C.lockerDark);
    lockerDoors(f, -f.x, f.x, n);
  }
  // The roof outside: cooling units against the club, the stairhead against the yard wall. Between them they break the
  // 59 m line along it.
  coolingUnit([9.2, 14.4, -23.9, -ZF - T], 2.6, 'n', 2);
  coolingUnit([-14.4, -9.8, -23.6, -21.6], 1.4, 'n', 3);
  stairHut([-8.5, -4.5, -ZY, -24.8], 2.4, 's');
  coolingUnit([-29.4, -28, -25.4, -24], 1.1, 's', 1);
  // The front: terrace gate, Blue's door, the main doors, Amber's door. The main doors are wider apart than the arch
  // inside, so the dance floor never sees the roof outside.
  wall('x', -ZF - T, -ZF, XC, XE + T, 0, H, C.wall, [
    { a: -19.4, b: -15.8, hi: 3.3 },
    { a: -8.6, b: -5, hi: 3.3 },
    { a: 5, b: 8.6, hi: 3.3 },
    { a: 15, b: 19, hi: 3.3 },
  ]);
  trim(-19.4, -15.8, 3.3, -ZF - T - 0.08, -ZF - T, C.blue);
  trim(-8.6, 8.6, 3.3, -ZF - T - 0.08, -ZF - T, C.white);
  trim(15, 19, 3.3, -ZF - T - 0.08, -ZF - T, C.amber);
  // A garden wall with a gate in it, from the club to the railing
  wall('x', -ZF - T, -ZF, XW - T, XC, 0, 3.5, C.wall, [{ a: -36.5, b: -32.5, hi: 3 }]);
  // White wall lights along the club's front
  for (const x of [-25.5, -11, 0, 10]) { strip(x - 0.8, x + 0.8, 5, 5.16, -ZF - T - 0.14, -ZF - T, C.white); lamp(x, 4.7, -23.4, C.white, 9, 13); }
});

// ───────────────────────────── West: the terrace ─────────────────────────────
// A kerb and a thin railing, so the city shows from everywhere out here, the pools and both ends of the roof too. The
// invisible wall is on it.
ext(XW - T, XW, -1.5, 0.25, -ZY, ZY, 'concrete', C.wallDark);
mirrored(() => ext(XW - T, XW, -1.2, -0.1, -16, -5, 'tile', C.pool)); // the pool's outer side
ext(XW - T, XW, 0.25, 8, -ZY, ZY, 'concrete', C.wallDark, { hidden: true, noShade: true });
mirrored(() => {
  for (const [z0, z1] of [[-ZY, -ZF - T], [-ZF, 0]] as const) {
    ext(XW - 0.26, XW - 0.14, 1.06, 1.12, z0, z1, 'flat', C.black, { noCollide: true });
    for (const y of [0.5, 0.78]) ext(XW - 0.22, XW - 0.18, y, y + 0.04, z0, z1, 'flat', C.black, { noCollide: true });
  }
  for (const z of [-26.4, -24.3, -22.2, -19.5, -16.5, -13.5, -10.5, -7.5, -4.5, -1.5]) ext(XW - 0.24, XW - 0.16, 0.25, 1.06, z - 0.04, z + 0.04, 'flat', C.black, { noCollide: true });
});
// The terrace bar: holds the deck and both gardens, open to Violet's mouth. Low at the back: the view is behind it.
counter([XW, XW + 0.5, -2, 2], 0.95, 0x4f443b, C.black);
for (const z of [-1.3, 1.3]) prop('pirate/crate-bottles', XW + 0.25, 0.95, z, 90, 0.38);
ext(XW, -32.6, 2.9, 3.1, -3.5, 3.5, 'flat', C.roof);
strip(-37.4, -33.4, 2.8, 2.9, -0.1, 0.1, C.warm);
lamp(-35.4, 2.5, 0, C.warm, 3.5, 8);
mirrored(() => {
  counter([XW, -33, -3.1, -2.6], 1.1, 0x6b5a4b, 0x3a3733);
  counter([-33.5, -33, -2.6, -1], 1.1, 0x6b5a4b, 0x3a3733);
  ext(-33.3, -33, 1.1, 2.9, -3.1, -2.8, 'flat', C.black, { steel: true });
  // Deck planters: leave a clear 2.4 m beside the wall, the map's one long line
  planter([-31.9, -30.3, -11.6, -9.2], 0, [[-31.1, -11], [-31.1, -9.85]]);
  planter([-29.4, XC, -17.6, -16.4], 0, [[-28.65, -17]]);
  planter([-36.6, -35.2, -11.2, -9.8], -1.2, [[-35.85, -10.5]], true);
  // Low warm wall lights: the city stays brighter than the terrace
  for (const z of [-18.5, -12.5, -6.5]) { strip(XC - 0.12, XC, 2.7, 2.84, z - 0.5, z + 0.5, C.warm); lamp(XC - 0.7, 2.5, z, C.warm, 3.6, 9); }
});

// ───────────────────────────── Blue / Green halls ─────────────────────────────
const HB = 4.8; // their ceiling
mirrored(() => {
  solid([XC, XH0, -ZF, -ZL], H); // between the terrace and the hall
  // Between the hall and the main room, with the restrooms' recess: a way out of the line of fire half way down
  solid([XH1, -9, -ZF, -15.5], H);
  solid([-12.8, -9, -15.5, -ZM], H);
  solid([-12.8, -XM, -ZM, -10], H);
  solid([XH1, -XM, -10, -ZL], H);
  boxes([XH0, -18.9, -13.6, -11.8], 1.1, 'e'); // opposite the recess
  ext(XH0, XH1, HB, HB + 0.3, -ZF, -ZL - T, 'flat', C.roof);
  ext(XH1, -12.8, HB, HB + 0.3, -15.5, -10, 'flat', C.roof);
  ext(XH0, XH1, HB, H, -ZL - T, -ZL, 'concrete', C.wall); // from their ceiling up to Violet's higher one
  for (const z of [-19, -15.1, -11.2, -7.3]) panel([-19.2, -16, z - 1.5, z + 1.5], HB - 0.12, C.blue, 9, 12);
  trim(XH0, XH1, HB, -ZL, -ZL + 0.08, C.blue);
});

// ───────────────────────────── Violet: terrace to main room ─────────────────────────────
const HV = 5.4;
wall('z', XC, XC + T, -ZL, ZL, 0, H, C.wall, [{ a: -3, b: 3, hi: 3.6 }]);
trim(XC - 0.08, XC, 3.6, -3, 3, C.violet);
ext(XC + T, -XM - T, HV, HV + 0.3, -ZL, ZL, 'flat', C.roof);
// The block in the middle: no line from Blue into Green, none from the terrace through to the main room's far side.
ext(XH0, XH1, 0, HV, -1.2, 1.2, 'concrete', C.black);
mirrored(() => {
  panel([-26.8, -21.2, -3.4, -0.4], HV - 0.12, C.violet, 8);
  panel([XH0, XH1, -3.6, -1.5], HV - 0.12, C.violet, 6);
  panel([-14.6, -12.3, -3.4, -0.4], HV - 0.12, C.violet, 6);
});

// ───────────────────────────── Lobbies ─────────────────────────────
const HL = 5.4;
mirrored(() => {
  solid([9, XV0, -ZF, -ZM], H);
  counter([-2.8, 2.8, -17.9, -16.5], 1.15, C.cover, 0x4a4540); // coat check
  ext(-9, 9, HL, HL + 0.3, -ZF, -ZM - T, 'flat', C.roof);
  // Into the main room: one 6 m arch
  wall('x', -ZM - T, -ZM, -XM, XM, 0, H, C.club, [{ a: -3, b: 3, hi: 4 }]);
  trim(-3, 3, 4, -ZM - T - 0.08, -ZM - T, C.pink);
  for (const x of [-5.5, 5.5]) panel([x - 1.8, x + 1.8, -19, -15.4], HL - 0.12, C.white, 5, 11);
});

// ───────────────────────────── Main room ─────────────────────────────
wall('z', -XM - T, -XM, -ZL, ZL, 0, H, C.club, [{ a: -2.3, b: 2.3, hi: 3.6 }]);
trim(-XM, -XM + 0.08, 3.6, -2.3, 2.3, C.violet);
for (const s of [-1, 1]) ext(-XM - 0.1, -XM, 0, H, s < 0 ? -ZM : ZL, s < 0 ? -ZL : ZM, 'concrete', C.club); // the same wall, past Violet
// East wall: under the balcony to the bar, and the VIP's opening above it
wall('z', XM, XM + T, -ZM, ZM, 0, H, C.club, [{ a: -2.5, b: 2.5, hi: 3.2 }, { a: -4.5, b: 4.5, lo: VIP, hi: 6.9 }]);
trim(XM - 0.08, XM, 3.2, -2.5, 2.5, C.teal);
ext(-XM - T, -XM, H, HM, -ZM - T, ZM + T, 'concrete', C.club);
ext(XM, XM + T, H, HM, -ZM - T, ZM + T, 'concrete', C.club);
ext(-XM - T, XM + T, HM, HM + 0.3, -ZM - T, ZM + T, 'flat', C.ceiling);

// The sound system: a speaker tower in the middle of the dance floor that everything goes round. Its plan is an H: the
// screen stops the line from arch to arch, the speaker wings the line from Violet to the bar, and each side has its own
// DJ deck with a safe back and the whole half of the room in front of it. The wings step down towards their ends, and
// the column of light in the middle runs up through the rings to the ceiling.
const PINK2 = 0xffa9cf; // the column's hot core
ext(-2.7, 2.7, -0.8, 4.6, -0.25, 0.25, 'flat', C.black, { steel: true });
ext(-1, 1, 0.4, HM, -0.5, 0.5, 'flat', C.black, { steel: true });
for (let k = 0; k < 10; k++) strip(-1, 1, 1.87 + k * 0.8, 2.03 + k * 0.8, -0.5, 0.5, k % 3 === 2 ? PINK2 : C.pink, 3);
for (const s of [-1, 1] as const) {
  const box = (a: number, b: number): [number, number] => (s < 0 ? [-b, -a] : [a, b]);
  ext(...box(2.7, 3.5), -0.8, 5.8, -1.5, 1.5, 'flat', C.black, { steel: true });
  speakers('x', s * 3.5, s, -1.5, 1.5, -0.8, 5.8, 2, 5);
}
mirrored(() => {
  ext(-XM, XM, H, HM, -ZM - T, -ZM, 'concrete', C.club);
  for (const s of [-1, 1] as const) {
    const box = (a: number, b: number): [number, number] => (s < 0 ? [-b, -a] : [a, b]);
    // The wings' lower ends, a line of light along the top of each (you see it from the balcony)
    ext(...box(2.7, 3.5), -0.8, 4.4, -2.4, -1.5, 'flat', C.black, { steel: true });
    ext(...box(2.7, 3.5), -0.8, 2.8, -3.2, -2.4, 'flat', C.black, { steel: true });
    speakers('x', s * 3.5, s, -2.4, -1.5, -0.8, 4.4, 1, 5);
    speakers('x', s * 3.5, s, -3.2, -2.4, -0.8, 2.8, 1, 4);
    speakers('z', -3.2, -1, box(2.7, 3.5)[0], box(2.7, 3.5)[1], -0.8, 2.8, 1, 4);
    strip(...box(2.98, 3.22), 4.3, 4.4, -2.32, -1.5, C.pink);
    strip(...box(2.98, 3.22), 2.7, 2.8, -3.12, -2.4, C.pink);
    // What the equalizer on the screen lights (the bars themselves: `club.screens`)
    lamp(s * 1.85, 2.6, -1.1, C.pink, 2.6, 7, 1);
  }
  // The laser's housing on the column
  ext(-0.4, 0.4, 5.42, 5.68, -0.62, -0.5, 'flat', C.black, { noCollide: true });
  // The deck and its two steps, each with a lit edge
  ext(-2.7, 2.7, -0.8, 0.4, -2.6, -0.25, 'flat', C.clubFloor);
  ext(-2.7, 2.7, -0.8, 0, -3.2, -2.6, 'flat', C.clubFloor);
  ext(-2.7, 2.7, -0.8, -0.4, -3.8, -3.2, 'flat', C.clubFloor);
  strip(-2.7, 2.7, 0.26, 0.36, -2.6, -2.5, C.pink);
  strip(-2.7, 2.7, -0.14, -0.04, -3.2, -3.1, C.pink);
  strip(-2.7, 2.7, -0.54, -0.44, -3.8, -3.7, C.pink);
  // The desk
  ext(-1.2, 1.2, 0.4, 1.45, -2.4, -1.8, 'flat', C.cab);
  strip(-1.05, 1.05, 0.6, 1.25, -2.4, -2.3, C.pink);
  ext(-0.95, 0.95, 0.68, 1.17, -2.4, -2.3, 'flat', C.black, { noCollide: true });
  // Dancers' podiums on the floor, and speaker stacks filling the corners
  for (const s of [-1, 1] as const) {
    const box = (a: number, b: number): [number, number] => (s < 0 ? [-b, -a] : [a, b]);
    ext(...box(4.4, 6), -0.8, 0.4, -7, -5.4, 'flat', C.cab);
    strip(...box(4.4, 6), 0.25, 0.35, -7, -5.4, C.pink);
    ext(...box(9.7, XM), 0, 4, -ZM, -11.2, 'flat', C.black);
    speakers('x', s * 9.7, s < 0 ? 1 : -1, -ZM, -11.2, 0, 4, 1, 3);
    speakers('z', -11.2, 1, box(9.7, XM)[0], box(9.7, XM)[1], 0, 4, 1, 3);
    flightCase([...box(4.6, 6.2), -11.4, -10.4], 1.1, 'n');
  }
});
// Two rings of light hung over the dance floor: the room's main light
for (const [rx, rz, y, color, k] of [[6.6, 8.1, 7.2, C.pink, 1], [4.5, 4.9, 6.3, PINK2, 0.8]] as const) {
  const w = 0.45;
  slab([-rx, rx, -rz, rz], y + 0.16, y + 0.3, [[-rx + w, rx - w, -rz + w, rz - w]], 'flat', C.black);
  slab([-rx + 0.1, rx - 0.1, -rz + 0.1, rz - 0.1], y, y + 0.16, [[-rx + w - 0.1, rx - w + 0.1, -rz + w - 0.1, rz - w + 0.1]], 'glow', color, 1);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    ext(sx * (rx - 0.225) - 0.03, sx * (rx - 0.225) + 0.03, y + 0.3, HM, sz * (rz - 0.225) - 0.03, sz * (rz - 0.225) + 0.03, 'flat', C.black, { noCollide: true });
    lamp(sx * (rx - 0.22), y - 0.4, sz * (rz - 0.22), color, 9 * k, 15, 1);
    lamp(sx * (rx - 0.22), y - 0.4, sz * rz * 0.33, color, 7 * k, 14, 1);
  }
  for (const sz of [-1, 1]) lamp(0, y - 0.4, sz * (rz - 0.22), color, 9 * k, 14, 1);
}
// Four moving spotlights under the outer ring's corners
for (const sx of [-1, 1]) for (const sz of [-1, 1]) ext(sx * 6.375 - 0.15, sx * 6.375 + 0.15, 6.8, 7.2, sz * 7.875 - 0.15, sz * 7.875 + 0.15, 'flat', C.black, { noCollide: true });

// VIP balcony over the room's east side
const BAL = 8.7;
ext(BAL, XM, VIP - 0.3, VIP, -5, 5, 'flat', C.clubFloor);
ext(XM, XV0, VIP - 0.02, VIP, -4.5, 4.5, 'flat', C.clubFloor); // the opening's sill
ext(BAL, BAL + 0.15, VIP, VIP + 1, -5, 5, 'flat', C.cab);
strip(BAL, BAL + 0.1, VIP + 0.05, VIP + 0.15, -5, 5, C.pink);
mirrored(() => {
  ext(BAL + 0.15, XM, VIP, VIP + 1, -5, -4.85, 'flat', C.cab);
  ext(BAL, BAL + 0.4, 0, VIP - 0.3, -5, -4.6, 'flat', C.black, { steel: true });
});

// ───────────────────────────── Amber / Red: the stair halls ─────────────────────────────
mirrored(() => {
  solid([20.5, XE + T, -ZF, -ZB - T], H);
  // Up to the VIP: ten rises of 0.4 m, straight, off open floor and onto open floor
  for (let k = 1; k <= 9; k++) step(XV0, 14.5, 0, 0.4 * k, -ZB - T - 0.5 * (10 - k), -ZB - T - 0.5 * (9 - k), 'n', C.step);
  // The bar's end wall: a wide way in under the VIP floor, and the stair's door above
  wall('x', -ZB - T, -ZB, XV0, XE + T, 0, H, C.club, [{ a: 14.9, b: 19.5, hi: 3.3 }, { a: XV0, b: 14.5, lo: VIP, hi: 6.9 }]);
  flightCase([19.1, 20.5, -17.6, -16.6], 1.1, 'w');
  flightCase([19.1, 20.5, -16.6, -15.6], 1.1, 'w');
  ext(XV0 - 0.1, XV0, 0, H, -ZM, -ZB - T, 'concrete', C.wall); // the stair's wall, the same colour all along
  // Panels hang low over the walkway, and one lights the stair
  for (const z of [-18.6, -14]) hungPanel([15, 20, z - 1.9, z + 1.9], 5.4, H, C.amber, 9, 13);
  panel([12.2, 14.2, -20.2, -12.2], H - 0.12, C.amber, 9, 12);
  trim(14.9, 19.5, 3.3, -ZB, -ZB + 0.08, C.amber); // from the bar, up to the VIP's floor
  trim(XV0, 14.5, 6.9, -ZB, -ZB + 0.08, C.amber); // from the VIP
});
ext(XV0, XE + T, H, H + 0.3, -ZF, ZF, 'flat', C.roof);

// ───────────────────────────── East: the bar, the VIP over half of it ─────────────────────────────
ext(XE, XE + T, 0, H, -ZB, ZB, 'concrete', C.club);
ext(XV0, XV1 + T, VIP - 0.3, VIP, -ZB, ZB, 'flat', C.clubFloor);
// Bottle store under the middle of the VIP: nothing sees from the dance floor into the bar, or from Amber into Red
ext(14.8, 19.6, 0, VIP - 0.3, -1.6, 1.6, 'concrete', C.black);
strip(14.8, 19.6, 2.3, 2.4, -1.6, 1.6, C.teal);
// VIP: a solid middle, so holding one half never covers the other; a rail over the bar
ext(15, 17.2, VIP, H, -1.5, 1.5, 'concrete', C.black);
strip(15, 17.2, VIP + 2.3, VIP + 2.4, -1.5, 1.5, C.pink);
wall('z', XV1, XV1 + T, -ZB, ZB, VIP, H, C.club, [{ a: -4.5, b: 4.5, lo: VIP + 1, hi: 6.9 }]);
// Host stand: splits the floor in front of the bar
ext(22.6, 24, 0, 2.4, -1, 1, 'flat', C.black);
strip(22.6, 24, 2.2, 2.3, -1, 1, C.teal);
// The bar itself, lit from below. The VIP rail sees behind it, so nobody can sit there unseen.
ext(26.4, 27.1, 0, 1.1, -7.5, 7.5, 'flat', C.cab);
strip(26.4, 26.5, 0.1, 0.2, -7.5, 7.5, C.teal, 2);
strip(26.4, 26.5, 0.92, 1.02, -7.5, 7.5, C.teal, 2);
// The back bar: three lit shelves, the room's main light
ext(29.5, XE, 0, 2.6, -7.5, 7.5, 'flat', C.black);
for (const y of [1.05, 1.6, 2.15]) strip(29.5, 29.6, y, y + 0.12, -7.3, 7.3, C.teal, 2);
for (const z of [-6.6, -4.4, -2.2, 0, 2.2, 4.4, 6.6]) lamp(28.4, 2.1, z, C.teal, 5, 14, 2);
// A long light hung over the counter
ext(26.6, 26.9, 3.5, 3.6, -7, 7, 'flat', C.black);
strip(26.68, 26.82, 3.4, 3.5, -6.9, 6.9, C.teal);
for (const z of [-5.5, 0, 5.5]) { lamp(26.75, 3.3, z, C.teal, 9, 14); ext(26.73, 26.77, 3.6, H, z - 0.02, z + 0.02, 'flat', C.black, { noCollide: true }); }
mirrored(() => {
  ext(XV1, XV1 + T, 0, VIP - 0.3, -5.2, -4.8, 'flat', C.black, { steel: true }); // posts
  ext(22.4, 23.8, 0, 1.1, -7, -5.6, 'flat', C.cab); // standing table
  strip(22.4, 23.8, 0.94, 1.04, -7, -5.6, C.teal);
  sofa([XV0, 13.3, -8.4, -5.8], 1.1, 'e'); // booth under the VIP
  sofa([XV0, 13.4, -7.6, -6.4], 1.05, 'e', VIP); // sofas upstairs
  sofa([16.4, 19, -9, -8], 1.05, 's', VIP);
  // Thin lines of light under the VIP and over it, not panels
  strip(13.6, 19.4, VIP - 0.4, VIP - 0.3, -6.3, -6.15, C.teal);
  for (const x of [14.6, 18.2]) lamp(x, 2.9, -6.2, C.teal, 6, 11);
  strip(13, 19, H - 0.1, H, -6.3, -6.15, C.warm);
  for (const x of [14, 18]) lamp(x, 6.5, -6.2, C.warm, 5, 11);
  lamp(23.5, 4.6, -6, C.teal, 6, 13);
});
lamp(13.2, 2.6, 0, C.teal, 5, 9);
lamp(13.2, 6.2, 0, C.pink, 5, 10);

// ───────────────────────────── The club: sound, lights, fog ─────────────────────────────
// Everything here follows the song that's on (render/ClubShow.ts, audio/ClubMusic.ts). All of it stays pink like the room, because
// colour means where you are. Lasers run overhead only, so none looks like a tracer or crosses anyone's aim.
const each = <T>(fn: (sx: 1 | -1, sz: 1 | -1) => T): T[] => ([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).map(([sx, sz]) => fn(sx, sz));
const CLUB: ClubDef = {
  set: AFTERHOURS_SET,
  room: [-XM, XM, -0.8, HM, -ZM, ZM],
  speakers: [
    // The tower's two walls of speakers, and the ends of its wings
    ...([-1, 1] as const).flatMap((s): ClubDef['speakers'] => [
      { p: [s * 3.9, 2.6, 0], side: s < 0 ? 0 : 1, gain: 1 },
      { p: [s * 3.1, 1.2, -3.6], side: s < 0 ? 0 : 1, gain: 0.6 },
      { p: [s * 3.1, 1.2, 3.6], side: s < 0 ? 0 : 1, gain: 0.6 },
    ]),
    // The stacks in the corners
    ...each((sx, sz): ClubDef['speakers'][number] => ({ p: [sx * 9.4, 2.2, sz * 10.9], side: sx < 0 ? 0 : 1, gain: 0.55 })),
  ],
  woofers,
  screens: ([-1, 1] as const).map((out) => ({ z: out * 0.25, out, x0: 1.08, x1: 2.62, y0: 1.36, y1: 4.46 })),
  // Each spotlight stays in its own quarter: clear of the tower and never up into the balcony
  spots: each((sx, sz) => ({
    p: [sx * 6.375, 6.78, sz * 7.875],
    to: sx < 0 ? [[-5, sz * 4.6], [-9.2, sz * 8.8], [-2, sz * 7.2], [-9.6, sz * 3.6]] : [[5, sz * 4.6], [9.2, sz * 9.2], [2, sz * 7.2], [6.8, sz * 11.2]],
  })),
  lasers: [
    { p: [0, 5.55, -0.66], n: 9, yaw: 0, pitch: 13, spread: 96 },
    { p: [0, 5.55, 0.66], n: 9, yaw: 180, pitch: 13, spread: 96 },
    ...each((sx, sz): ClubDef['lasers'][number] => ({ p: [sx * 10.5, 4.15, sz * 12], n: 2, yaw: sz < 0 ? (sx < 0 ? 215 : 145) : sx < 0 ? 325 : 35, pitch: 38, spread: 26 })),
  ],
  fog: { area: [XC, XE, -ZF, ZF], floors: [[-0.8, ...PIT]] },
  open: [[XW, XC, -ZY, ZY], [XW, XE, -ZY, -ZF], [XW, XE, ZF, ZY]], // the terrace, the two roofs
};

// ───────────────────────────── Spawns ─────────────────────────────
// In the spawn rooms, clear of the three ways out.
const SPAWN_X = [-17.8, -15, -12.2, -9.4, -3.4, 0, 3.4, 7.8];
const north: SpawnPoint[] = SPAWN_X.map((x) => ({ p: [x, 0.05, -32.5], yaw: 180, team: 1 }));
const south: SpawnPoint[] = SPAWN_X.map((x) => ({ p: [x, 0.05, 32.5], yaw: 0, team: 0 }));

/** Callout names with their plan position [x, z]. */
export const AFTERHOURS_AREAS: { name: string; p: [number, number] }[] = [
  { name: 'Front Spawn', p: [-7, -32] },
  { name: 'Back Spawn', p: [-7, 32] },
  { name: 'Front Roof', p: [-4, -24.3] },
  { name: 'Back Roof', p: [-4, 24.3] },
  { name: 'Front Lobby', p: [0, -17] },
  { name: 'Back Lobby', p: [0, 17] },
  { name: 'Main Room', p: [0, 6] },
  { name: 'Terrace', p: [-30, 10] },
  { name: 'Front Pool', p: [-35, -10.5] },
  { name: 'Back Pool', p: [-35, 10.5] },
  { name: 'Terrace Bar', p: [-35.5, 0] },
  { name: 'Blue', p: [-17.6, -12.5] },
  { name: 'Green', p: [-17.6, 12.5] },
  { name: 'Violet', p: [-23, 0] },
  { name: 'Amber', p: [17, -16] },
  { name: 'Red', p: [17, 16] },
  { name: 'VIP', p: [16, 0] },
  { name: 'Bar', p: [25, 0] },
];

export const AFTERHOURS: MapDef = {
  name: 'Afterhours',
  size: [77, 73],
  sky: { top: 0x04050b, horizon: 0x2a2036, bottom: 0x0d0b14 }, // the city's glow along the horizon
  fog: { color: 0x0c0b14, near: 50, far: 170 },
  sun: { dir: [-0.6, 0.8, -0.2], color: 0x9fb2ff, intensity: 0.35 },
  // The rooms get under half of this (lightmap.ambient) and the players much more (playerLight), so a dark skin still
  // stands out against the black speakers and bars.
  ambient: { sky: 0xc9cfe0, ground: 0x8c8c98, intensity: 0.95 },
  playerLight: 2.6,
  look: 'toon',
  time: 'night',
  lampsOn: true,
  overcast: true,
  navNoUndersides: true,
  seamless: true,
  club: CLUB,
  city: { ground: -34, clear: [44, 40] },
  // 30 cm under the deck: a crouching player's eyes stay above it, so nobody can lie under water
  water: ([-1, 1] as const).map((s): WaterDef => {
    const z = (a: number, b: number): [number, number] => (s < 0 ? [a, b] : [-b, -a]);
    return { area: [XW, XG, ...z(-16, -5)], y: -0.3, floor: -1.2, solids: [[-36.6, -35.2, ...z(-11.2, -9.8)]], wind: 0.35, color: 0x2f7f8c, clear: 3.2 };
  }),
  lightmap: { file: 'afterhours', density: 5, ambient: 0.45 },
  lights,
  blocks,
  props,
  spawns: [...north, ...south],
  // The club's quiet corners (scripts/ffa-spawns.ts)
  ffa: [
    { p: [-13.75, 0.05, -14.25], yaw: 135 },
    { p: [19.75, 0.05, -22.25], yaw: 53 },
    { p: [-30.25, 0.05, -22.25], yaw: -67 },
    { p: [5.75, 0.05, -14.25], yaw: 83 },
    { p: [28.75, 0.05, -8.75], yaw: 105 },
    { p: [-28.75, 0.05, -10.25], yaw: 158 },
    { p: [12.75, 4.05, -10.25], yaw: -157 },
    { p: [19.25, 0.05, -12.25], yaw: 30 },
    { p: [-13.75, 0.05, 14.25], yaw: 45 },
    { p: [19.75, 0.05, 22.25], yaw: 128 },
    { p: [-30.25, 0.05, 22.25], yaw: -112 },
    { p: [5.75, 0.05, 14.25], yaw: 98 },
    { p: [28.75, 0.05, 8.75], yaw: 75 },
    { p: [13.75, 4.05, 10.75], yaw: -7 },
    { p: [-22.25, 0.05, -0.25], yaw: 90 },
    { p: [-4.75, -0.75, -0.25], yaw: 173 },
    { p: [18.25, 4.05, -0.25], yaw: -127 },
    { p: [-36.75, 0.05, 4.25], yaw: -22 },
  ],
  oneTapWalls: skyWalls(-38, 30, -36, 36, 4, 30), // you can get onto the roofs of the yards: not off them, into the city
  targets: [
    { p: [4.5, 0, -11.8], yaw: 180 },
    { p: [-30, 0, 9], yaw: 0 },
    { p: [25, 0, 5], yaw: 0 },
    { p: [18, VIP, 5], yaw: 90 },
  ],
};
