import type { Block, MapDef, Surface } from '../map.ts';

/**
 * "Arena" — Milestone 1 test map. 48×48 m walled box with a central platform,
 * stairs, ramps, a raised west walkway, crate cover and a firing range.
 * Hand-authored in code for now; a proper map pipeline is planned (see docs/trd).
 */
const C = {
  floor: 0xd9d0bc,
  floorAccent: 0xc9bfa8,
  wall: 0xb8664c,
  concrete: 0xa3acb6,
  concreteDark: 0x7f8893,
  crate: 0xc08a4e,
  metal: 0x6f8396,
  trim: 0xf0c24b,
  grass: 0x7fb069,
};

const blocks: Block[] = [];
const box = (
  p: [number, number, number],
  s: [number, number, number],
  surface: Surface,
  color: number,
  r?: [number, number, number],
) => blocks.push({ p, s, surface, color, r });

const HALF = 24;
const WALL_H = 7;

// Floor + accent strips
box([0, -0.5, 0], [HALF * 2, 1, HALF * 2], 'tile', C.floor);
blocks.push({ p: [0, 0.01, 0], s: [2, 0.02, HALF * 2 - 2], surface: 'tile', color: C.floorAccent, noCollide: true });

// Perimeter walls + top trim
for (const sgn of [-1, 1]) {
  box([0, WALL_H / 2, sgn * (HALF + 0.5)], [HALF * 2 + 2, WALL_H, 1], 'brick', C.wall);
  box([sgn * (HALF + 0.5), WALL_H / 2, 0], [1, WALL_H, HALF * 2], 'brick', C.wall);
  box([0, WALL_H + 0.15, sgn * (HALF + 0.5)], [HALF * 2 + 2.4, 0.3, 1.4], 'metal', C.trim);
  box([sgn * (HALF + 0.5), WALL_H + 0.15, 0], [1.4, 0.3, HALF * 2], 'metal', C.trim);
}

// Central platform (top at y=2)
box([0, 1, 0], [8, 2, 8], 'concrete', C.concrete);
box([0, 2.05, 0], [8.2, 0.1, 8.2], 'metal', C.metal);
// South stairs (0.4 m steps — autostep handles them)
for (let k = 1; k <= 4; k++) {
  const h = 2 - 0.4 * k;
  box([0, h / 2, 4 + 0.5 * k - 0.25], [4, h, 0.5], 'concrete', C.concreteDark);
}
// North ramp (≈18°)
box([0, 0.86, -6.95], [4, 0.3, 6.33], 'metal', C.metal, [-18.43, 0, 0]);
// Low walls on the platform for cover
box([-3.2, 2.6, 0], [0.4, 1.0, 3], 'concrete', C.concreteDark);
box([3.2, 2.6, 0], [0.4, 1.0, 3], 'concrete', C.concreteDark);

// West raised walkway (top at y=3) with supports and a ramp up from the south
box([-22.5, 2.75, -2], [3, 0.5, 36], 'metal', C.metal);
for (let z = -18; z <= 14; z += 8) box([-21.3, 1.25, z], [0.6, 2.5, 0.6], 'concrete', C.concreteDark);
box([-22.5, 1.27, 19.5], [3, 0.5, 7.62], 'metal', C.metal, [23.2, 0, 0]);
box([-20.95, 3.5, -2], [0.1, 1.0, 36], 'metal', C.trim); // railing

// Crates — singles, stacks and a big one
const crate = (x: number, z: number, size = 1, stack = 1) => {
  for (let i = 0; i < stack; i++) box([x, size / 2 + i * size, z], [size, size, size], 'crate', C.crate);
};
crate(-8, 10, 1);
crate(-9.1, 10, 1, 2);
crate(-8.5, 11.1, 1);
crate(9, -10, 2);
crate(10.6, -8.8, 1);
crate(-10, -12, 1, 3);
crate(12, 12, 1.5);
crate(13.3, 11.6, 1);
crate(-14, 2, 2);
crate(6, 16, 1, 2);

// Brick cover walls
box([-6, 1.1, -16], [5, 2.2, 0.6], 'brick', C.wall);
box([8, 1.1, 6], [0.6, 2.2, 5], 'brick', C.wall);
box([-12, 1.1, 16], [0.6, 2.2, 4], 'brick', C.wall);
box([12, 1.1, -2], [0.6, 2.2, 6], 'brick', C.wall);

// East firing range: lane dividers
for (const z of [-14, -6, 2]) box([19.5, 0.6, z], [9, 1.2, 0.3], 'concrete', C.concreteDark);
box([15, 0.4, -6], [0.3, 0.8, 18], 'metal', C.trim); // shooting line

export const ARENA: MapDef = {
  name: 'Arena',
  size: [HALF * 2, HALF * 2],
  sky: { top: 0x3f7fd6, horizon: 0xbfe0ff, bottom: 0xe9f2ff },
  fog: { color: 0xcfe6ff, near: 40, far: 140 },
  sun: { dir: [-0.45, 1, 0.3], color: 0xfff1d6, intensity: 2.2 },
  ambient: { sky: 0xcfe6ff, ground: 0x8a7a63, intensity: 1.35 },
  blocks,
  spawns: [
    { p: [0, 0.05, 18], yaw: 0 },
    { p: [-16, 0.05, 20], yaw: -30 },
    { p: [16, 0.05, 20], yaw: 30 },
    { p: [-18, 0.05, 0], yaw: -90 },
    { p: [0, 0.05, -20], yaw: 180 },
    { p: [-14, 0.05, -18], yaw: 210 },
    { p: [8, 0.05, -18], yaw: 160 },
    { p: [-22.5, 3.05, -10], yaw: 180 },
  ],
  targets: [
    { p: [22, 0, -18], yaw: 90 },
    { p: [22, 0, -10], yaw: 90 },
    { p: [22, 0, -2], yaw: 90, strafe: { range: 2.5, speed: 2.5 } },
    { p: [18, 0, -10], yaw: 90 },
    { p: [0, 2.1, -2], yaw: 0 },
    { p: [-22.5, 3.0, -14], yaw: -90 },
    { p: [-4, 0, -20], yaw: 0, strafe: { range: 4, speed: 4 } },
    { p: [14, 0, 18], yaw: 180 },
  ],
};
