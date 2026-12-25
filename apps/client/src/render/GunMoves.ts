import { board, type Beat, type Move, type Pose } from './HandMoves.ts';

/**
 * What your hands do with each gun: bringing it up, working it after a shot, looking it over on F
 * (docs/design/WEAPONS.md → Guns in your hands). Times are seconds. Firing cuts all of it dead.
 */
export interface GunMoves {
  draw: Move;
  look: Move;
  /** After every shot (a bolt), over `cycleTime` s or until the gun can fire again. */
  cycle?: Move;
  cycleTime?: number;
  /** A shot: back (m), muzzle up (rad), a little roll to either side (rad), and how fast it's home (higher = snappier). */
  kick: { back: number; up: number; roll: number; w: number };
}

const TAU = Math.PI * 2;
/** `p` moved by `d`. */
const plus = (p: Pose, d: Pose): Pose => {
  const o: Record<string, number> = { ...p };
  for (const [k, v] of Object.entries(d)) o[k] = (o[k] ?? 0) + v;
  return o as Pose;
};
const P = (x: number, y: number, z: number, rx: number, ry: number, rz: number): Pose => ({ x, y, z, rx, ry, rz });
const HOME = P(0, 0, 0, 0, 0, 0);
const REST: Pose = { ...HOME, under: 0 };

// ---------------------------------------------------------------- sniper rifles

const BOLT = P(-0.05, 0.07, -0.05, 0.16, 0.26, 0.3);
/** The bolt: a hand on it by `on`, up, back, forward, down by `on` + 4.4 × `step`, and off. */
const bolt = (start: number, on: number, step: number, free: number): Beat[] => [[start, {}], [on, { rwork: 1 }], [on + step, { lift: 1 }], [on + step * 2, { act: 1 }, 'o'], [on + step * 2.5, {}], [on + step * 3.45, { act: 0 }, 'i'], [on + step * 4.4, { lift: 0 }], [on + step * 4.7, {}], [free, { rwork: 0 }]];
const boltGun = (on: number, step: number): Beat[] => [[on, BOLT], [on + step, plus(BOLT, { rz: 0.07 })], [on + step * 2, plus(BOLT, { z: 0.03, rx: 0.06, rz: 0.08 }), 'o'], [on + step * 2.5, plus(BOLT, { z: 0.026, rx: 0.05, rz: 0.08 })], [on + step * 3.45, plus(BOLT, { z: -0.02, rx: -0.03, rz: 0.04 }), 'i'], [on + step * 4.4, plus(BOLT, { y: -0.012, rz: -0.06 })]];
const boltCues = (on: number, step: number, k: number): NonNullable<Move['cues']> => [[on + step * 0.9, 'open', 0.8 * k], [on + step * 1.8, 'back', k], [on + step * 3.42, 'home', k], [on + step * 4.25, 'shut', 0.8 * k]];

/** `interval` = from one shot to the next: the bolt is done just then, your cue that the scope is back (owner). */
const sniper = (interval: number, k: number, kick: GunMoves['kick']): GunMoves => {
  const on = interval * 0.23, step = interval * 0.095;
  return {
    kick,
    cycle: board(interval, [[[interval * 0.1, {}], ...boltGun(on, step), [interval * 0.97, REST]], bolt(interval * 0.08, on, step, interval * 0.86)], { cues: [...boltCues(on, step, k), [on + step * 1.9, 'cases'] as const].sort((a, b) => a[0] - b[0]) }),
    // Up with the bolt open, and closed on the way.
    draw: board(0.66, [
      [[0, plus(BOLT, { y: -0.08 })], [0.22, plus(BOLT, { z: 0.02 }), 'o'], [0.34, plus(BOLT, { z: -0.02, rx: -0.04 }), 'i'], [0.46, plus(BOLT, { rz: -0.1, y: -0.02 })], [0.66, REST]],
      [[0, { rwork: 1, act: 1, lift: 1 }], [0.22, {}], [0.34, { act: 0 }, 'i'], [0.46, { lift: 0 }], [0.49, {}], [0.63, { rwork: 0 }]],
    ], { cues: [[0.34, 'home', 0.8 * k], [0.44, 'shut', 0.6 * k]] }),
    // Side on, then the bolt opened for a look at the round in there.
    look: board(3.2, [
      [[0.42, P(-0.09, 0.07, 0, 0.35, 0.8, -0.35)], [1.1, P(-0.1, 0.075, 0, 0.42, 0.92, -0.5)], [1.55, BOLT], [1.85, plus(BOLT, { rz: 0.12, z: 0.02 })], [2.35, plus(BOLT, { rz: 0.16, z: 0.02, y: 0.01 })], [2.52, plus(BOLT, { z: -0.02 }), 'i'], [2.65, plus(BOLT, { rz: -0.06 })], [3.15, REST]],
      [[1.25, {}], [1.55, { rwork: 1 }], [1.68, { lift: 1 }], [1.88, { act: 0.7 }], [2.36, {}], [2.52, { act: 0 }, 'i'], [2.65, { lift: 0 }], [2.72, {}], [3, { rwork: 0 }]],
    ], { cues: [[1.66, 'open', 0.7], [1.84, 'back', 0.7], [2.5, 'home', 0.8], [2.63, 'shut', 0.7]] }),
  };
};

// ---------------------------------------------------------------- pistols

/** The left hand on the slide, from the far side: turned so the gun is in front of it. */
const SLING: Pose = { ...P(-0.04, 0.075, -0.07, 0.3, -0.7, 0.5), under: 1 };
const service: GunMoves = {
  kick: { back: 0.034, up: 0.11, roll: 0.035, w: 30 },
  draw: board(0.42, [[[0, P(0.02, -0.02, 0.03, 0.5, 0.1, -0.5)], [0.17, P(-0.005, 0.012, -0.012, -0.05, 0.02, 0.04), 'o'], [0.4, REST]], [[0, { lx: -0.4, ly: -0.6 }], [0.2, { lx: 0, ly: 0 }, 'o']]], { cues: [[0.17, 'catch', 0.6]] }),
  // One side, the other, and the slide drawn back a finger's width.
  look: board(2.8, [
    [[0.32, P(-0.05, 0.11, -0.02, 0.25, 0.9, -0.3)], [0.85, P(-0.05, 0.115, -0.02, 0.3, 1.05, -0.45)], [1.2, P(-0.02, 0.1, -0.02, 0.3, -0.5, 0.4)], [1.6, P(-0.02, 0.1, -0.02, 0.28, -0.6, 0.5)], [1.86, SLING], [2.05, plus(SLING, { rz: -0.1, z: 0.01 })], [2.3, plus(SLING, { rz: -0.12, z: 0.01 })], [2.36, plus(SLING, { z: -0.015, rx: -0.06 }), 'o'], [2.76, REST]],
    [[0.05, {}], [0.3, { off: 1 }], [1.56, {}], [1.86, { off: 0, work: 1 }], [2.05, { act: 0.45 }], [2.3, {}], [2.33, { act: 0 }, 'l'], [2.42, {}], [2.66, { work: 0 }]],
  ], { cues: [[1.98, 'back', 0.5], [2.33, 'home', 0.6]] }),
};

const whisper: GunMoves = {
  kick: { back: 0.03, up: 0.085, roll: 0.025, w: 28 },
  draw: board(0.44, [[[0, P(0.01, -0.03, 0.02, 0.35, 0, -0.2)], [0.24, P(0, 0.004, 0, 0.01, 0, 0), 'o'], [0.42, REST]], [[0, { lx: -0.3, ly: -0.5 }], [0.3, { lx: 0, ly: 0 }]]], { cues: [[0.24, 'tick', 0.6]] }),
  look: board(3, [
    [[0.45, P(-0.06, 0.11, -0.03, 0.25, 1.05, -0.4)], [1.3, P(-0.06, 0.12, -0.03, 0.2, 1.2, -0.3)], [1.8, P(-0.02, 0.1, -0.03, 0.55, 0.2, -0.1)], [2.35, P(-0.02, 0.1, -0.03, 0.5, 0, 0.12)], [2.95, REST]],
    [[0.1, {}], [0.4, { off: 1 }], [2.3, {}], [2.75, { off: 0 }]],
  ], { cues: [[2.7, 'catch', 0.4]] }),
};

const g18: GunMoves = {
  kick: { back: 0.028, up: 0.09, roll: 0.035, w: 32 },
  draw: board(0.42, [[[0, P(0.03, -0.01, 0.02, 0.1, -0.3, 0.7)], [0.18, P(-0.005, 0.01, -0.01, 0.02, 0.04, -0.12), 'o'], [0.4, REST]], [[0, { off: 1 }], [0.08, {}], [0.24, { off: 0 }]]], { cues: [[0.2, 'catch', 0.6]] }),
  // Round the finger, caught on its side, and round again.
  look: board(2.85, [
    [[0.14, P(-0.01, 0.035, 0, 0.1, 0, 0)], [0.42, P(-0.02, 0.09, -0.03, 0.1, 0.1, 0.1)], [0.68, P(-0.03, 0.08, -0.02, 0.1, 0.2, 0.2)], [0.95, P(-0.05, 0.11, -0.02, 0.25, 0.95, -0.5)], [1.5, P(-0.05, 0.115, -0.02, 0.3, 1.1, -0.65)], [1.85, P(-0.02, 0.075, -0.02, 0.05, 0.1, 0.25)], [2.1, P(-0.01, 0.085, -0.03, 0.03, 0.05, 0.15)], [2.36, P(0, 0.015, 0, 0, 0, 0)], [2.44, P(0, -0.008, 0, -0.14, 0, 0), 'o'], [2.8, REST]],
    [[0.2, { off: 1 }], [2.26, {}], [2.54, { off: 0 }]],
    [[0.14, {}], [0.7, { turn: -TAU }, 'w'], [1.84, {}], [2.38, { turn: -2 * TAU }, 'w']],
  ], { cues: [[0.7, 'catch', 0.6], [2.38, 'catch', 0.8]] }),
};

const handcannon: GunMoves = {
  kick: { back: 0.065, up: 0.3, roll: 0.06, w: 19 },
  draw: board(0.54, [
    [[0, plus(SLING, { y: -0.1, rx: 0.2 })], [0.18, plus(SLING, { y: -0.02 }), 'o'], [0.26, plus(SLING, { y: -0.015, z: 0.035, rx: 0.1 }), 'o'], [0.36, { ...P(-0.02, 0.025, -0.04, 0, -0.4, 0.28), under: 0.6 }, 'o'], [0.54, REST]],
    [[0, { work: 1 }], [0.17, {}], [0.26, { act: 1 }, 'o'], [0.29, { act: 0 }, 'l'], [0.33, {}], [0.48, { work: 0 }]],
  ], { cues: [[0.23, 'back', 0.8], [0.3, 'home', 0.9]] }),
  // Weighed in the hand, then the slide hauled back for a look and let go.
  look: board(2.9, [
    [[0.36, P(-0.05, 0.12, -0.01, 0.2, 0.95, -0.3)], [0.6, P(-0.05, 0.1, -0.01, 0.12, 1, -0.32)], [0.84, P(-0.05, 0.125, -0.01, 0.26, 1.05, -0.4)], [1.1, P(-0.05, 0.115, -0.01, 0.2, 1.08, -0.4)], [1.5, SLING], [1.72, plus(SLING, { z: 0.03, rx: 0.08, rz: -0.1 })], [2.25, plus(SLING, { z: 0.03, rx: 0.1, rz: -0.14 })], [2.33, plus(SLING, { z: -0.035, rx: -0.18 }), 'o'], [2.85, REST]],
    [[0.05, {}], [0.32, { off: 1 }], [1.16, {}], [1.48, { off: 0, work: 1 }], [1.72, { act: 1 }, 'o'], [2.25, {}], [2.28, { act: 0 }, 'l'], [2.36, {}], [2.7, { work: 0 }]],
  ], { cues: [[1.62, 'back', 0.9], [2.28, 'home', 1.2]] }),
};

/** Held up and tipped, the cylinder in view. */
const REVOLVER: Pose = { ...P(-0.05, 0.11, -0.06, 0.7, 0.28, -0.05), under: 1 };

const sixer: GunMoves = {
  kick: { back: 0.055, up: 0.28, roll: 0.06, w: 18 },
  // Half a turn round the finger into the hand.
  draw: board(0.6, [
    [[0, P(0.02, -0.02, 0.02, 0.2, 0, 0.3)], [0.36, P(0, 0.012, 0, 0.03, 0, 0.1), 'o'], [0.44, P(0, -0.006, 0, -0.12, 0, 0), 'o'], [0.6, REST]],
    [[0, { turn: 3.4 }], [0.38, { turn: 0 }, 'o']],
    [[0, { off: 1 }], [0.3, {}], [0.5, { off: 0 }]],
  ], { cues: [[0.38, 'catch', 0.8]] }),
  // Opened, the cylinder spun, shut, and round the finger.
  look: board(3.1, [
    [[0.14, P(-0.03, 0.09, 0.01, 0.5, 0.1, 0.18)], [0.3, P(-0.05, 0.12, 0, 0.78, 0.2, -0.24)], [0.42, REVOLVER], [1.6, plus(REVOLVER, { rx: 0.06, rz: -0.08 })], [1.7, plus(REVOLVER, { rz: -0.2, rx: 0.05 })], [1.9, P(-0.02, 0.09, -0.02, 0.34, 0.08, 0.3)], [2.2, { ...P(-0.02, 0.1, -0.05, 0.12, 0.06, 0.24), under: 0.4 }], [2.5, { ...P(0, 0.012, 0, 0.02, 0, 0.06), under: 0 }], [2.58, P(0, -0.008, 0, -0.14, 0, 0), 'o'], [3.05, REST]],
    [[0.08, {}], [0.25, { cyl: 1 }, 'w'], [1.68, {}], [1.85, { cyl: 0 }]],
    [[0.68, {}], [1.62, { drum: TAU }, 'o']],
    [[0.02, {}], [0.22, { off: 1 }], [0.34, { lx: -0.32, ly: 0.45, lz: 0.05 }], [0.58, { off: 0 }], [0.72, { lx: -0.32, ly: 0.2 }], [0.96, { off: 1 }], [2.44, { lx: 0, ly: 0, lz: 0 }], [2.74, { off: 0 }]],
    [[1.9, {}], [2.5, { turn: -TAU }, 'w']],
  ], { cues: [[0.13, 'open'], [0.24, 'tick', 0.8], [0.7, 'tick'], [0.77, 'tick', 0.9], [0.86, 'tick', 0.8], [0.96, 'tick', 0.7], [1.08, 'tick', 0.6], [1.24, 'tick', 0.5], [1.83, 'shut'], [2.5, 'catch', 0.9]] }),
};

/** How hard a gun kicks, 0..1 (the Longbow 1): the jolt of the picture, the smoke (Game.ts). */
export const kickOf = (id: string): number => (GUN_MOVES[id]?.kick.back ?? 0.045) * 10;

export const GUN_MOVES: Record<string, GunMoves> = {
  service, whisper, g18, handcannon, sixer,
  longbow: sniper(1.45, 1.1, { back: 0.1, up: 0.17, roll: 0.03, w: 15 }),
  sparrow: sniper(1.25, 0.85, { back: 0.07, up: 0.12, roll: 0.03, w: 18 }),
};
