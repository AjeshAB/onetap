import { TICK_RATE } from '@blockops/shared';

/** Max queued inputs worked through per player per tick (catching up after a gap). */
const PER_TICK = 4;
/** Of what waits at once after a gap in the connection the newest ones are kept (0.5 s). */
const BACKLOG = 30;
/** Always in hand, for inputs that get here a little sooner than the ones before them. */
const SPARE = 6;
/** Time somebody was behind stays theirs up to this many inputs, for as long as it takes: a slow connection that gets better. */
const HELD = 45;
/**
 * Nothing from them for longer than QUIET (s) was a gap. What it held up may come bit by bit: that much time (inputs) is theirs after it,
 * for as long as they catch up, by so many inputs at least every CHECK (s).
 */
const QUIET = 0.2, GAP_MAX = 180, CHECK = 1.5, CAUGHT_UP = 12;
/** Clocks differ a little. Only ever fills up the spare ones. */
const DRIFT = 0.01;
/** From here on (s) it was the server that stood still: all that waited meanwhile is let in, for so long after it (s) and no more than so many. */
const STALL = 0.1, OWED_FOR = 2, OWED_MAX = 90;
/** More than this between two ticks nobody sends, however long the server stood still: beyond it they aren't even kept. */
const DOOR = 240;

/** The real time that goes by in a room, once for all its players. */
export class InputTime {
  /** Since the last tick (s). */
  dt = 0;
  /** After the server stood still: how many inputs that was. */
  owed = 0;
  private left = 0;
  constructor(private last: number) {}
  /** A tick begins at `now` (ms). */
  tick(now: number) {
    this.dt = Math.max(0, now - this.last) / 1000;
    this.last = now;
    if ((this.left -= this.dt) <= 0) this.owed = 0;
    if (this.dt < STALL) return;
    this.owed = Math.min(OWED_MAX, this.owed + this.dt * TICK_RATE);
    this.left = OWED_FOR;
  }
}

/**
 * One player's inputs, limited in real time: every input is a 60th of a second of their play, and nobody plays more of those than
 * go by. Inputs that come late, because the connection or the server hung for a moment, are all let in: the time they took is there.
 * Whoever sends more than there is time for has the rest thrown away. (Test: scripts/input-rate.ts)
 */
export class InputBudget<T> {
  readonly queue: T[] = [];
  /** Inputs there is time for. */
  private credit = SPARE;
  /** For how long nothing has come (s; loading the game is no gap); the last gap (inputs); how much of it was left when they were last looked at, and when to look again (s). */
  private quiet = -Infinity;
  private gap = 0;
  private had = 0;
  private look = 0;

  push(cmd: T) {
    if (this.queue.length >= DOOR) this.queue.shift();
    this.queue.push(cmd);
  }

  /** How many of the queue to work through this tick. Call once a tick. */
  take({ dt, owed }: InputTime): number {
    const { queue } = this;
    if (queue.length) this.quiet = 0;
    else if ((this.quiet += dt) > QUIET) { this.gap = Math.min(GAP_MAX, this.quiet * TICK_RATE); this.had = Infinity; this.look = 0; }
    if (this.gap && this.quiet <= 0 && (this.look -= dt) <= 0) {
      if (this.had - this.credit < CAUGHT_UP) this.gap = 0;
      this.had = this.credit;
      this.look = CHECK;
    }
    this.credit = Math.min(HELD + Math.max(this.gap, owed), this.credit + dt * TICK_RATE);
    if (this.credit < SPARE) this.credit = Math.min(SPARE, this.credit + dt * TICK_RATE * DRIFT);
    // (A few more than there is time for may wait: they were early)
    const time = Math.floor(this.credit) + SPARE, keep = Math.min(BACKLOG + owed, time);
    if (queue.length > keep) queue.splice(0, queue.length - keep);
    const n = Math.min(PER_TICK, queue.length, Math.floor(this.credit));
    this.credit -= n;
    return n;
  }
}
