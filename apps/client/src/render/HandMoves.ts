/**
 * First-person hand moves as data: what the hands, the weapon and its moving parts do over time (docs/design/WEAPONS.md
 * → Knives, → Guns in your hands). The knives' movesets are in KnifeMoves.ts, the guns' draws and looks in
 * GunMoves.ts; the viewmodel plays them. No allocation while playing.
 */

/**
 * How a key is reached: linear, smooth, speeding up, slowing down, slowing down harder, a little past and back, whirled
 * (one even speed, with a soft start and stop: full turns), or not at all until its time comes.
 *
 * How fast (owner, 2026-12-23: snappy, but "no animation is too fast"): what you hold turns by at most about 12° in a
 * 60 Hz frame, 16° when it goes all the way round (a full turn takes half a second), 19° in the middle of a knife's
 * strike. Peak speed = the average × 1 for l, 1.25 w, 1.5 s, 2 i and o, 3 O.
 */
export type Ease = 'l' | 's' | 'i' | 'o' | 'O' | 'b' | 'w' | 'j';
export type Key = readonly [time: number, value: number, ease?: Ease];

/**
 * What can move. Metres and radians, camera frame (x right, y up, z towards you) for the hand:
 *  x y z      the hand              rx ry rz  the wrist, about the grip (−rx tips forward, +rz tips left)
 *  turn roll  the weapon in the fist, end over end / about its own length
 *  up spin    thrown out of the hand: how high, and tumbling about its middle
 *  blade free the butterfly's blade and loose handle about their pins (0 open; shut = PI / −PI)
 *  off        the left hand leaves the gun (0..1)
 *  lx ly lz, hx hy hz   left / right hand away from its place on the gun, in gun lengths
 *             (a knife: the left hand is off the screen, and lx ly lz bring it in, in m, camera frame)
 *  under      the right arm comes up from below instead of from the side: off what it holds (0..1)
 *  line       a knife: the forearm in one line with the blade, so the arm swings it and not the wrist (0..1)
 * The gun's own parts (GunParts.ts), in the gun's frame:
 *  act lift   the slide or bolt: how far back (0..1); a sniper's bolt handle turned up (0..1)
 *  cyl drum   the revolver's cylinder swung out (0..1), turned (rad)
 *  work rwork    the left / right hand on the moving part (0..1)
 *  grab       a knife: the left hand on the end of the handle (0..1)
 */
export const CHANNELS = [
  'x', 'y', 'z', 'rx', 'ry', 'rz', 'turn', 'roll', 'up', 'spin', 'blade', 'free', 'off', 'lx', 'ly', 'lz', 'hx', 'hy', 'hz',
  'act', 'lift', 'cyl', 'drum', 'grab', 'work', 'rwork', 'under', 'line',
] as const;
export type Channel = (typeof CHANNELS)[number];
export const CH = Object.fromEntries(CHANNELS.map((c, i) => [c, i])) as Record<Channel, number>;
const N = CHANNELS.length;
const TAU = Math.PI * 2;
/** Full turns are the same pose: these are home again at any of them, never unwound. */
const TURNS: readonly Channel[] = ['turn', 'roll', 'spin', 'blade', 'free', 'drum'];
const WRAPS: readonly number[] = TURNS.map((c) => CH[c]);
const nearTo = (v: number, to: number) => v - Math.round((v - to) / TAU) * TAU;
/**
 * The wrist's three angles (rx ry rz, turned in that order) say every turn in two ways, each good for any number of full
 * turns: rewrites `v` (from `i` on) as the one nearest to x y z.
 */
export function nearestWrist(v: Float32Array | number[], i: number, x: number, y: number, z: number) {
  const a = nearTo(v[i]!, x), b = nearTo(v[i + 1]!, y), c = nearTo(v[i + 2]!, z);
  const d = nearTo(v[i]! + Math.PI, x), e = nearTo(Math.PI - v[i + 1]!, y), f = nearTo(v[i + 2]! + Math.PI, z);
  const same = Math.abs(a - x) + Math.abs(b - y) + Math.abs(c - z) <= Math.abs(d - x) + Math.abs(e - y) + Math.abs(f - z);
  v[i] = same ? a : d;
  v[i + 1] = same ? b : e;
  v[i + 2] = same ? c : f;
}

/**
 * Sounds a move makes (audio/GunFoley.ts): a handle or fingers on steel, a catch, a gun's action going back and home,
 * a cylinder (or a bolt's handle) out and shut, a blade out of
 * its sheath. `cases` is also something that happens: the spent case flies out.
 */
export type CueKind = 'tick' | 'catch' | 'slap' | 'back' | 'home' | 'open' | 'shut' | 'sheath' | 'cases';
/** Sounds are announced this much ahead (s): the hit has to be on time. */
const AHEAD = 0.3;
const falls = (k: CueKind) => k === 'cases';
export type Move = {
  len: number;
  /** Played while you aim too, with this much of the gun's own movement (a bolt); without it, aiming cuts the move short. */
  aim?: number;
  /** When the blade leaves a trail (KnifeTrail): full spins only, never a swing (owner, 2026-12-22). */
  trail?: readonly [from: number, to: number];
  cues?: readonly (readonly [time: number, kind: CueKind, gain?: number])[];
  /** The blade is wiped on the left sleeve; the light runs along it once (KnifeBlood.ts). */
  wipe?: readonly [from: number, to: number];
  shine?: number;
  /** A strike: when the blade gets there. If it landed on something, it sticks for a moment (`hold`). */
  hit?: number;
} & { readonly [C in Channel]?: readonly Key[] };

const BACK = 1.9, RAMP = 0.2;
function ease(kind: Ease, t: number): number {
  switch (kind) {
    case 'l': return t;
    case 's': return t * t * (3 - 2 * t);
    case 'i': return t * t;
    case 'o': return 1 - (1 - t) * (1 - t);
    case 'O': return 1 - (1 - t) ** 3;
    case 'b': return 1 + (BACK + 1) * (t - 1) ** 3 + BACK * (t - 1) ** 2;
    case 'w': return t < RAMP ? (t * t) / (2 * RAMP * (1 - RAMP)) : t > 1 - RAMP ? 1 - ((1 - t) * (1 - t)) / (2 * RAMP * (1 - RAMP)) : (t - RAMP / 2) / (1 - RAMP);
    case 'j': return 0;
  }
}

/** A storyboard: at `time`, these are where they say; whatever isn't named stays as it was. */
export type Pose = { readonly [C in Channel]?: number };
export type Beat = readonly [time: number, pose: Pose, ease?: Ease];
/**
 * A move from storyboards, one per thing that has its own timing (the gun, the left hand, the magazine). Everything
 * starts at rest unless there's a beat at 0, and is back there at `len` (`stay`: it ends as it is instead).
 */
export function board(len: number, tracks: readonly (readonly Beat[])[], extra: Omit<Move, 'len' | Channel> = {}, stay = false): Move {
  const out: Partial<Record<Channel, Key[]>> = {};
  for (const beats of tracks) {
    const mine = new Set<Channel>();
    let prev = 0;
    for (const [t, pose, e] of beats) {
      for (const [c, v] of Object.entries(pose) as [Channel, number][]) {
        mine.add(c);
        const keys = (out[c] ??= [[0, 0]]), last = keys[keys.length - 1]!;
        if (t === 0) keys[0] = [0, v];
        else {
          if (last[0] < prev) keys.push([prev, last[1]]);
          keys.push([t, v, e]);
        }
      }
      prev = t;
    }
    if (prev < len && !stay)
      for (const c of mine) {
        const keys = out[c]!, last = keys[keys.length - 1]!;
        const home = TURNS.includes(c) ? Math.round(last[1] / TAU) * TAU : 0;
        if (Math.abs(last[1] - home) > 1e-6) keys.push([prev, last[1]], [len, home]);
      }
  }
  return { len, ...extra, ...out };
}
function valueAt(keys: readonly Key[], t: number): number {
  const first = keys[0]!;
  if (t <= first[0]) return first[1];
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]!;
    if (t >= b[0]) continue;
    const a = keys[i - 1]!;
    return a[1] + (b[1] - a[1]) * ease(b[2] ?? 's', (t - a[0]) / (b[0] - a[0]));
  }
  return keys[keys.length - 1]![1];
}

const REST: Move = { len: 0 };

/** Plays one move at a time; a new one takes over from wherever the hand is, over `blend` seconds. */
export class MovePlayer {
  /** The pose now, one number per channel (CH). */
  readonly v = new Float32Array(N);
  move: Move = REST;
  t = 0;
  /** A sound that has to land `within` seconds (0: now), or something falling, right now. */
  onCue: (kind: CueKind, gain: number, within: number) => void = () => {};
  /** The move stopped short of a sound it had announced. */
  onHush: () => void = () => {};
  private from = new Float32Array(N);
  private blend = 0;
  /** Since it started (s): what the blend goes by. `t` runs `rate` times as fast. */
  private age = 0;
  private rate = 1;
  /** The next cue to announce, the next thing to fall, and when the last one announced lands. */
  private cue = 0;
  private fall = 0;
  private dueAt = 0;
  private next: Move | null = null;
  private nextAt = 0;

  get resting() {
    return this.move === REST;
  }

  play(m: Move, blend: number, rate = 1) {
    this.hush();
    this.next = null;
    this.rate = rate;
    this.from.set(this.v);
    for (const i of WRAPS) {
      const keys = m[CHANNELS[i]!];
      this.from[i] = nearTo(this.from[i]!, keys ? keys[0]![1] : 0);
    }
    nearestWrist(this.from, CH.rx, m.rx?.[0]![1] ?? 0, m.ry?.[0]![1] ?? 0, m.rz?.[0]![1] ?? 0);
    this.move = m;
    this.blend = blend;
    this.age = 0;
    this.t = 0;
    this.cue = this.fall = 0;
    this.holdFor = 0;
    this.pose();
  }

  /** How far the hand is from where `m` starts: about how far it has to turn (rad; 15 cm away, or half a hand's grip, counts as half a one). */
  gap(m: Move): number {
    const w = [this.v[CH.rx]!, this.v[CH.ry]!, this.v[CH.rz]!], at = (c: Channel) => m[c]?.[0]![1] ?? 0;
    nearestWrist(w, 0, at('rx'), at('ry'), at('rz'));
    let far = Math.max(Math.abs(w[0]! - at('rx')), Math.abs(w[1]! - at('ry')), Math.abs(w[2]! - at('rz')));
    for (const c of ['x', 'y', 'z', 'lx', 'ly', 'lz'] as const) far = Math.max(far, Math.abs(this.v[CH[c]]! - at(c)) * 3.5);
    for (const c of TURNS) far = Math.max(far, Math.abs(nearTo(this.v[CH[c]]! - at(c), 0)));
    return Math.max(far, Math.abs(this.v[CH.grab]! - at('grab')) * 0.5);
  }

  /** How long `m` takes to take over: no time if it goes on from here, `blend`, or longer when the hand has a long way to go (0: at once). */
  takeover(m: Move, blend: number): number {
    if (blend === 0) return 0;
    const gap = this.gap(m);
    return Math.max(blend * Math.min(1, gap * 2), m.hit ? Math.min(0.16, gap * 0.3) : Math.min(0.3, gap * 0.13));
  }

  /** `m` as soon as the move that's playing is `at` seconds in (or over). */
  then(m: Move, at: number, blend: number) {
    this.next = m;
    this.nextAt = at;
    this.nextBlend = blend;
  }
  private nextBlend = 0;

  /** `secs` of standing still once the move is `at` seconds in: a blade that landed. */
  hold(at: number, secs: number) {
    this.holdAt = at;
    this.holdFor = secs;
  }
  private holdAt = 0;
  private holdFor = 0;

  /** Back to doing nothing, over `blend` seconds, the short way round. */
  settle(blend: number) {
    this.play(REST, blend);
  }

  /** Back to doing nothing, at once. */
  reset() {
    this.hush();
    this.next = null;
    this.move = REST;
    this.t = this.blend = this.age = this.holdFor = 0;
    this.v.fill(0);
  }

  /** On from where it was by hand: the move at `t`, for one that goes by somebody else's clock (a reload). */
  scrub(t: number, dt: number) {
    this.age += dt;
    this.t = t;
    this.sounds();
    this.pose();
  }

  private hush() {
    if (this.dueAt > this.t + 0.01) this.onHush();
    this.dueAt = 0;
  }

  private sounds() {
    const { move: { cues }, t, rate } = this;
    if (!cues) return;
    for (; this.cue < cues.length && cues[this.cue]![0] <= t + AHEAD * rate; this.cue++) {
      const [at, kind, gain] = cues[this.cue]!;
      if (falls(kind)) continue;
      this.dueAt = at;
      this.onCue(kind, gain ?? 1, Math.max(0, (at - t) / rate));
    }
    for (; this.fall < cues.length && cues[this.fall]![0] <= t; this.fall++) {
      const [, kind, gain] = cues[this.fall]!;
      if (falls(kind)) this.onCue(kind, gain ?? 1, 0);
    }
  }

  step(dt: number) {
    if (this.holdFor > 0 && this.t >= this.holdAt) {
      this.holdFor -= dt;
      return;
    }
    this.age += dt;
    this.t += dt * this.rate;
    this.sounds();
    if (this.next && (this.resting || this.t >= this.nextAt)) return this.play(this.next, this.takeover(this.next, this.nextBlend));
    if (!this.resting && this.t >= this.move.len) {
      this.pose();
      this.play(REST, 0.2);
    }
    this.pose();
  }

  private pose() {
    const k = this.age < this.blend ? ease('s', this.age / this.blend) : 1;
    for (let i = 0; i < N; i++) {
      const keys = this.move[CHANNELS[i]!];
      const to = keys ? valueAt(keys, this.t) : 0;
      this.v[i] = k < 1 ? this.from[i]! + (to - this.from[i]!) * k : to;
    }
  }
}
