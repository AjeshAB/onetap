import type { CueKind } from '../render/HandMoves.ts';
import { loadBank, type Bank } from './bank.ts';
import { GUN_TAKES, type GunTake } from './gunTakes.ts';

/**
 * Hands on guns and knives: bolts, slides, catches, blades and what they hit, and the tick that says
 * you hit somebody. Cut from real guns by scripts/gun-foley.py, close and dry (owner, 2026-12-22: "gun reload asmr
 * vibe", nothing that rings). All in one file; every gun has its own mechanism.
 */
export const FOLEY_URL = '/audio/guns.mp3';

/** What the hands and the gun do. `cycle`: the action working by itself, under a shot (its bolt going home). */
export type HandSound = CueKind | 'cycle' | 'dry' | 'raise' | 'lower';

/** Per weapon: the set its takes are named after (or the plain one, if the set hasn't got it), pitch, and level. */
const SETS: Record<string, readonly [set: string, pitch: number, level: number]> = {
  service: ['pistol', 1, 0.95], whisper: ['pistol', 0.9, 0.62], g18: ['pistol', 1.12, 0.95],
  handcannon: ['deagle', 1, 1.05], sixer: ['rev', 1, 1],
  longbow: ['bolt', 0.94, 1.1], sparrow: ['light', 1, 1],
  butterfly: ['bali', 1, 1], combat: ['blade', 1, 1], tanto: ['blade', 1.08, 0.9], tomahawk: ['axe', 1, 1],
};
/** Where it is: the left hand's work a little left of you, the bolt a little right. Close up, that's most of the pleasure. */
const PAN: Partial<Record<HandSound, number>> = { back: 0.2, home: 0.16, open: 0.18, shut: 0.14, slap: -0.12, cases: 0.4 };
/** From falling out of the gun to the floor (s). */
const FALL = 0.4;

export class GunFoley {
  private bank: Bank | null = null;
  private last = new Map<string, number>();
  /** Started, but not landed yet: a move that's cut short takes them with it. */
  private due: { src: AudioBufferSourceNode; g: GainNode; at: number }[] = [];

  /** Unpacked and ready to play (or not to be had). */
  readonly ready: Promise<void>;

  constructor(private ctx: AudioContext) {
    this.ready = loadBank(ctx, FOLEY_URL).then((b) => void (this.bank = b));
  }

  /** What `weapon` sounds like doing that. */
  hand(weapon: string, what: HandSound, dest: AudioNode, gain: number, within = 0) {
    const [set, pitch, level] = SETS[weapon] ?? SETS.service!;
    let take: string = `${set}_${what}`;
    if (what === 'cases') take = 'floor_brass';
    else if (!(take in GUN_TAKES)) take = what;
    if (!(take in GUN_TAKES)) return;
    if (what === 'cases') within += FALL;
    this.play(take as GunTake, dest, gain * level, { rate: pitch, within, stays: what === 'cases' || what === 'cycle', pan: PAN[what] ?? 0 });
  }

  /** One take, never the one before; its hit lands in `within` seconds (what leads up to it starts earlier). */
  play(name: GunTake, dest: AudioNode, gain: number, o: { rate?: number; within?: number; pan?: number; stays?: boolean } = {}) {
    const { ctx, bank } = this;
    if (!bank) return;
    const takes: readonly (readonly [number, number, number])[] = GUN_TAKES[name];
    let i = Math.floor(Math.random() * takes.length);
    if (i === this.last.get(name)) i = (i + 1) % takes.length;
    this.last.set(name, i);
    const [at, len, lead] = takes[i]!, rate = (o.rate ?? 1) * (0.975 + Math.random() * 0.05), now = ctx.currentTime;
    const hit = now + (o.within ?? 0);
    let start = hit - lead / rate, from = 0;
    if (start < now) {
      from = (now - start) * rate; // (too late for all of it: in the middle of what leads up to it)
      start = now;
    }
    if (from >= len) return;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = bank.buf;
    src.playbackRate.value = rate;
    const level = gain * (0.92 + Math.random() * 0.16);
    if (from > 0) {
      g.gain.setValueAtTime(0, start);
      g.gain.linearRampToValueAtTime(level, start + 0.003);
    } else g.gain.value = level;
    src.connect(g);
    if (o.pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = o.pan;
      g.connect(p).connect(dest);
    } else g.connect(dest);
    src.start(start, at + bank.shift + from, len - from);
    if (o.stays) return;
    const due = this.due;
    let n = 0;
    for (const d of due) if (d.at > now) due[n++] = d;
    due.length = n;
    due.push({ src, g, at: hit });
  }

  /** The hands stopped what they were doing: whatever hasn't landed yet won't. */
  hush() {
    const now = this.ctx.currentTime;
    for (const d of this.due) {
      if (d.at <= now + 0.015) continue;
      d.g.gain.cancelScheduledValues(now);
      d.g.gain.setTargetAtTime(0, now, 0.008);
      d.src.stop(now + 0.05);
    }
    this.due.length = 0;
  }
}
