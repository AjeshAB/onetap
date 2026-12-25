/**
 * A replay's clock. The game asks `performance.now()` in some seventy places and sets a few timers; in a replay all of
 * them have to go by the recording: stand still when it is paused, and run through six seconds in a blink when it jumps.
 *
 * So while the game works on a replay (`run`), and only then, `performance.now` and `setTimeout` are ours. They're put
 * back before `run` returns: nothing else on the page (the lobby, the menus, the replay's own controls) ever notices.
 * Code added to the game later needs nothing special to work in a replay.
 *
 * The time only ever goes forward, also when the replay jumps back: things like "when did I last hit somebody" stay sane.
 */
interface Timer {
  id: number;
  at: number;
  fn: () => void;
}

const realNow = performance.now.bind(performance);
const realSet = window.setTimeout.bind(window), realClear = window.clearTimeout.bind(window);

export class ReplayClock {
  now = realNow();
  private timers: Timer[] = [];
  /** Below 0, so a `clearTimeout` from outside can't hit a real timer of the page. */
  private nextId = -1;

  /** Do `fn` at the replay's time `at`: timers due by then go off first. */
  run<T>(at: number, fn: () => T): T {
    performance.now = () => this.now;
    window.setTimeout = ((f: TimerHandler, ms = 0, ...args: unknown[]) => {
      const id = this.nextId--;
      this.timers.push({ id, at: this.now + Math.max(0, Number(ms) || 0), fn: () => { if (typeof f === 'function') f(...args); } });
      return id;
    }) as typeof window.setTimeout;
    window.clearTimeout = ((id?: number) => {
      if (id === undefined || id === null) return;
      if (id < 0) this.timers = this.timers.filter((t) => t.id !== id);
      else realClear(id);
    }) as typeof window.clearTimeout;
    try {
      for (;;) {
        let due: Timer | null = null;
        for (const t of this.timers) if (t.at <= at && (!due || t.at < due.at)) due = t;
        if (!due) break;
        this.timers.splice(this.timers.indexOf(due), 1);
        this.now = Math.max(this.now, due.at);
        due.fn();
      }
      this.now = Math.max(this.now, at);
      return fn();
    } finally {
      // (The page's own are found by leaving `performance` without one again: its real one is on the prototype)
      delete (performance as { now?: unknown }).now;
      window.setTimeout = realSet as typeof window.setTimeout;
      window.clearTimeout = realClear as typeof window.clearTimeout;
    }
  }

  /** The replay jumps: what was waiting belongs to the moment it left. Everything due goes off now (rows leave the feed, glows fade). */
  flush() {
    const left = this.timers;
    this.timers = [];
    this.run(this.now, () => { for (const t of left) t.fn(); });
    this.timers = [];
  }
}
