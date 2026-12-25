import type { Key, Move } from './HandMoves.ts';
import { swing, type Held, type V3 } from './SwingPath.ts';

/**
 * How each knife is held and moves in first person (docs/design/WEAPONS.md → Knives; owner, 2026-12-22: "maximum
 * coolness in animations", every melee weapon has its own moveset). The hit lands on the server the moment you click,
 * so every strike is across the screen within about 0.2 s; the show comes after it. A new swing always cuts in.
 * Speeds have a limit (HandMoves.ts → Ease): a strike takes eight frames or more at 60 Hz, a full spin half a second or
 * so (owner, 2026-12-23: snappy, but no animation too fast to follow).
 * Only the full spins after a kill and on F leave a trail; swings, stabs and draws are clean (owner, 2026-12-22).
 */
export interface Moveset {
  /** Where the hand sits (m, camera space). */
  hip: V3;
  /** Where the blade points and which way its flat looks at rest (x right, y up, z towards you). */
  dir: V3;
  face: V3;
  /** A sword: the forearm and the blade are always one line. The arm swings it, never the wrist (owner, 2026-12-23). */
  straight?: boolean;
  draw: Move;
  /** Slashes, one after the other while you keep swinging. */
  slashes: readonly Move[];
  stab: Move;
  /** After a kill, once the blade is back. */
  kill: Move;
  /** F with the knife in hand. */
  inspect: Move;
  run: Run;
}

/**
 * Running (owner, 2026-12-23): a guard. The forearm slopes up across you from the lower right and the knife goes on up to
 * the left in the same line, its edge down. How much of it shows follows how fast you go (Viewmodel.stepRun).
 */
export interface Run {
  /** Where the fist is (m, camera space), where the blade points and which way its flat looks. */
  at: V3; dir: V3; face: V3;
  /** The middle of the handle above where the fist holds it (m). */
  up?: number;
}

const GUARD: Run = { at: [0.19, -0.155, -0.34], dir: [-1, 0.33, -0.12], face: [0.05, 0.35, -1] };

const PI = Math.PI, TAU = PI * 2;

/**
 * Cuts, on every one of them (owner, 2026-12-23: "the blade is not in the direction of the swing, use the learning from our
 * katana"): one plane with the edge in front, the blade turned over before it comes back, the forearm in one line with it so
 * the arm swings it and not the wrist, and the fist low, so the blade does the travelling. Written as poses (SwingPath.ts).
 *
 * Between the first cut and the second, and the second and the third: where the next one takes over (KNIFE.slash.interval).
 */
const LEVEL: [V3, V3] = [[-0.93, 0.14, -0.34], [0.1, -0.8, -0.59]], HIGH: [V3, V3] = [[0.36, 0.86, -0.36], [0.47, -0.53, -0.7]];
/** The forearm in line with the blade by `on`, until `off`, as usual again by `end`. (`from` 1: the last cut left it there.) */
const line = (from: number, on: number, off: number, end: number): Key[] => [[0, from], [on, 1], [off, 1], [end, 0]];

/** Butterfly: always opening, shutting, fanning. The loose handle never quite stops. */
const KNIFE: Held = { dir: [-0.42, 0.72, -0.62], face: [0.25, -0.2, -1] };
const butterfly: Moveset = {
  hip: [0.12, -0.105, -0.4], ...KNIFE,
  draw: {
    len: 0.84, cues: [[0.26, 'tick', 0.7], [0.36, 'catch', 0.8], [0.74, 'tick']],
    y: [[0, -0.24], [0.2, 0.015, 'o'], [0.34, 0]], x: [[0, 0.05], [0.22, 0, 'o']],
    blade: [[0.03, PI], [0.36, -0.15], [0.5, 0]], free: [[0.04, -PI], [0.76, TAU, 'w']],
    rz: [[0, -0.5], [0.16, -0.6], [0.38, 0.35], [0.74, 0]], rx: [[0, 0.3], [0.36, -0.12], [0.74, 0]],
  },
  slashes: [
    // Across, right to left.
    swing(KNIFE, 0.72,
      [[0, 0, 0, 0], [0.07, 0.065, 0.002, -0.01], [0.17, -0.04, -0.03, -0.085], [0.25, -0.17, -0.046, -0.07], [0.5, -0.172, -0.047, -0.066], [0.72, 0, 0, 0]],
      [[0], [0.08, [0.32, 0.82, -0.48], 'cut'], [0.25, [-0.93, 0.14, -0.34], 'cut'], [0.37, ...LEVEL], [0.5, ...LEVEL], [0.7]],
      { hit: 0.17, line: line(0, 0.08, 0.48, 0.7) }),
    // Turned over, and back up. If that was the last one, the loose handle goes once round on the way home.
    swing(KNIFE, 0.98,
      [[0, -0.17, -0.046, -0.07], [0.085, -0.175, -0.047, -0.065], [0.18, -0.03, -0.03, -0.08], [0.26, 0.07, -0.004, -0.035], [0.5, 0.07, -0.004, -0.03], [0.73, 0, 0, 0], [0.98, 0, 0, 0]],
      [[0, ...LEVEL], [0.085, [-0.93, 0.12, -0.35], [0.27, 0.86, -0.43], 0.8], [0.145, [-0.74, 0.46, -0.49], 'cut'], [0.27, [0.4, 0.82, -0.4], 'cut'], [0.4, ...HIGH], [0.5, ...HIGH], [0.72], [0.98]],
      { hit: 0.18, line: line(1, 0.05, 0.48, 0.72), cues: [[0.92, 'tick', 0.6]], free: [[0.44, 0], [0.94, TAU, 'w']] }),
  ],
  stab: swing(KNIFE, 0.82,
    [[0, 0, 0, 0], [0.03, 0.015, -0.01, 0.035], [0.12, -0.03, -0.058, -0.17], [0.24, -0.032, -0.06, -0.165], [0.5, 0, 0, 0], [0.82, 0, 0, 0]],
    [[0], [0.12, [-0.32, 0.54, -0.78], [-0.88, -0.44, 0.08]], [0.24, [-0.32, 0.54, -0.78], [-0.88, -0.44, 0.08]], [0.52], [0.82]],
    { hit: 0.11, line: line(0, 0.08, 0.26, 0.5), cues: [[0.42, 'tick', 0.6], [0.74, 'catch', 0.7]], blade: [[0.22, 0], [0.72, TAU, 'w']], free: [[0.26, 0], [0.76, -TAU, 'w']] }),
  // Shut, and fanned open again.
  kill: {
    len: 1.2, trail: [0.02, 0.6], cues: [[0.29, 'catch', 0.7], [0.58, 'tick'], [0.84, 'tick', 0.6], [1.08, 'catch', 0.8]],
    y: [[0, 0], [0.28, 0.045], [0.84, 0.03], [1.2, 0]], x: [[0, 0], [0.42, -0.05], [1.2, 0]],
    rz: [[0, 0], [0.24, 0.45], [0.54, -0.4], [0.84, 0.32], [1.2, 0]], ry: [[0, 0], [0.56, 0.25], [1.2, 0]],
    blade: [[0.02, 0], [0.3, PI], [0.6, TAU], [0.84, TAU + 0.55 * PI], [1.08, TAU]], free: [[0.04, 0], [1.06, -2 * TAU, 'w']],
  },
  // Held up, shut, fanned, thrown, caught.
  inspect: {
    len: 3.4, trail: [1.88, 2.68], cues: [[0.88, 'catch', 0.8], [1.18, 'tick'], [1.54, 'tick', 0.7], [2.68, 'catch'], [2.96, 'tick', 0.7], [3.18, 'catch', 0.7]],
    x: [[0, 0], [0.32, -0.1], [1.7, -0.09], [2.8, -0.07], [3.4, 0]],
    y: [[0, 0], [0.32, 0.05], [1.68, 0.03], [1.84, -0.03], [1.98, 0.06, 'o'], [2.64, 0], [2.73, -0.045, 'o'], [2.92, 0.01], [3.4, 0]],
    z: [[0, 0], [0.32, 0.03], [2.8, 0], [3.4, 0]],
    rz: [[0, 0], [0.32, -0.5], [0.62, -0.42], [0.92, 0.35], [1.24, -0.5], [1.66, 0.1], [2.66, 0.15], [2.96, -0.25], [3.4, 0]],
    ry: [[0, 0], [0.32, -0.35], [0.62, 0.25], [1.5, 0], [3.4, 0]], rx: [[0, 0], [0.32, 0.18], [1.5, 0], [3.4, 0]],
    blade: [[0.6, 0], [0.9, PI], [1.2, TAU], [2.74, TAU], [2.96, TAU + 0.9], [3.18, TAU]],
    free: [[0.62, 0], [1.62, -2 * TAU, 'w'], [2.66, -2 * TAU], [3.28, -3 * TAU, 'w']],
    up: [[1.88, 0], [2.28, 0.2, 'o'], [2.68, 0, 'i']], spin: [[1.88, 0], [2.68, -2 * TAU, 'l']],
  },
  run: GUARD,
};

/** Combat knife: short, hard, close. Flips between a normal and a reverse grip like it weighs nothing. */
const combat: Moveset = {
  hip: [0.12, -0.105, -0.4], ...KNIFE,
  // Comes up in a reverse grip and is flipped over into the fist.
  draw: {
    len: 0.76, cues: [[0.52, 'catch']],
    y: [[0, -0.2], [0.16, 0.12, 'o'], [0.23, 0.12], [0.5, -0.025], [0.7, 0]], z: [[0, 0], [0.16, -0.08, 'o'], [0.24, -0.08], [0.52, 0]], x: [[0, 0.1], [0.18, -0.01, 'o'], [0.62, 0]],
    turn: [[0, -PI], [0.14, -PI], [0.52, -TAU - 0.12, 'w'], [0.68, -TAU]],
    rz: [[0, -1.1], [0.16, -1.6], [0.56, 0.12], [0.74, 0]], rx: [[0, 0.7], [0.2, 0.65], [0.52, -0.14], [0.72, 0]],
  },
  slashes: [
    // High right to low left.
    swing(KNIFE, 0.7,
      [[0, 0, 0, 0], [0.07, 0.065, 0.01, -0.005], [0.16, -0.045, -0.026, -0.1], [0.235, -0.165, -0.046, -0.085], [0.5, -0.167, -0.047, -0.08], [0.7, 0, 0, 0]],
      [[0], [0.075, [0.38, 0.82, -0.42], 'cut'], [0.24, [-0.92, 0.14, -0.36], 'cut'], [0.36, ...LEVEL], [0.5, ...LEVEL], [0.68]],
      { hit: 0.16, line: line(0, 0.075, 0.48, 0.68) }),
    // Turned over, and straight back across.
    swing(KNIFE, 0.7,
      [[0, -0.165, -0.046, -0.085], [0.08, -0.17, -0.047, -0.075], [0.17, -0.03, -0.03, -0.1], [0.245, 0.07, -0.004, -0.045], [0.5, 0.07, -0.004, -0.04], [0.7, 0, 0, 0]],
      [[0, ...LEVEL], [0.085, [-0.93, 0.12, -0.35], [0.27, 0.86, -0.43], 0.8], [0.14, [-0.76, 0.42, -0.5], 'cut'], [0.255, [0.4, 0.82, -0.4], 'cut'], [0.39, ...HIGH], [0.5, ...HIGH], [0.68]],
      { hit: 0.17, line: line(1, 0.05, 0.48, 0.68) }),
    // Overhead, straight down.
    swing(KNIFE, 0.7,
      [[0, 0.07, -0.004, -0.045], [0.085, 0.02, 0.012, -0.01], [0.18, -0.03, -0.045, -0.14], [0.26, -0.055, -0.083, -0.17], [0.42, -0.055, -0.084, -0.168], [0.7, 0, 0, 0]],
      [[0, ...HIGH], [0.09, [0.18, 0.96, 0.12], [-0.6, 0.2, -0.77], -0.6], [0.15, [-0.08, 0.98, -0.2], 'cut'], [0.27, [-0.5, 0.2, -0.84], 'cut'], [0.42, [-0.5, 0.18, -0.84], [-0.1, -0.98, -0.1]], [0.68]],
      { hit: 0.18, line: line(1, 0.05, 0.42, 0.66) }),
  ],
  // In, a twist, out.
  stab: swing(KNIFE, 0.74,
    [[0, 0, 0, 0], [0.03, 0.015, -0.01, 0.04], [0.12, -0.035, -0.066, -0.2], [0.3, -0.037, -0.067, -0.195], [0.58, 0, 0, 0], [0.74, 0, 0, 0]],
    [[0], [0.12, [-0.3, 0.55, -0.78], [-0.88, -0.44, 0.08]], [0.15, [-0.3, 0.55, -0.78], [-0.88, -0.44, 0.08]], [0.32, [-0.3, 0.55, -0.78], [0, -0.88, -0.5]], [0.62], [0.74]],
    { hit: 0.11, line: line(0, 0.08, 0.32, 0.58) }),
  // Over into a reverse grip and all the way round again, one finger.
  kill: {
    len: 1.42, trail: [0.42, 1.24], cues: [[0.36, 'tick', 0.7], [1.24, 'catch']],
    z: [[0, 0], [0.34, -0.1], [1, -0.1], [1.2, 0]], y: [[0, 0], [0.34, 0.12], [0.5, 0.12], [1.24, -0.02], [1.42, 0]], x: [[0, 0], [0.4, -0.05], [1.42, 0]],
    turn: [[0, 0], [0.36, -PI], [0.4, -PI], [1.24, -2 * TAU, 'w']], rz: [[0, 0], [0.42, -1.5], [0.5, -1.5], [1.26, 0.05], [1.42, 0]], rx: [[0, 0], [0.36, 0.6], [0.5, 0.6], [1.26, 0], [1.42, 0]],
  },
  // Both sides, a reverse grip, a double flip thrown and caught.
  inspect: {
    len: 3.6, trail: [2.22, 3], cues: [[1.5, 'tick', 0.8], [2.04, 'catch', 0.7], [3, 'catch']],
    x: [[0, 0], [0.35, -0.11], [2.8, -0.08], [3.6, 0]],
    y: [[0, 0], [0.35, 0.05], [1.15, 0.05], [1.5, 0.13], [1.66, 0.12], [2, 0.01], [2.18, -0.035], [2.32, 0.05, 'o'], [2.96, 0], [3.05, -0.05, 'o'], [3.25, 0.008], [3.6, 0]],
    z: [[0, 0], [0.35, 0.04], [1.15, 0.03], [1.5, -0.08], [1.66, -0.08], [2, 0], [3.6, 0]],
    rz: [[0, 0], [0.35, 0.62], [1.1, 0.5], [1.54, -1.6], [1.64, -1.6], [2.12, 0.25], [2.3, 0.35], [2.98, 0.25], [3.6, 0]],
    rx: [[0, 0], [0.35, 0.35], [1.1, 0.3], [1.5, 0.65], [1.64, 0.65], [2, 0], [3.6, 0]], ry: [[0, 0], [0.35, -0.3], [0.8, 0.35], [1.2, 0], [3.6, 0]],
    roll: [[0.42, 0], [0.62, 0.35], [1, 0.9], [1.12, 0.9], [1.45, 0]],
    turn: [[1.12, 0], [1.54, -PI], [1.62, -PI], [2.08, -TAU]],
    up: [[2.22, 0], [2.61, 0.18, 'o'], [3, 0, 'i']], spin: [[2.22, 0], [3, -2 * TAU, 'l']],
  },
  run: GUARD,
};

/**
 * Tanto: a sword, and handled like one (owner, 2026-12-23: "more coolness and refinement"). Every cut is one plane with
 * the edge in front, ends in stillness, and turns the blade over for the next one: across, back up, then both hands
 * straight down. The blade never moves against the forearm: the whole arm swings it.
 */
const TANTO: Held = { dir: [-0.5, 0.62, -0.68], face: [0.25, -0.2, -1] };
const tanto: Moveset = {
  hip: [0.1, -0.09, -0.42], ...TANTO, straight: true,
  // Out of the sheath on the left hip, straight into a cut; turned over, and home.
  draw: swing(TANTO, 0.95,
    [[0, -0.34, -0.2, 0.06], [0.11, -0.26, -0.07, -0.045], [0.21, -0.07, -0.035, -0.075], [0.31, 0.07, -0.01, -0.03], [0.42, 0.07, -0.01, -0.03], [0.95, 0, 0, 0]],
    [[0, [-0.88, -0.38, 0.1], [-0.3, 0.85, 0.3]], [0.11, [-0.93, 0.1, -0.35], 'cut'], [0.31, [0.38, 0.84, -0.38], 'cut'], [0.42, [0.36, 0.86, -0.36], [0.85, -0.45, -0.05]], [0.92]],
    { cues: [[0.14, 'sheath']] }),
  // The fist never leaves the bottom edge of the screen, and the arm stays under it (owner: "the hand should be barely there").
  slashes: [
    // From the shoulder, right to left across the whole screen, to a stop with the blade lying low.
    swing(TANTO, 0.98,
      [[0, 0, 0, 0], [0.08, 0.055, 0, 0], [0.18, -0.065, -0.03, -0.073], [0.27, -0.176, -0.048, -0.088], [0.52, -0.178, -0.048, -0.086], [0.98, 0, 0, 0]],
      [[0], [0.09, [0.3, 0.82, -0.48], 'cut'], [0.27, [-0.93, 0.14, -0.34], 'cut'], [0.4, ...LEVEL], [0.54, ...LEVEL], [0.95]], { hit: 0.18 }),
    // Turned over, and back up the way it came.
    swing(TANTO, 0.98,
      [[0, -0.178, -0.048, -0.086], [0.09, -0.185, -0.052, -0.08], [0.19, -0.06, -0.03, -0.075], [0.28, 0.07, -0.01, -0.03], [0.52, 0.07, -0.01, -0.03], [0.98, 0, 0, 0]],
      [[0, ...LEVEL], [0.09, [-0.93, 0.12, -0.35], [0.27, 0.86, -0.43], 0.8], [0.155, [-0.74, 0.46, -0.49], 'cut'], [0.29, [0.38, 0.84, -0.38], 'cut'], [0.4, ...HIGH], [0.54, ...HIGH], [0.95]], { hit: 0.19 }),
    // Both hands, from overhead, down through the middle; held there.
    swing(TANTO, 0.98,
      [[0, 0.07, -0.01, -0.03], [0.09, 0.025, -0.01, -0.02], [0.19, -0.026, -0.052, -0.1], [0.28, -0.085, -0.075, -0.133], [0.48, -0.086, -0.076, -0.133], [0.98, 0, 0, 0]],
      [[0, ...HIGH], [0.1, [0.2, 0.94, 0.22], [-0.72, 0.3, -0.63], -0.8], [0.165, [-0.12, 0.99, -0.06], 'cut'], [0.295, [-0.74, 0.14, -0.66], 'cut'], [0.48, [-0.74, 0.12, -0.66], [-0.1, -0.95, 0.3]], [0.95]],
      { hit: 0.19, grab: [[0, 0], [0.15, 1, 'o'], [0.5, 1], [0.74, 0]] }),
  ],
  // In, the left palm on the end of the handle to drive it home, a turn, and drawn out slowly.
  stab: swing(TANTO, 1.08,
    [[0, 0, 0, 0], [0.035, 0.02, -0.02, 0.04], [0.13, -0.006, -0.07, -0.14], [0.25, -0.006, -0.07, -0.14], [0.31, -0.022, -0.072, -0.18], [0.46, -0.022, -0.072, -0.178], [0.76, 0.02, -0.02, -0.02], [1.08, 0, 0, 0]],
    [[0], [0.13, [-0.38, 0.45, -0.81], [-0.9, -0.42, 0.18]], [0.4, [-0.38, 0.45, -0.81], [-0.9, -0.42, 0.18]], [0.56, [-0.38, 0.46, -0.8], [-0.4, -0.85, -0.3]], [0.8, [-0.47, 0.6, -0.7], [-0.68, -0.7, 0]], [1.05]],
    { hit: 0.12, cues: [[0.25, 'slap', 0.6]], grab: [[0.06, 0], [0.25, 1], [0.5, 1], [0.72, 0]] }),
  // The blood wiped off on the left sleeve: laid across, pressed, drawn out clean from under it; held up, and the light runs along it.
  kill: swing(TANTO, 1.75,
    [[0, 0, 0, 0], [0.28, -0.046, -0.036, -0.1], [0.38, -0.046, -0.042, -0.1], [0.88, 0.164, -0.03, -0.08], [1.1, 0.044, -0.012, -0.04], [1.42, 0.044, -0.015, -0.04], [1.75, 0, 0, 0]],
    [[0], [0.28, [-0.92, 0.38, -0.12], [-0.38, -0.92, 0]], [0.38, [-0.92, 0.38, -0.12], [-0.38, -0.92, 0]], [0.88, [-0.83, 0.4, -0.4], [-0.4, -0.85, 0]], [1.1, [-0.15, 0.95, -0.3], [-1, -0.15, 0]], [1.42, [-0.15, 0.95, -0.3], [-1, -0.15, 0]], [1.72]],
    {
      wipe: [0.38, 0.88], shine: 1.02, cues: [[0.4, 'sheath', 0.5]],
      lx: [[0.04, 0], [0.3, 0.15], [0.38, 0.15], [0.88, 0.07], [1.12, 0]], ly: [[0.04, 0], [0.3, 0.328], [0.38, 0.318], [0.88, 0.308], [1.12, 0]], lz: [[0.04, 0], [0.3, -0.11], [0.88, -0.1], [1.12, 0]],
    }),
  // Upright before the eyes, turned in the light, laid level to see its whole length, both sides; one cut through the air, home.
  inspect: swing(TANTO, 4.2,
    [[0, 0, 0, 0], [0.5, -0.1, 0.01, 0], [1.6, -0.1, 0.015, 0], [2.1, -0.02, -0.036, -0.1], [2.95, -0.02, -0.04, -0.1], [3.2, 0.07, -0.01, -0.03], [3.45, 0.07, -0.01, -0.03], [4.2, 0, 0, 0]],
    [[0], [0.5, [0.06, 0.97, -0.24], [-1, 0.06, 0]], [0.62, [0.06, 0.97, -0.24], [-1, 0.06, 0.05]], [1, [0.06, 0.97, -0.24], [-0.75, 0.06, 0.66]], [1.5, [0.06, 0.97, -0.24], [-0.75, 0.06, -0.66]],
      [2.1, [-0.94, 0.28, -0.18], [-0.28, -0.95, 0]], [2.3, [-0.94, 0.28, -0.18], [-0.28, -0.95, 0]], [2.8, [-0.95, 0.22, -0.23], [0.1, 0.6, -0.8]], [2.92, [-0.95, 0.16, -0.27], 'cut'], [3.2, [0.38, 0.84, -0.38], 'cut'], [3.45, [0.36, 0.86, -0.36], [0.8, -0.45, -0.2]], [4.15]],
    { shine: 0.55 }),
  run: GUARD,
};

/** Tomahawk: heavy. It swings you as much as you swing it, and it loves being thrown in the air. */
const AXE: Held = { dir: [-0.25, 0.85, -0.45], face: [0.5, -0.1, -1] };
const LOW: [V3, V3] = [[-0.82, 0.12, -0.56], [0.44, -0.5, -0.74]]; // (between its two cuts)
const tomahawk: Moveset = {
  hip: [0.14, -0.08, -0.44], ...AXE,
  // Tossed up from the hip, one turn, caught by the shaft.
  draw: {
    len: 0.78, cues: [[0.48, 'catch', 1.2]],
    y: [[0, -0.3], [0.18, 0.01, 'o'], [0.46, 0.005], [0.56, -0.05, 'o'], [0.76, 0]], x: [[0, 0.05], [0.2, 0]],
    up: [[0.06, 0], [0.27, 0.1, 'o'], [0.48, 0, 'i']], spin: [[0, TAU], [0.48, 0, 'l']],
    rx: [[0, 0.3], [0.2, 0.1], [0.48, 0.05], [0.57, -0.18, 'o'], [0.76, 0]], rz: [[0, -0.3], [0.48, 0.05], [0.57, 0.1], [0.76, 0]],
  },
  slashes: [
    // Down through the shoulder.
    swing(AXE, 0.88,
      [[0, 0, 0, 0], [0.085, 0.06, -0.018, 0.01], [0.19, -0.05, -0.066, -0.07], [0.29, -0.17, -0.088, -0.06], [0.54, -0.172, -0.09, -0.056], [0.88, 0, 0, 0]],
      [[0], [0.09, [0.42, 0.86, -0.2], 'cut'], [0.295, [-0.82, 0.12, -0.56], 'cut'], [0.42, ...LOW], [0.54, ...LOW], [0.86]],
      { hit: 0.19, line: line(0, 0.09, 0.52, 0.84) }),
    // The head turned over, and heaved back up.
    swing(AXE, 0.9,
      [[0, -0.17, -0.088, -0.06], [0.09, -0.175, -0.092, -0.05], [0.2, -0.03, -0.07, -0.075], [0.3, 0.075, -0.04, -0.02], [0.54, 0.077, -0.04, -0.018], [0.9, 0, 0, 0]],
      [[0, ...LOW], [0.09, [-0.84, 0.1, -0.54], [0.27, 0.86, -0.43], 0.7], [0.15, [-0.68, 0.42, -0.6], 'cut'], [0.305, [0.45, 0.84, -0.3], 'cut'], [0.43, [0.44, 0.85, -0.29], [0.36, -0.48, -0.8]], [0.54, [0.44, 0.85, -0.29], [0.36, -0.48, -0.8]], [0.86]],
      { hit: 0.2, line: line(1, 0.05, 0.52, 0.84) }),
  ],
  // Both hands, from overhead, all the way down; buried, and wrenched out.
  stab: swing(AXE, 1.06,
    [[0, 0, 0, 0], [0.1, -0.02, -0.014, 0.03], [0.2, -0.06, -0.08, -0.09], [0.28, -0.075, -0.122, -0.13], [0.44, -0.075, -0.124, -0.13], [0.56, -0.055, -0.06, -0.04], [1.06, 0, 0, 0]],
    [[0], [0.1, [0.08, 0.95, 0.3], 'cut'], [0.29, [-0.42, 0.22, -0.88], 'cut'], [0.42, [-0.42, 0.2, -0.88], [-0.1, -0.98, -0.18]], [0.57, [-0.36, 0.62, -0.7], [-0.5, -0.7, -0.4]], [1]],
    { hit: 0.2, line: line(0, 0.1, 0.5, 0.9), grab: [[0, 0], [0.12, 1, 'o'], [0.52, 1], [0.78, 0]] }),
  // Up, two turns, caught.
  kill: {
    len: 1.36, trail: [0.26, 1.06], cues: [[1.06, 'catch', 1.2]],
    y: [[0, 0], [0.23, -0.05], [0.38, 0.05, 'o'], [1.04, 0], [1.14, -0.07, 'o'], [1.36, 0]], x: [[0, 0], [0.4, -0.06], [1.08, -0.05], [1.36, 0]],
    up: [[0.26, 0], [0.66, 0.22, 'o'], [1.06, 0, 'i']], spin: [[0.26, 0], [1.06, -2 * TAU, 'l']],
    rx: [[0, 0], [0.23, -0.2], [0.38, 0.1, 'o'], [1.06, 0.05], [1.15, -0.2, 'o'], [1.36, 0]], rz: [[0, 0], [0.4, 0.12], [1.08, 0.1], [1.36, 0]],
  },
  // Both faces of the head, once round the finger, a high throw.
  inspect: {
    len: 3.9, trail: [2.42, 3.24], cues: [[2.02, 'catch', 0.8], [3.24, 'catch', 1.2]],
    x: [[0, 0], [0.4, -0.11], [2.3, -0.09], [3.2, -0.07], [3.9, 0]],
    y: [[0, 0], [0.4, -0.01], [1.2, 0], [2.06, 0], [2.38, -0.05], [2.54, 0.05, 'o'], [3.22, 0], [3.32, -0.075, 'o'], [3.54, 0.008], [3.9, 0]],
    z: [[0, 0], [0.4, 0.05], [1.2, 0.05], [1.5, -0.06], [1.95, -0.06], [2.2, -0.02], [3.9, 0]],
    rz: [[0, 0], [0.4, 0.45], [1.2, 0.35], [1.5, 0.05], [3.24, 0.12], [3.9, 0]], rx: [[0, 0], [0.4, 0.25], [1.2, 0.2], [1.5, 0], [2.38, -0.15], [2.54, 0.1, 'o'], [3.24, 0.05], [3.34, -0.2, 'o'], [3.9, 0]],
    ry: [[0, 0], [0.4, -0.4], [0.9, 0.3], [1.4, 0], [3.9, 0]], roll: [[0.45, 0], [0.62, 0.3], [1.05, PI], [1.2, PI], [1.5, TAU]],
    turn: [[1.4, 0], [2.02, -TAU, 'w']], up: [[2.42, 0], [2.83, 0.26, 'o'], [3.24, 0, 'i']], spin: [[2.42, 0], [3.24, -2 * TAU, 'l']],
  },
  run: { at: [0.19, -0.175, -0.35], dir: [-1, 0.25, -0.12], face: [0.05, 0.35, -1], up: 0.018 }, // (lower: its spike stands up)
};


export const KNIFE_MOVES: Record<string, Moveset> = { butterfly, combat, tanto, tomahawk };
