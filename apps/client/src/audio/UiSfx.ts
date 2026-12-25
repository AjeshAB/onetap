/**
 * Tablet UI sounds (owner, 2026-12-14: "really satisfying sounds for each action"). All synthesised, short and
 * low-to-mid: tactile clicks and soft thumps like the buttons of a rugged field tablet. Nothing shrill (owner's sound
 * preferences: no shrill synth foley). Plays into the game's master bus, so the main volume applies.
 *
 * Every sound is a few nodes that stop themselves; nothing runs between sounds.
 */
type Out = { ctx: AudioContext; dest: AudioNode } | null;

export class UiSfx {
  private noise: AudioBuffer | null = null;
  private lastHover = 0;
  private lastStep = 0;
  /** Overall UI level (under the main volume). */
  level = 0.9;

  constructor(private out: () => Out) {}

  private get o() {
    const o = this.out();
    if (o && !this.noise) {
      const len = Math.floor(o.ctx.sampleRate * 0.25);
      this.noise = o.ctx.createBuffer(1, len, o.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    return o;
  }

  /** A filtered noise burst: the "click" of every sound. */
  private click(o: NonNullable<Out>, t: number, freq: number, dur: number, gain: number, q = 1.4, type: BiquadFilterType = 'bandpass') {
    const c = o.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq * (0.96 + Math.random() * 0.08);
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain * this.level, t + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(o.dest);
    src.start(t, Math.random() * 0.2);
    src.stop(t + dur + 0.02);
  }

  /** A soft pitched thump (sine with a quick downward glide): the body under a click. */
  private thump(o: NonNullable<Out>, t: number, f0: number, f1: number, dur: number, gain: number) {
    const c = o.ctx;
    const osc = c.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain * this.level, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(o.dest);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  /** A swept noise "slide" (tabs, panels moving). */
  private sweep(o: NonNullable<Out>, t: number, from: number, to: number, dur: number, gain: number) {
    const c = o.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 2.2;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain * this.level, t + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(o.dest);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  /** Pointer over something you can use (throttled so sweeping across a grid doesn't rattle). */
  hover() {
    const o = this.o;
    if (!o) return;
    const now = o.ctx.currentTime;
    if (now - this.lastHover < 0.035) return;
    this.lastHover = now;
    this.click(o, now, 1700, 0.018, 0.05, 2.2);
  }

  /** Keyboard focus moved to the next control: a touch firmer than a hover. */
  move() {
    const o = this.o;
    if (!o) return;
    const t = o.ctx.currentTime;
    this.lastHover = t;
    this.click(o, t, 1900, 0.022, 0.08, 2);
    this.thump(o, t, 240, 190, 0.035, 0.05);
  }

  /** Pressing an ordinary button. */
  press() {
    const o = this.o;
    if (!o) return;
    const t = o.ctx.currentTime;
    this.click(o, t, 2300, 0.03, 0.16, 1.2);
    this.thump(o, t, 200, 120, 0.07, 0.16);
  }

  /** The big actions (PLAY, FIND MATCH, RESUME…): a heavy, confident chunk with a little lift after. */
  confirm() {
    const o = this.o;
    if (!o) return;
    const t = o.ctx.currentTime;
    this.click(o, t, 1500, 0.05, 0.22, 0.9);
    this.thump(o, t, 150, 62, 0.2, 0.34);
    this.click(o, t + 0.07, 2600, 0.03, 0.09, 1.6);
    this.thump(o, t + 0.07, 220, 330, 0.12, 0.06);
  }

  /** Going back / closing a sub-screen: the press, pitched down. */
  back() {
    const o = this.o;
    if (!o) return;
    const t = o.ctx.currentTime;
    this.click(o, t, 1500, 0.03, 0.12, 1.2);
    this.thump(o, t, 170, 95, 0.08, 0.13);
  }

  /** Switching tabs: a short slide that lands on a click. */
  tab(dir = 1) {
    const o = this.o;
    if (!o) return;
    const t = o.ctx.currentTime;
    this.sweep(o, t, dir > 0 ? 700 : 2200, dir > 0 ? 2200 : 700, 0.09, 0.09);
    this.click(o, t + 0.07, 2100, 0.03, 0.13, 1.4);
    this.thump(o, t + 0.07, 210, 150, 0.06, 0.1);
  }

  /** A switch flipped: two clicks rising (on) or falling (off). */
  toggle(on: boolean) {
    const o = this.o;
    if (!o) return;
    const t = o.ctx.currentTime;
    this.click(o, t, on ? 1300 : 2100, 0.022, 0.12, 2);
    this.click(o, t + 0.045, on ? 2200 : 1200, 0.03, 0.14, 2);
    this.thump(o, t + 0.045, on ? 190 : 150, on ? 150 : 100, 0.05, 0.1);
  }

  /** A slider moved one block: a detent tick whose pitch follows the value (0..1). */
  step(frac: number) {
    const o = this.o;
    if (!o) return;
    const t = o.ctx.currentTime;
    if (t - this.lastStep < 0.025) return;
    this.lastStep = t;
    this.click(o, t, 900 + frac * 1500, 0.02, 0.1, 3);
    this.thump(o, t, 140 + frac * 120, 110 + frac * 90, 0.03, 0.06);
  }

  /** Picking an option from a list (map, mode, dropdown choice, map vote). */
  select() {
    const o = this.o;
    if (!o) return;
    const t = o.ctx.currentTime;
    this.click(o, t, 2000, 0.03, 0.15, 1.4);
    this.thump(o, t, 180, 130, 0.08, 0.15);
    this.click(o, t + 0.05, 2800, 0.025, 0.06, 2);
  }

  /** A weapon or attachment equipped: two mechanical clacks and a weighty settle. */
  equip() {
    const o = this.o;
    if (!o) return;
    const t = o.ctx.currentTime;
    this.click(o, t, 3200, 0.025, 0.16, 0.8, 'lowpass');
    this.click(o, t + 0.065, 2400, 0.035, 0.2, 0.9);
    this.thump(o, t + 0.065, 130, 70, 0.14, 0.24);
  }

  /** The tablet powers up / down. */
  open(on: boolean) {
    const o = this.o;
    if (!o) return;
    const t = o.ctx.currentTime;
    if (on) {
      this.thump(o, t, 60, 120, 0.18, 0.18);
      this.sweep(o, t, 400, 1800, 0.16, 0.06);
      this.click(o, t + 0.15, 2000, 0.03, 0.12, 1.6);
    } else {
      this.click(o, t, 1800, 0.025, 0.11, 1.6);
      this.sweep(o, t, 1600, 380, 0.14, 0.05);
      this.thump(o, t + 0.02, 130, 55, 0.16, 0.16);
    }
  }

  /** Not allowed / something went wrong: a dull double knock (no buzzer). */
  deny() {
    const o = this.o;
    if (!o) return;
    const t = o.ctx.currentTime;
    this.thump(o, t, 110, 90, 0.07, 0.2);
    this.click(o, t, 700, 0.04, 0.1, 1, 'lowpass');
    this.thump(o, t + 0.09, 100, 80, 0.08, 0.18);
  }
}
