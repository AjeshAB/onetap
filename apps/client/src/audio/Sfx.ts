import { OPEN_AIR, type AcousticEnv, type Surface } from '@blockops/shared';
import { fetchBytes, takeBytes } from '../assets/Cache.ts';
import type { CueKind } from '../render/HandMoves.ts';
import type { SplashKind } from '../render/Water.ts';
import { FOLEY_URL, GunFoley } from './GunFoley.ts';
import { GunShots, SHOTS_URL } from './GunShots.ts';
import type { GunTake } from './gunTakes.ts';

/** What a footstep sounds like, by the map surface under it. */
export type StepKind = 'grass' | 'sand' | 'wood' | 'stone' | 'metal';
export function stepKindOf(s: Surface | undefined): StepKind {
  switch (s) {
    case 'grass': return 'grass';
    case 'sand': return 'sand';
    case 'wood': case 'crate': return 'wood';
    case 'metal': return 'metal';
    default: return 'stone'; // concrete, stone, tile, brick, plaster, flat, unknown
  }
}

/** The cannon: people should hear it and be scared (owner), so it carries across the whole map. */
const CANNON = 'longbow';
/**
 * Guns that carry: from how far they start to fade, and how far off the air has taken all it takes (m); every other gun: 10, 70.
 */
const CARRIES: Record<string, readonly [number, number]> = { [CANNON]: [18, 140] };

/**
 * Footsteps are RECORDED (Kenney "Impact Sounds", CC0, in /audio/steps/): synthesised ones sounded shrill and fake
 * (owner). The approach follows Minecraft's Presence Footsteps mod (ideas only, none of its files): several takes per
 * surface, never the same take twice in a row, a little pitch / level variation every step, heavier when running and
 * landing, and extra layers on some surfaces (a clink on metal).
 */
const STEP_SET = (name: string) => [0, 1, 2, 3, 4].map((i) => `${name}_00${i}`);
const STEP_SOUNDS: Record<StepKind, { takes: string[]; rate: number; gain: number; layer?: { takes: string[]; rate: number; gain: number } }> = {
  stone: { takes: STEP_SET('footstep_concrete'), rate: 1, gain: 0.33 },
  wood: { takes: STEP_SET('footstep_wood'), rate: 1, gain: 0.18 },
  grass: { takes: STEP_SET('footstep_grass'), rate: 0.86, gain: 0.29 },
  // Sand: the soft grass takes, a touch brighter than grass. NEVER the snow takes: they crackle like a blown speaker (owner).
  sand: { takes: STEP_SET('footstep_grass'), rate: 1.04, gain: 0.3 },
  metal: { takes: STEP_SET('footstep_concrete'), rate: 1.02, gain: 0.28, layer: { takes: STEP_SET('impactMetal_light'), rate: 1.1, gain: 0.18 } },
};

/** A knife through the air: which takes, their pitch, how loud, and how long until it's at its loudest (s). */
const SWINGS: Record<string, readonly [GunTake, number, number, number]> = {
  butterfly: ['swish', 1.12, 0.8, 0.12],
  combat: ['swish', 1, 0.95, 0.11],
  tanto: ['swish', 0.9, 1, 0.13],
  tomahawk: ['swish_low', 0.95, 1.2, 0.15],
};
/** Hands on guns and knives (GunFoley.ts): well under your own shots, well over your steps. */
const HAND_GAIN = 0.75;
/** The gun's own action under its shot: a rattle of steel you feel more than hear. */
const CYCLE_GAIN = 0.22, CYCLE_SUPPRESSED = 0.4;

/** Water (scripts/water-takes.py): recorded too, CC0, in /audio/water/. */
const TAKES = (name: string, n: number) => Array.from({ length: n }, (_, i) => `water/${name}_${i}`);
const WATER = { bullet: TAKES('hit', 4), drop: TAKES('drop', 6), step: TAKES('step', 8), out: TAKES('out', 6), drips: ['water/drips'] };
/** The drips are one recording this long (s); a piece from anywhere in it plays. */
const DRIPS = 12.8;
/** Someone walking through deep water: 30 s that go round without a seam, and where that part is in the file. */
const WADE_URL = '/audio/water/wading.mp3', WADE_LOOP = [0.2, 30.2] as const;

/** Gunfire is this much louder than everything else. */
const GUN_GAIN = 1.7;
/** Right by a club's speakers, other people's sounds (and their suppressed shots) lose this much (dB): see musicNoise. */
const DROWNED = 21, DROWNED_SUPPRESSED = 45;
/** Behind a whole building a sound loses this much (dB) and everything above this (Hz); a thin wall is about half of it. */
const WALL_LOSS = 7, WALL_CUT = 750;
/** The same (Hz) while a club's music plays: its bass hides just what a wall leaves of a shot, so walls let more through there. */
const WALL_CUT_CLUB = 1200;
/** Music takes no more of a sound's treble than this (Hz): its own bass is right below, and a shot left with only that is gone. */
const MUSIC_CUT = 900;

/**
 * Reverb (docs/design/ACOUSTICS.md): three convolution reverbs of different lengths, fed by every sound in
 * proportion to the baked sound map at its source and at the listener. Lengths in seconds.
 */
const REVERB_DECAYS = [0.45, 1.0, 1.9];
/** Overall reverb level. */
const REVERB_GAIN = 0.9;
/**
 * Your footsteps and landings send this much more into the room than other sounds: they're ~16 dB quieter than a
 * shot, so at the normal send their tail fell below hearing (owner: "can't tell the reverb on footsteps"). Out in
 * the open `wet` is ~0.05, so this only shows where there's a room: arcades, corridors, the club's back rooms.
 */
const FOLEY_SEND = 4;
/** All footsteps and landings (owner: steps drowned out other players' shots; −8 dB). */
const STEP_GAIN = 0.4;
/** Wading, next to a footstep. */
const WADE_GAIN = 0.95;
/**
 * A budget on positional sounds (owner, 2026-12-16: in the busiest games the audio cut out for some players).
 * Each one is a little graph of its own (panner, filter, gain, up to three reverb sends), and enough of
 * them at once make the browser's audio thread fall behind and drop out. Counted as
 * live for LIVE_FOR s after they start; past LIVE_BUSY the least important ones (far shots)
 * are skipped, past LIVE_MAX everything positional is.
 */
const LIVE_FOR = 1.2, LIVE_BUSY = 48, LIVE_MAX = 90;
/** What music that plays in the world needs (ClubMusic): the context, the way out and the rooms (short to long). */
export interface MusicRoom { ctx: AudioContext; dest: AudioNode; reverbs: AudioNode[] }
/** What a place does to a sound there, as you hear it: how loud (not counting the distance), how dull (Hz), how much of it goes into each of the rooms. */
export interface Aim { gain: number; cut: number; sends: number[] }
/** Audio buffer asked for off Windows (s): see unlock(). */
const AUDIO_LATENCY = 0.02;
/** Cap on any one send, so a very live room doesn't drown the dry step. */
const MAX_SEND = 4;
/** Weights of the three reverbs for a decay time (smooth blend between neighbours). */
function reverbWeights(decay: number, out: number[]) {
  const d = REVERB_DECAYS;
  out[0] = out[1] = out[2] = 0;
  if (decay <= d[0]!) out[0] = 1;
  else if (decay >= d[2]!) out[2] = 1;
  else {
    const k = decay < d[1]! ? 0 : 1;
    const f = (decay - d[k]!) / (d[k + 1]! - d[k]!);
    out[k] = 1 - f;
    out[k + 1] = f;
  }
  return out;
}
const dbGain = (db: number) => Math.pow(10, db / 20);

/**
 * Everything you hear but the music. Guns, hands, steps and water are recordings (whose: CREDITS.md); the rest is made
 * here with WebAudio.
 * Other players' shots are positional (PannerNode at the shooter + a listener that follows
 * the camera), so you can hear where fire comes from.
 */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  /**
   * Sounds that happen where you are (your steps, reloads, your own shots): dry to the master + sends into the
   * reverbs set from the sound map at your position (updated in setListener). Loudness boost of tight spaces too.
   */
  private near: GainNode | null = null;
  private nearSends: GainNode[] = [];
  /** Footsteps and landings: like `near`, with a much stronger reverb send (FOLEY_SEND). */
  private foley: GainNode | null = null;
  private foleySends: GainNode[] = [];
  private reverbs: ConvolverNode[] = [];
  /** Where the listener is, and what it sounds like there (for other sounds' reverb + occlusion). */
  private lx = 0;
  private ly = 0;
  private lz = 0;
  private lis: AcousticEnv = { ...OPEN_AIR };
  private lisSent: AcousticEnv = { wet: -1, decay: 0, boost: 0, hard: 0 };
  private tmpEnv: AcousticEnv = { ...OPEN_AIR };
  private tmpW = [0, 0, 0];
  /** The map's sound map (set by Game). */
  envAt: (x: number, y: number, z: number, out: AcousticEnv) => AcousticEnv = (_x, _y, _z, out) => Object.assign(out, OPEN_AIR);
  /** How much of the map is between the listener and (x, y, z): 0 nothing, 0.5 a thin wall, 1 a building. (set by Game) */
  wallAt: (x: number, y: number, z: number) => number = () => 0;
  private noiseBuf: AudioBuffer | null = null;
  /** Hands on guns and knives, and what your shots tell you. */
  private guns: GunFoley | null = null;
  private shots: GunShots | null = null;
  private volume = 0.6;
  /** Alternates each step (left / right foot sound a little different). */
  private foot = 0;
  /** Decoded footstep recordings, by file name; the last take used per surface (never repeat it). */
  private stepBufs = new Map<string, AudioBuffer>();
  private lastTake = new Map<string, number>();

  /** Must be called from a user gesture (browser autoplay policy). */
  unlock() {
    if (!this.ctx) {
      // A bigger audio buffer off Windows (2026-12-17: sound cut out in busy fights on friends' M4 / M5 Macs).
      // Chrome on a Mac asks for the smallest buffer the hardware takes (128 frames, ~2.7 ms), so one slow moment on the
      // audio thread (a burst of shots) is a dropout. Windows never goes under 10 ms, which is why it never
      // glitched there. 20 ms gives Macs that slack and more; the delay is too small to notice under a gunshot.
      const win = /Windows/i.test(navigator.userAgent);
      this.ctx = win ? new AudioContext() : new AudioContext({ latencyHint: AUDIO_LATENCY });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      // Limiter on the way out, so a burst of loud gunfire doesn't clip
      const limit = this.ctx.createDynamicsCompressor();
      limit.threshold.value = -3; // a safety net for stacked shots, not a squasher (it was -8)
      limit.knee.value = 3;
      limit.ratio.value = 12;
      limit.attack.value = 0.003;
      limit.release.value = 0.15;
      this.out = this.ctx.createGain();
      this.master.connect(limit).connect(this.out).connect(this.ctx.destination);
      // Reverbs (generated impulse responses) and the "near" bus that feeds them
      this.near = this.ctx.createGain();
      this.near.connect(this.master);
      this.foley = this.ctx.createGain();
      this.foley.connect(this.master);
      for (const decay of REVERB_DECAYS) {
        const conv = this.ctx.createConvolver();
        conv.buffer = this.impulse(decay);
        conv.connect(this.master);
        this.reverbs.push(conv);
        const send = this.ctx.createGain();
        send.gain.value = 0;
        this.near.connect(send).connect(conv);
        this.nearSends.push(send);
        const fsend = this.ctx.createGain();
        fsend.gain.value = 0;
        this.foley.connect(fsend).connect(conv);
        this.foleySends.push(fsend);
      }
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.loadSteps();
      this.guns = new GunFoley(this.ctx);
      this.shots = new GunShots(this.ctx);
      this.waterMap(this.wadeWanted);
    }
    if (!this.held) void this.ctx.resume();
  }

  /** Everything that sounds stands still (a paused replay), or goes on. */
  hold(on: boolean) {
    this.held = on;
    if (on) void this.ctx?.suspend();
    else void this.ctx?.resume();
  }
  private held = false;
  /** The very end of it all, after the limiter. */
  private out: GainNode | null = null;

  /**
   * Keep what comes out from now on (a replay's clip). Always as loud as the game is at its default volume: what you hear meanwhile is
   * still at yours, also when that is nothing.
   */
  async tape(): Promise<{ ctx: AudioContext; cut(from: number, secs: number): AudioBuffer; close(): void } | null> {
    const { ctx, master, out } = this;
    if (!ctx || !master || !out || !ctx.audioWorklet) return null;
    await ctx.resume();
    if (!this.tapeCode) {
      const src = "registerProcessor('tape', class extends AudioWorkletProcessor { constructor() { super(); this.port.onmessage = () => (this.over = true); } process([i]) { if (i.length) this.port.postMessage([currentTime, i[0], i[1] ?? i[0]]); return !this.over; } });";
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      this.tapeCode = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    }
    await this.tapeCode;
    const loud = 0.6, node = new AudioWorkletNode(ctx, 'tape', { numberOfOutputs: 0 }), got: [number, Float32Array, Float32Array][] = [];
    node.port.onmessage = (e) => got.push(e.data as [number, Float32Array, Float32Array]);
    // (In front of the last knob: the recording is at `loud`, the speakers at your volume)
    const before = ctx.createGain();
    out.disconnect();
    out.connect(node);
    out.connect(before).connect(ctx.destination);
    master.gain.value = loud;
    before.gain.value = this.volume / loud;
    return {
      ctx,
      cut(from, secs) {
        const rate = ctx.sampleRate, n = Math.round(secs * rate), b = ctx.createBuffer(2, n, rate);
        for (const [t, l, r] of got) {
          const at = Math.round((t - from) * rate);
          if (at + l.length <= 0 || at >= n) continue;
          const skip = Math.max(0, -at), take = Math.min(l.length, n - at);
          b.getChannelData(0).set(l.subarray(skip, take), at + skip);
          b.getChannelData(1).set(r.subarray(skip, take), at + skip);
        }
        return b;
      },
      close: () => {
        node.port.onmessage = null;
        node.port.postMessage(0); // (it's done: without this it would go on listening for as long as the page is open)
        out.disconnect();
        before.disconnect();
        out.connect(ctx.destination);
        master.gain.value = this.volume;
      },
    };
  }
  private tapeCode: Promise<void> | null = null;

  /** Nothing is heard of what happens until it's switched off (a replay running through six seconds at once). */
  hush(on: boolean) {
    this.hushed = on;
  }
  private hushed = false;

  /** The guns can be heard (downloaded at least, if the audio isn't on yet): a match waits for this. */
  async gunsReady() {
    await (this.shots ? Promise.all([this.shots.ready, this.guns!.ready]) : preloadSteps());
  }

  /** For the menu music: the AudioContext and where to plug in (the master, so the main volume applies). */
  musicOut(): { ctx: AudioContext; dest: AudioNode } | null {
    return this.ctx && this.master && !this.hushed && this.ctx.state === 'running' ? { ctx: this.ctx, dest: this.master } : null;
  }

  /** For music that comes from somewhere in the map (ClubMusic). Null until the audio is unlocked. */
  musicRoom(): MusicRoom | null {
    const m = this.musicOut();
    return m && { ...m, reverbs: this.reverbs };
  }
  /** A sound you must hear is about to play: music in the world steps back (`k` of it left, for `secs`). Set by Game. */
  duckMusic: (k: number, secs: number) => void = () => {};
  /**
   * How much of everything else a club's music covers at a place, 0..1 (ClubMusic; 0 on every other map). Set by Game.
   * Owner: "right next to the massive speakers, even regular fire is barely audible". A screen's speakers can't do that by
   * level alone (the song has next to nothing above 2 kHz, where a shot cracks), so the other sounds sink under it, the way
   * ears do it in a real club.
   */
  musicNoise: (x: number, y: number, z: number) => number = () => 0;
  /** The same where you are. */
  private noiseHere = 0;
  /** Is a club's music playing at all, 0..1 (0 in its blackout, and on every other map). Set by Game. */
  musicPower: () => number = () => 0;

  setVolume(v: number) {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  /** Move the listener to the camera (call once per frame). Forward/up are unit vectors. */
  setListener(px: number, py: number, pz: number, fx: number, fy: number, fz: number, ux: number, uy: number, uz: number) {
    if (!this.ctx) return;
    this.lx = px;
    this.ly = py;
    this.lz = pz;
    this.noiseHere = this.musicNoise(px, py, pz);
    this.updateNearEnv();
    const l = this.ctx.listener;
    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setValueAtTime(px, t);
      l.positionY.setValueAtTime(py, t);
      l.positionZ.setValueAtTime(pz, t);
      l.forwardX.setValueAtTime(fx, t);
      l.forwardY.setValueAtTime(fy, t);
      l.forwardZ.setValueAtTime(fz, t);
      l.upX.setValueAtTime(ux, t);
      l.upY.setValueAtTime(uy, t);
      l.upZ.setValueAtTime(uz, t);
    } else {
      // Older Safari: deprecated setters.
      (l as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(px, py, pz);
      (l as unknown as { setOrientation(...a: number[]): void }).setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  /** Your surroundings changed: re-aim the reverb sends and loudness of the sounds around you. */
  private updateNearEnv() {
    const e = this.envAt(this.lx, this.ly, this.lz, this.lis);
    const s = this.lisSent;
    if (Math.abs(e.wet - s.wet) < 0.02 && Math.abs(e.decay - s.decay) < 0.05 && Math.abs(e.boost - s.boost) < 0.2) return;
    Object.assign(s, e);
    const t = this.ctx!.currentTime;
    const w = reverbWeights(e.decay, this.tmpW);
    for (let k = 0; k < 3; k++) {
      this.nearSends[k]!.gain.setTargetAtTime(e.wet * w[k]! * REVERB_GAIN, t, 0.2);
      this.foleySends[k]!.gain.setTargetAtTime(Math.min(MAX_SEND, e.wet * w[k]! * REVERB_GAIN * FOLEY_SEND), t, 0.2);
    }
    this.near!.gain.setTargetAtTime(dbGain(e.boost * 0.8), t, 0.2);
    this.foley!.gain.setTargetAtTime(dbGain(e.boost * 0.5), t, 0.2); // tight spaces make steps a little louder too
  }

  /**
   * A generated room impulse response: a few early reflections, then a dense noise tail that decays over `decay`
   * seconds and loses its highs as it goes (stereo, decorrelated).
   */
  private impulse(decay: number): AudioBuffer {
    const c = this.ctx!;
    const sr = c.sampleRate;
    const len = Math.floor(sr * (decay * 1.25 + 0.05));
    const buf = c.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const env = Math.exp((-6.9 * t) / decay);
        // Highs die first: the smoothing grows with time
        const a = Math.min(0.92, 0.15 + (t / decay) * 0.8);
        lp = lp * a + (Math.random() * 2 - 1) * (1 - a);
        d[i] = lp * env * (t < 0.006 ? t / 0.006 : 1);
      }
      // Early reflections: a handful of distinct echoes, sooner and closer together in small rooms
      for (let k = 0; k < 6; k++) {
        const at = Math.floor(sr * (0.004 + (k + Math.random()) * decay * 0.018));
        if (at < len) d[at]! += (Math.random() < 0.5 ? -1 : 1) * (0.5 - k * 0.06);
      }
    }
    return buf;
  }

  /**
   * A panner at a world position (equal-power: cheap; we do our own distance falloff), plus the room:
   *  - reverb from the sound map at the source and at the listener (a shot in a tunnel booms, wherever you are)
   *  - loudness boost when it's fired in a tight space you're also in
   *  - occlusion: earth or a wall in between → dull and quieter, by how much of it there is
   *  - `under`: how much a club's music covers it (dB)
   *  - `out`: where it goes, if not straight out
   */
  /** The panner and air filter the last spatial() made (for sounds that follow their source: a runner's scream). */

  /** Start times (ctx seconds) of positional sounds still counted as live, oldest first. */
  private live: number[] = [];
  /** How many positional sounds are live now. */
  private liveCount(): number {
    const now = this.ctx?.currentTime ?? 0;
    let k = 0;
    while (k < this.live.length && this.live[k]! < now - LIVE_FOR) k++;
    if (k) this.live.splice(0, k);
    return this.live.length;
  }
  /** The same, for the F3 panel. */
  get playing(): number {
    return this.liveCount();
  }
  /** Too much going on for a sound of this kind? (`minor`: far shots.) */
  private overBudget(minor: boolean): boolean {
    const n = this.liveCount();
    return n >= LIVE_MAX || (minor && n >= LIVE_BUSY);
  }

  /**
   * How much a club's music takes off a sound from there (dB). It grows with distance: whatever is right next to you gets
   * through, further off it drops away quickly but never at a stroke. By the speakers little does either way.
   */
  private covered(x: number, y: number, z: number): number {
    const n = this.noiseHere ** 3;
    if (n < 0.001) return 0;
    const far = Math.min(1, Math.max(0, Math.hypot(x - this.lx, y - this.ly, z - this.lz) - 2) / 14), near = 0.25 + 0.5 * n;
    return DROWNED * n * (near + (1 - near) * far);
  }

  private readonly aimed: Aim = { gain: 1, cut: 12000, sends: [0, 0, 0] };
  /** What the surroundings of (x, y, z), yours and what's in between make of a sound there (see `spatial`). */
  private from(x: number, y: number, z: number, muffle: number, under: number, wall: number, out: Aim): Aim {
    const src = this.envAt(x, y, z, this.tmpEnv);
    const lis = this.lis;
    const dist = Math.hypot(x - this.lx, y - this.ly, z - this.lz);
    const wet = Math.min(1, (0.55 * src.wet + 0.45 * lis.wet) * (1 + 0.3 * wall)) * REVERB_GAIN;
    const decay = 0.6 * src.decay + 0.4 * lis.decay;
    const boost = src.boost * Math.min(1, lis.wet / 0.45);
    // Far shots lose their high end (air absorption) — also helps judge distance. Through earth: much duller.
    const air = 12000 - 9500 * muffle, cut = WALL_CUT + (WALL_CUT_CLUB - WALL_CUT) * this.musicPower();
    const clear = air * (Math.min(cut, air) / air) ** wall;
    out.cut = Math.max(Math.min(MUSIC_CUT, clear), clear * 2 ** (-under / 9)); // (loud music: only the thump is left)
    out.gain = dbGain(boost - under - WALL_LOSS * wall);
    // Reverb: the farther away, the more of what you hear is the room (sent before the panner: reverb is diffuse)
    const w = reverbWeights(decay, this.tmpW);
    const far = 1 / (1 + dist / 25);
    for (let k = 0; k < 3; k++) out.sends[k] = w[k]! * wet < 0.01 ? 0 : w[k]! * wet * far;
    return out;
  }

  private spatial(x: number, y: number, z: number, muffle: number, ref = 10, rolloff = 0.8, under = this.covered(x, y, z), out: AudioNode = this.master!): AudioNode {
    const c = this.ctx!;
    this.live.push(c.currentTime);
    const { gain, cut, sends } = this.from(x, y, z, muffle, under, this.wallAt(x, y, z), this.aimed);
    const p = c.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = ref; // other players' shots carry (10): you must hear them over your own steps (owner)
    p.rolloffFactor = rolloff;
    p.maxDistance = 200;
    if (p.positionX) {
      p.positionX.value = x;
      p.positionY.value = y;
      p.positionZ.value = z;
    } else {
      (p as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(x, y, z);
    }
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cut;
    const g = c.createGain();
    g.gain.value = gain;
    lp.connect(g).connect(p).connect(out);
    for (let k = 0; k < 3; k++) {
      if (!sends[k]) continue;
      const send = c.createGain();
      send.gain.value = sends[k]!;
      g.connect(send).connect(this.reverbs[k]!);
    }
    return lp;
  }

  private noise(dur: number, freq: number, q: number, gain: number, type: BiquadFilterType = 'bandpass', delay = 0, dest?: AudioNode) {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(dest ?? this.near!);
    src.start(t, Math.random() * 0.3, dur + 0.05);
  }

  private tone(freq: number, dur: number, gain: number, type: OscillatorType = 'sine', endFreq?: number, delay = 0, dest?: AudioNode) {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest ?? this.near!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private get ok() {
    return this.ctx !== null && !this.hushed && this.ctx.state === 'running';
  }

  /** My own shot (centred). `gun` = weapon id (each has its own voice). */
  shot(gun: string, suppressed = false) {
    if (!this.ok) return;
    // Its own action under the bang: the slide going home.
    this.guns!.hand(gun, 'cycle', this.near!, suppressed ? CYCLE_SUPPRESSED : CYCLE_GAIN, 0.035);
    this.shots!.fire(gun, suppressed, GUN_GAIN * dbGain(-(suppressed ? 18 : 8) * this.noiseHere ** 2), this.near!, false);
  }

  /** Another player's shot at a world position: panned + distance falloff + air muffling. */
  shotAt(x: number, y: number, z: number, dist: number, gun: string, suppressed = false) {
    if (suppressed && dist > 40) return; // (it doesn't carry far)
    const carries = suppressed ? undefined : CARRIES[gun];
    if (!this.ok || this.overBudget(dist > 30 && !carries)) return;
    let under = this.covered(x, y, z);
    if (suppressed) {
      // The music and the shot reach you by the same way, so one that drowns where it is fired is drowned everywhere.
      const far = Math.min(1, dist / 10);
      under = DROWNED_SUPPRESSED * Math.max(this.noiseHere * (0.3 + 0.7 * far), this.musicNoise(x, y, z) * far);
      under += 20 * Math.max(0, (dist - 22) / 18) ** 2; // the last of it fades out
      if (under > 40) return;
    } else if (dist < 30 && this.noiseHere < 0.5) this.duckMusic(0.7, 0.15);
    const [near, air] = carries ?? [10, 70];
    const at = this.spatial(x, y, z, Math.min(1, dist / air), near, 0.8, under);
    this.shots!.fire(gun, suppressed, GUN_GAIN, at, true);
  }

  /** A gain stage in front of `dest` (for sounds that must stand out). */
  private boosted(dest: AudioNode, k: number): AudioNode {
    const g = this.ctx!.createGain();
    g.gain.value = k;
    g.connect(dest);
    return g;
  }

  /** Can't do that : a low double buzz. */
  denied() {
    if (!this.ok) return;
    const d = this.boosted(this.near!, 2.2);
    this.tone(150, 0.16, 0.35, 'square', 140, 0, d);
    this.tone(115, 0.22, 0.35, 'square', 105, 0.14, d);
  }

  /** Your knife through the air. */
  swing(id: string, stab: boolean) {
    if (!this.ok) return;
    const [take, rate, gain, peak] = SWINGS[id] ?? SWINGS.butterfly!;
    this.guns!.play(take, this.near!, HAND_GAIN * gain, { rate: rate * (stab ? 1.12 : 1), within: stab ? peak * 0.8 : peak, pan: stab ? 0 : 0.15 });
  }

  /** A blade landing: in somebody, deep in somebody (a stab, a kill), or on a wall. With a place: somebody else's. */
  knifeHit(what: 'flesh' | 'flesh_deep' | 'wall', within = 0, at?: { x: number; y: number; z: number }) {
    if (!this.ok) return;
    const dist = at ? Math.hypot(at.x - this.lx, at.y - this.ly, at.z - this.lz) : 0;
    if (dist > 25) return;
    this.guns!.play(what, at ? this.spatial(at.x, at.y, at.z, Math.min(1, dist / 40), 3, 1.4) : this.near!, at ? 0.9 : 0.75, { within, stays: true });
  }

  /**
   * What the hands do to a gun or a knife (HandMoves.ts): reloads, bolts, pumps, catches. It lands `within` seconds; what
   * leads up to it (a magazine sliding up) comes before. `side`: which of the Twins (1 right, -1 left).
   */
  handling(weapon: string, kind: CueKind, k = 1, within = 0) {
    if (this.ok) this.guns!.hand(weapon, kind, this.near!, HAND_GAIN * k, within);
  }
  /** The hands were interrupted. */
  hushHands() {
    this.guns?.hush();
  }
  /** The gun up to your eye, or back down. */
  aim(up: boolean, weapon: string) {
    if (this.ok) this.guns!.hand(weapon, up ? 'raise' : 'lower', this.near!, HAND_GAIN * 0.8);
  }

  /** You hit somebody: a dry knock; on the head it cracks. Interface sounds: no room around them. */
  hit(head: boolean) {
    if (this.ok) this.guns!.play(head ? 'headshot' : 'hit', this.master!, head ? 0.75 : 0.6, { stays: true });
  }
  /** Multi-kill / streak stinger: a rising arpeggio, longer and higher for bigger ones (level 2 = double …). */
  streak(level: number) {
    if (!this.ok) return;
    const notes = [262, 330, 392, 523, 659, 784]; // (an octave down since 2026-12-23, and no chime on top: nothing rings like glass)
    const n = Math.min(notes.length, Math.max(2, level + 1));
    for (let i = 0; i < n; i++) this.tone(notes[i]!, 0.14, 0.26, 'triangle', undefined, 0.09 + i * 0.07, this.master!);
    this.tone(notes[n - 1]!, 0.3, 0.2, 'triangle', undefined, 0.09 + n * 0.07, this.master!);
  }

  /** A chat line came in: a soft blip. */
  chat() {
    if (!this.ok) return;
    this.tone(1046, 0.05, 0.06, 'sine', undefined, 0, this.master!);
    this.tone(1568, 0.07, 0.05, 'sine', undefined, 0.05, this.master!);
  }

  /** You killed somebody: a punch, and two knocks going up. */
  kill() {
    if (this.ok) this.guns!.play('kill', this.master!, 0.66, { stays: true });
  }
  /** The trigger on an empty gun (or a switch on it). */
  dry(weapon = '') {
    if (this.ok) this.guns!.hand(weapon, 'dry', this.near!, HAND_GAIN);
  }

  /** Screwing a suppressor on, clicking a laser onto a rail. */
  attach() {
    if (this.ok) this.guns!.play('screw', this.near!, HAND_GAIN);
  }

  jump() {
    if (!this.ok) return;
    this.noise(0.08, 500, 1, 0.12, 'lowpass');
  }
  land(strength: number, kind: StepKind = 'stone') {
    if (!this.ok) return;
    this.noise(0.12, 300, 1, Math.min(0.4, 0.08 + strength * 0.02), 'lowpass');
    // Both feet coming down on the surface: a lower, heavier take
    const def = STEP_SOUNDS[kind], hard = STEP_GAIN * Math.min(1.4, 0.7 + strength * 0.05);
    this.playTake(def.takes, def.rate * 0.85, def.gain * hard);
  }

  private loadSteps() {
    this.loadTakes(stepNames());
  }
  private loadTakes(names: Iterable<string>) {
    const c = this.ctx!;
    for (const n of names)
      void takeBytes(stepUrl(n))
        .then((b) => (b ? c.decodeAudioData(b) : Promise.reject(new Error(n))))
        .then((buf) => this.stepBufs.set(n, buf))
        .catch(() => {}); // missing file: that take is skipped
  }

  /** One take from a set, never the one played last time, at a pitch / level. */
  private playTake(takes: string[], rate: number, gain: number, dest: AudioNode = this.foley!, delay = 0) {
    const c = this.ctx!;
    const key = takes[0]!;
    let i = Math.floor(Math.random() * takes.length);
    if (i === this.lastTake.get(key)) i = (i + 1) % takes.length;
    this.lastTake.set(key, i);
    const buf = this.stepBufs.get(takes[i]!);
    if (!buf) return false;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = gain;
    src.connect(g).connect(dest);
    src.start(delay ? c.currentTime + delay : 0);
    return true;
  }

  /**
   * A footstep by surface (see STEP_SOUNDS). `running`: a heavier, slightly louder step.
   */
  step(kind: StepKind = 'stone', running = false) {
    if (!this.ok) return;
    this.foot ^= 1;
    const def = STEP_SOUNDS[kind];
    const rate = def.rate * (this.foot ? 1.02 : 0.98) * (0.95 + Math.random() * 0.08);
    const gain = def.gain * STEP_GAIN * dbGain(-10 * this.noiseHere) * (running ? 1.15 : 0.85) * (0.85 + Math.random() * 0.25);
    if (!this.playTake(def.takes, rate, gain)) this.noise(0.08, 260, 0.8, 0.12, 'lowpass', 0, this.foley!); // not loaded yet: a soft thud
    const l = def.layer;
    if (l) this.playTake(l.takes, l.rate * (0.95 + Math.random() * 0.1), l.gain * gain);
  }

  private lastHit = 0;
  private wadeBuf: AudioBuffer | null = null;
  private wadeWanted = false;
  private legs: { src: AudioBufferSourceNode; g: GainNode }[] = [];
  private wadeT = 0;
  private wadeQuiet = 0;
  private stride = 0;
  /** This map has water: get its sounds ready. */
  waterMap(on: boolean) {
    this.wadeWanted = on;
    if (!on || !this.ctx || this.wadeBuf) return;
    const c = this.ctx;
    this.loadTakes(waterNames());
    void takeBytes(WADE_URL)
      .then((b) => (b ? c.decodeAudioData(b) : null))
      .then((buf) => { this.wadeBuf = buf; })
      .catch(() => {});
  }

  /**
   * Your legs in the water, every frame: `speed` (m/s), 0 = standing still or not in it. One long recording, played twice
   * from different places at slightly different speeds, one for each leg, and each swells as its leg pushes through. So
   * the rhythm is your stride and what you hear in it is never the same again (owner: the first version, a snippet per
   * step, looped too early).
   */
  wading(speed: number) {
    if (!this.ok || !this.wadeBuf) return;
    const c = this.ctx!, t = c.currentTime, dt = Math.min(0.1, t - this.wadeT);
    this.wadeT = t;
    if (speed < 0.4) {
      if (!this.legs.length) return;
      if (this.wadeQuiet === 0) {
        this.wadeQuiet = t;
        for (const l of this.legs) { l.g.gain.cancelScheduledValues(t); l.g.gain.setTargetAtTime(0, t, 0.15); }
      } else if (t - this.wadeQuiet > 1.2) {
        for (const l of this.legs) l.src.stop();
        this.legs.length = 0;
      }
      return;
    }
    this.wadeQuiet = 0;
    if (!this.legs.length) {
      const at = Math.random() * 30;
      for (let i = 0; i < 2; i++) {
        const src = c.createBufferSource(), g = c.createGain();
        src.buffer = this.wadeBuf;
        src.loop = true;
        src.loopStart = WADE_LOOP[0];
        src.loopEnd = WADE_LOOP[1];
        g.gain.value = 0;
        src.connect(g).connect(this.foley!);
        src.start(t, WADE_LOOP[0] + ((at + i * 13.7) % 30));
        this.legs.push({ src, g });
      }
      this.stride = 1; // (the first push at once)
    }
    const step = 1.4 + 0.22 * speed; // (m: longer the faster you go, slower than on dry land)
    this.stride += (speed * dt) / step;
    if (this.stride < 1) return;
    this.stride -= Math.floor(this.stride);
    this.foot ^= 1;
    const l = this.legs[this.foot]!, dur = step / speed, fast = Math.min(1.35, speed / 6.25); // (1 = running)
    const push = WADE_GAIN * STEP_GAIN * dbGain(-10 * this.noiseHere) * (0.25 + 0.75 * fast) * (0.8 + Math.random() * 0.35);
    l.src.playbackRate.setTargetAtTime((0.9 + 0.2 * fast) * (this.foot ? 1.05 : 0.97) * (0.96 + Math.random() * 0.08), t, 0.05);
    l.g.gain.cancelScheduledValues(t);
    l.g.gain.setTargetAtTime(push, t, Math.min(0.07, dur * 0.14));
    l.g.gain.setTargetAtTime(push * 0.2, t + dur * 0.45, dur * 0.3);
    l.g.gain.setTargetAtTime(0, t + dur * 3, 0.16); // (no next step: the tab is hidden, the game was left)
  }

  /**
   * Water: a bullet going in, somebody jumping in, stepping in or getting out (`size`: how hard, 1 = a jump, or running),
   * an explosion. `own`: you did it, so it is heard like your own steps; anything else comes from where it happened and
   * dies away within a room or two. Each is a few different recordings on top of each other, so that no two are alike.
   */
  splash(x: number, y: number, z: number, kind: SplashKind, size: number, own: boolean) {
    if (!this.ok) return;
    const now = this.ctx!.currentTime, dist = own ? 0 : Math.hypot(x - this.lx, y - this.ly, z - this.lz);
    if (dist > 32) return;
    if (kind === 'bullet') {
      if (now - this.lastHit < 0.045) return; // (one smack for a shotgun's nine)
      this.lastHit = now;
    }
    const dest = own ? this.foley! : this.spatial(x, y, z, Math.min(1, dist / 60), 4, 1.3);
    const k = (own ? STEP_GAIN * dbGain(-10 * this.noiseHere) : 1) * (0.85 + Math.random() * 0.3);
    const about = (rate: number, by = 0.08) => rate * (1 - by + Math.random() * 2 * by);
    if (kind === 'bullet') this.playTake(WATER.bullet, about(1, 0.07), 0.55 * Math.min(1.6, size), dest);
    else if (kind === 'drop') {
      this.playTake(WATER.drop, about(1.12 - 0.1 * size), k * (0.4 + 0.35 * size), dest);
      this.playTake(WATER.step, about(0.85), k * 0.35, dest, 0.3 + Math.random() * 0.25); // the water coming back
    } else if (kind === 'step') {
      this.playTake(WATER.step, about(1), k * (0.6 + 0.35 * size), dest);
      this.playTake(WATER.step, about(1.08), k * (0.25 + 0.2 * size), dest, (0.42 - 0.16 * size) * (0.85 + Math.random() * 0.3)); // the other leg
    } else if (kind === 'out') {
      this.playTake(WATER.out, about(1), k * (0.65 + 0.25 * size), dest);
      if (dist < 12) this.drip(dest, k * 0.5, 0.25 + Math.random() * 0.25);
    } else {
      this.playTake(WATER.drop, about(0.7), 1.1, dest);
      this.playTake(WATER.drop, about(0.95), 0.6, dest, 0.04);
    }
  }

  /** Water running off someone: a second or two from anywhere in the recording, dying away. */
  private drip(dest: AudioNode, gain: number, delay: number) {
    const buf = this.stepBufs.get(WATER.drips[0]!), c = this.ctx!;
    if (!buf) return;
    const src = c.createBufferSource(), g = c.createGain(), t = c.currentTime + delay, secs = 1.4 + Math.random() * 1.2;
    src.buffer = buf;
    src.playbackRate.value = 0.92 + Math.random() * 0.2;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.08);
    g.gain.linearRampToValueAtTime(0, t + secs);
    src.connect(g).connect(dest);
    src.start(t, Math.random() * (DRIPS - 3.2), secs * 1.2);
  }
  slide() {
    if (!this.ok) return;
    this.noise(0.5, 1200, 0.6, 0.12, 'bandpass');
  }
}

const stepUrl = (n: string) => (n.startsWith('water/') ? `/audio/${n}.mp3` : `/audio/steps/${n}.mp3`);
function stepNames(): Set<string> {
  const names = new Set<string>();
  for (const s of Object.values(STEP_SOUNDS)) for (const n of [...s.takes, ...(s.layer?.takes ?? [])]) names.add(n);
  return names;
}
const waterNames = () => Object.values(WATER).flat();

/** Downloads the water's sounds before they're needed, on a map with water. */
export const preloadWading = (map: { water?: unknown }) => (map.water ? Promise.all([WADE_URL, ...waterNames().map(stepUrl)].map(fetchBytes)) : null);

/** Downloads the footsteps, the guns and the hands on them before the audio is unlocked (decoded on unlock). Never rejects. */
export function preloadSteps(): Promise<void> {
  return Promise.all([SHOTS_URL, FOLEY_URL, ...[...stepNames()].map(stepUrl)].map(fetchBytes)).then(() => {});
}
