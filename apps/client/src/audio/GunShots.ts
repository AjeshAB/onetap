import { loadBank, type Bank } from './bank.ts';
import { SHOT_TAKES } from './shotTakes.ts';

/**
 * Gunshots: recordings of real ones, every gun its own (scripts/gun-shots.py makes them, all in one file; whose they are is in
 * CREDITS.md). Owner, 2026-12-23, of the synthesised ones before: "feel very toony"; of these: "I love them".
 */
export const SHOTS_URL = '/audio/shots.mp3';

/**
 * Somebody else's quick fire: each shot fades from the first of these to the second (s). By then it's 30 dB down, but it would still
 * keep its panner, filter and reverb sends working (enough of those at once and the audio cuts out). The guns that fire slowly have longer takes, and keep all of them.
 */
const PLACED_FADE = [0.4, 0.62] as const, SLOW = 1.1;
export class GunShots {
  private bank: Bank | null = null;
  /** The same with both sides in one channel, for shots placed in the world: mixing them as they play costs a quarter more. */
  private mono: AudioBuffer | null = null;
  private last = new Map<string, number>();

  /** Unpacked and ready to fire (or not to be had). */
  readonly ready: Promise<void>;

  constructor(private ctx: AudioContext) {
    this.ready = loadBank(ctx, SHOTS_URL).then((b) => {
      if (!b) return;
      const m = ctx.createBuffer(1, b.buf.length, b.buf.sampleRate), d = m.getChannelData(0), l = b.buf.getChannelData(0), r = b.buf.getChannelData(1);
      for (let i = 0; i < d.length; i++) d[i] = (l[i]! + r[i]!) / 2;
      this.mono = m;
      this.bank = b;
    });
  }

  /** One shot of `gun`, never the take before. `placed`: it goes somewhere in the world, so one channel is enough. */
  fire(gun: string, suppressed: boolean, vol: number, dest: AudioNode, placed: boolean) {
    const { ctx, bank } = this;
    if (!bank) return;
    const now = ctx.currentTime, quiet = `${gun}_quiet`, name = suppressed && SHOT_TAKES[quiet] ? quiet : SHOT_TAKES[gun] ? gun : 'service';
    const { level, takes } = SHOT_TAKES[name]!;
    let i = Math.floor(Math.random() * takes.length);
    if (i === this.last.get(name)) i = (i + 1) % takes.length;
    this.last.set(name, i);
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = placed ? this.mono : bank.buf;
    g.gain.value = vol * level;
    let long = takes[i]![1];
    if (placed && long < SLOW && long > PLACED_FADE[1]) {
      g.gain.setValueAtTime(vol * level, now + PLACED_FADE[0]);
      g.gain.linearRampToValueAtTime(0, now + (long = PLACED_FADE[1]));
    }
    src.connect(g).connect(dest);
    src.start(now, takes[i]![0] + bank.shift, long);
  }
}
