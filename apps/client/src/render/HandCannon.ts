import { Facets, type Corner, type Pt } from './Facets.ts';

/**
 * The Hand Cannon, built in code: the classic satin steel one with the black rubber grip (owner, 2026-12-23, from a picture),
 * in the other guns' style ("More blocky / low poly and simpler, like our other guns"). So: a few big blocks with broad
 * chamfers, one flat colour per part, and only what tells you which gun it is: the wedge of a barrel with the deep block at
 * its muzzle, the dip in the slide, its slanted back, the square trigger guard, the finger grooves. No engraving, pins or
 * fine ribs.
 *
 * Millimetres, barrel −Z, up +Y, the middle of its slide at 0 (266 long, 167 high). The slide (with its long arms beside the
 * barrel) and the magazine are parts of their own (GunParts.ts moves them).
 */
export const HAND_CANNON_LENGTH = 0.275;
/** The bore's height, and the top of the front sight. */
export const HAND_CANNON_BORE = 0.055, HAND_CANNON_SIGHT = 0.09;

const SLIDE = 0x76787b, STEEL = 0x646669, DARK = 0x414241, RUBBER = 0x28292a, BLACK = 0x22272a;

/** A cross-section from its right half (top to bottom). */
const sect = (z: number, half: readonly (readonly [x: number, y: number])[]): Pt[] =>
  [...half.map(([x, y]): Pt => [x, y, z]), ...[...half].reverse().map(([x, y]): Pt => [-x, y, z])];

function barrel(g: Facets) {
  const wedge = (z: number) => sect(z, [[11, 84], [21, 66], [21, 50], [15, 43]]);
  const block = (z: number, k = 0) => sect(z, [[12 - k * 0.4, 84.5 - k * 0.6], [26.5 - k, 64], [26.5 - k, 32 + k * 0.4], [18 - k * 0.6, 21 + k]]);
  const hole = (z: number) => sect(z, [67.5, 22.5, -22.5, -67.5].map((d) => [10.5 * Math.cos((d * Math.PI) / 180), 55 + 10.5 * Math.sin((d * Math.PI) / 180)] as const));
  /** The muzzle's face leans back towards the bottom. */
  const lean = (ring: Pt[]) => ring.map(([x, y, z]): Pt => [x, y, z + (84.5 - y) * 0.16]);
  g.skin([wedge(20), wedge(-108), block(-108), lean(block(-134)), lean(block(-138, 4)), lean(hole(-138)), hole(-112)], (ring) => (ring === 5 ? BLACK : STEEL), [BLACK, BLACK]);
  g.slab([[-132, 83], [-128, 90], [-121, 90], [-110, 83]], -3, 3, 0, BLACK); // front sight
}

function slide(g: Facets) {
  // The long arms either side of the barrel, with the dip in front of the block.
  g.pair([[-107, 45], [-107, 67], [-32, 67], [-16, 60], [8, 60], [24, 70], [24, 45]], 15, 25, 2.5, SLIDE);
  // The block: broad shoulders, its back cut at a slant.
  const block = (z: number, lean: number) => sect(z, [[13, 86], [25, 70], [25, 45]]).map(([x, y, at]): Pt => [x, y, at + lean * (86 - y)]);
  g.skin([block(20, 0), block(91, 0.45)], SLIDE);
  // Four broad grooves to pull it by, and the safety behind them.
  for (let i = 0; i < 4; i++) { const z = 34 + i * 9; g.pair([[z, 48], [z + 4.5, 48], [z - 3.5, 68], [z - 8, 68]], 24.5, 25.3, 0, DARK); }
  g.pair([[62, 75], [72, 75], [90, 67], [87, 58], [75, 58], [62, 68]], 20, 29, 1.5, DARK);
  g.pair([[74, 85], [76, 91], [86, 91], [86, 85]], 3.5, 11, 0, BLACK); // rear sight
}

function frame(g: Facets) {
  const body = (z: number) => sect(z, [[22.5, 45], [22.5, 33], [16, 22]]);
  g.skin([body(-110), body(104)], STEEL);
  // Trigger guard, square at the front.
  g.slab([[-34, 26], [-13, 17], [-13, -9], [32, -9], [46, -14], [60, -14], [60, 36], [-34, 36]], -8, 8, 1.5, STEEL, [[[38, 9], [38, 28], [-5, 28], [-5, -1], [29, -1]]]);
  g.slab([[17, 28], [22, 15], [15, 3], [22, 3], [31, 15], [31, 28]], -3.5, 3.5, 0, DARK);
  g.slab([[88, 45], [112, 45], [128, 35], [123, 27], [104, 20], [88, 20]], -15, 15, 3, STEEL); // beavertail
  g.slab([[96, 46], [98, 60], [112, 65], [115, 59], [107, 46]], -5, 5, 0, DARK); // hammer
  // The rubber grip, with three grooves for the fingers, and the steel foot under it.
  const grip: Corner[] = [[44, 32], [50, 15], [40, 5], [40, -6], [48, -13], [42, -21], [43, -29], [51, -35], [48, -44], [51, -52], [123, -52], [120, -36], [97, 14], [94, 38], [80, 42]];
  g.slab(grip, -23.5, 23.5, 5, RUBBER);
  g.slab([[120, -51], [54, -51], [57, -59], [118, -59]], -18, 18, 2, SLIDE);
}

/** The magazine: its base under the grip; the rest is up inside. */
function magazine(g: Facets) {
  g.slab([[121, -59], [54, -59], [50, -66], [53, -72], [104, -76], [118, -67]], -18, 18, 2, BLACK);
  g.slab([[107, -59], [68, -61], [48.6, 30], [83, 34]], -10, 10, 0, DARK);
}

export function handCannon() {
  const g = new Facets();
  barrel(g);
  frame(g);
  return g.part('act', () => slide(g)).part('mag', () => magazine(g)).geometry();
}
