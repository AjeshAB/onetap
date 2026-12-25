import { clubSilence, clubSoundSignature, partLevel, partOver, sampleClubSound, type ClubPart, type ClubPlan, type ClubSet, type ClubSoundAt, type ClubSoundHeader, type MapDef } from '@blockops/shared';
import { fetchBytes, fetchJson, takeBytes } from '../assets/Cache.ts';
import type { MusicRoom } from './Sfx.ts';

/**
 * A club's music, coming out of the club's speakers (docs/design/ACOUSTICS.md, "Club music").
 *
 * The song never plays "at" you. It is split into its bass and the rest. The rest comes from two moving sources, the
 * speakers on the west and on the east side: each is placed where that side's sound really reaches you from (the
 * speaker if you can see it, else the doorway), as loud and as dull as the way there leaves it. The bass goes through
 * walls and has no direction. All of that is baked per map (scripts/bake-music.ts); here it is only looked up.
 *
 * What plays is the server's plan (clubset.ts): which song started when, when it fades, when the power goes. This class
 * only keeps to it, so everybody in a match hears the same bar at the same time, someone who joins halfway too. Songs that
 * overlap run off one clock and one speed, so their kicks land on each other to the sample.
 *
 * Songs are only downloaded when the plan names them (about 1 MB each), and at most two are held unpacked (25 MB each).
 *
 * It is part of the map, not of the menu's music: only the master volume changes it (owner). It is loud, and like in a
 * real club that is mostly your ears' doing: `noiseAt` says how much of everything else it covers (Sfx.drowned).
 */

/** The whole music, at the loudest spot in the room. */
const LEVEL = 1.6;
const BASS = 0.36;
/** The bake's levels to these powers: under 1 = it falls off less than in the open. (Owner: "fine if it's loud everywhere".) */
const SPREAD = 0.95, BASS_SPREAD = 1.1;
/**
 * The whole club goes through one compressor, as in a real one: it lifts everything by about 6 dB and holds the peaks by
 * the speakers, so the middle is louder without ever clipping and the far rooms come up the most.
 */
const PRESS = { threshold: -13, knee: 8, ratio: 5, attack: 0.006, release: 0.14 };
/** Music this loud covers nothing, and everything (dB under the loudest spot). */
const COVERS_NOTHING = -15, COVERS_ALL = -2;
/** Bass below this has no direction (Hz). */
const SPLIT = 95;
/** Sources sit this far from your head, in the direction the sound comes from. */
const AWAY = 6;
/** How much of it the rooms give back. */
const ROOM = 0.32;
/** Off the clock by more than JUMP s: cut across. By more than SLIP: play a touch faster or slower. */
const JUMP = 0.06, SLIP = 0.03, RATE = 0.004;
/** The server's clock as we know it is only roughly right for this long after joining (s): follow it as it is. */
const SETTLES = 3;
const LOOKUPS = 12; // a second
/** Songs held unpacked. */
const HOLD = 2;
/** A song's file goes on with its own first PAD s, so that it loops cleanly (scripts/club-mono.py). */
const PAD = 0.25;
/** An mp3 decodes with a little silence in front (its encoder's delay), unless the browser takes it off. */
const MP3_LEAD = 1105 / 44100;
/** Something starting is handed to the audio clock this long before (s): it can't be late, whatever the frame rate does. */
const SOON = 0.4;
/** The same while the game is in the background: it's only looked after once a second there (Game.ts). */
const SOON_HIDDEN = 2.5;
/** Coming in anywhere but at its start, a song fades up this fast (s). */
const FADE = 0.12;

interface Song { buf: AudioBuffer; lead: number; loop: number }
interface Take { key: string; part: ClubPart; out: string; song: Song; src: AudioBufferSourceNode; gain: GainNode; from: number; late: boolean }
interface Shot { key: string; src: AudioBufferSourceNode; gain: GainNode }
interface Rig {
  room: MusicRoom;
  /** Volume, ducking and fades: everything goes through here. */
  input: GainNode;
  bass: GainNode;
  sides: { cut: BiquadFilterNode; level: GainNode; aimed: GainNode; round: GainNode; pan: PannerNode; x: number; y: number; z: number }[];
  nodes: AudioNode[];
}

/** The loop's length in seconds, as its light show has it. */
export interface ClubFxHeader { fps: number; frames: number; loop: number; channels: string[]; bands: number; bpm: number }

let ogg: boolean | null = null;
const canOgg = () => (ogg ??= !!new Audio().canPlayType('audio/ogg; codecs="vorbis"'));
const songUrl = (song: string) => `/audio/club/${song}.${canOgg() ? 'ogg' : 'mp3'}`;
const fxUrls = (song: string) => [`/audio/club/${song}.fx.json`, `/audio/club/${song}.fx.bin`] as const;
const shotsOf = (set: ClubSet) => [set.countdown, set.powerCut, set.breath];

/**
 * Downloads a club's sound map ahead of time, and its one-shots (0.1 MB). Not the songs: which ones a match plays is only
 * known once you're in it (`fetchPlan`). Never rejects.
 */
export function preloadClub(id: string, map: MapDef): Promise<unknown> {
  if (!map.club) return Promise.resolve();
  for (const [name] of shotsOf(map.club.set)) void fetchBytes(songUrl(name));
  return Promise.all([fetchJson(`/maps/${id}.music.json`), fetchBytes(`/maps/${id}.music.bin`)]);
}

/** Where the music is: the song you mostly hear (null = silence), how far into it, and the plan's own time. */
export interface ClubNow { song: string | null; t: number; clock: number }

export class ClubMusic {
  private songs = new Map<string, Song | 'loading'>();
  private shots = new Map<string, AudioBuffer>();
  private shotsAsked = false;
  /** Songs that wouldn't load: not again before this moment (performance.now()). */
  private failed = new Map<string, number>();
  private fetched = '';
  private head: ClubSoundHeader | null = null;
  private data: Uint8Array | null = null;
  private rig: Rig | null = null;
  private takes: Take[] = [];
  private live: Shot[] = [];
  private shotsDone = new Set<string>();
  /** The plan's time (s) on the audio clock: `at` when the audio clock said `ctx`, running at `rate`. */
  private run: { ctx: number; at: number; rate: number } | null = null;
  /** The plan's time against performance.now() (s), with the network's jitter taken out. */
  private offset: number | null = null;
  private steadied = 0;
  private since = 0;
  /** When the clock went off for good, if it did. */
  private astray = 0;
  private lag = 0;
  private here = clubSilence();
  private there = clubSilence();
  /** How much music there is right now, 0..1: nothing in the silence of a blackout, or when it's off. */
  private power = 0;
  private quietSince = 0;
  private wasQuiet = false;
  private nextLook = 0;
  private duckTo = 1;
  private duckTill = 0;
  private gone = false;

  constructor(
    id: string,
    private readonly map: MapDef,
    private readonly room: () => MusicRoom | null,
    /** Is there a wall between the listener and (x, y, z)? */
    private readonly blocked: (x: number, y: number, z: number) => boolean,
  ) {
    void Promise.all([fetchJson<ClubSoundHeader>(`/maps/${id}.music.json`), fetchBytes(`/maps/${id}.music.bin`)]).then(([head, bin]) => {
      if (!head || !bin || head.signature !== clubSoundSignature(map)) return console.warn(`${map.name}: the music's sound map is missing or stale; run "npm run bake:music". No music.`);
      this.data = new Uint8Array(bin);
      this.head = head;
    });
  }

  /** One channel: it comes from places in the club. (The files are mono already; one that isn't still works.) */
  private async decode(ctx: AudioContext, url: string): Promise<AudioBuffer | null> {
    const bytes = await takeBytes(url);
    if (!bytes || this.gone) return null;
    try {
      const full = await ctx.decodeAudioData(bytes);
      if (full.numberOfChannels === 1) return full;
      const buf = ctx.createBuffer(1, full.length, full.sampleRate), out = buf.getChannelData(0);
      for (let c = 0; c < full.numberOfChannels; c++) {
        const d = full.getChannelData(c);
        for (let i = 0; i < d.length; i++) out[i]! += d[i]! / full.numberOfChannels;
      }
      return buf;
    } catch (e) {
      console.warn(`${url} could not be decoded`, e);
      return null;
    }
  }

  private async load(ctx: AudioContext, name: string) {
    this.songs.set(name, 'loading');
    this.lights(name);
    const buf = await this.decode(ctx, songUrl(name));
    if (this.gone || this.songs.get(name) !== 'loading') return; // (not needed any more)
    if (!buf) {
      this.songs.delete(name);
      this.failed.set(name, performance.now() + 5000);
      return;
    }
    const set = this.map.club!.set, loop = set.songs[name]!.bars * set.bar;
    this.songs.set(name, { buf, loop: Math.min(loop, buf.duration), lead: !canOgg() && buf.duration > loop + PAD + 0.01 ? MP3_LEAD : 0 });
  }

  /** The server just said what plays: start on it now, not when the loading is done. */
  expect(plan: ClubPlan | undefined) {
    const song = plan?.parts.at(-1)?.song;
    if (song && !this.songs.has(song)) this.fetch(song);
  }
  private fetch(song: string) {
    if (song === this.fetched) return;
    this.fetched = song;
    void fetchBytes(songUrl(song));
    this.lights(song);
  }
  /** What the light show does to a song (ClubShow asks for it once the song is on). */
  private lights(song: string) {
    void fetchJson(fxUrls(song)[0]);
    void fetchBytes(fxUrls(song)[1]);
  }

  /** Get what the plan needs, soonest first, and let go of what it doesn't. */
  private stock(ctx: AudioContext, plan: ClubPlan, t: number, stopped: boolean) {
    if (!this.shotsAsked) {
      this.shotsAsked = true;
      for (const [name] of shotsOf(this.map.club!.set)) void this.decode(ctx, songUrl(name)).then((b) => { if (b) this.shots.set(name, b); });
    }
    const need = this.need;
    need.length = 0;
    if (!stopped) for (const p of plan.parts) if (!partOver(p, t) && !need.includes(p.song)) need.push(p.song);
    if (plan.ready && !need.includes(plan.ready)) need.push(plan.ready);
    // The song after the blackout waits here unpacked if there's room: it has to be there on the slam. Else only its file is fetched.
    if (plan.fetch && !need.includes(plan.fetch)) {
      if (!stopped && need.length < HOLD) need.push(plan.fetch);
      else this.fetch(plan.fetch);
    }
    for (const name of this.songs.keys()) if (!need.includes(name) && !this.takes.some((k) => k.part.song === name)) this.songs.delete(name);
    for (const name of need)
      if (this.songs.size < HOLD && !this.songs.has(name) && performance.now() > (this.failed.get(name) ?? 0)) void this.load(ctx, name);
  }
  private readonly need: string[] = [];

  private build(room: MusicRoom): Rig {
    const { ctx, dest, reverbs } = room;
    const nodes: AudioNode[] = [];
    const add = <T extends AudioNode>(n: T): T => (nodes.push(n), n);
    const gain = (v: number) => { const g = add(ctx.createGain()); g.gain.value = v; return g; };
    const filter = (type: BiquadFilterType, hz: number, q = Math.SQRT1_2) => { const f = add(ctx.createBiquadFilter()); f.type = type; f.frequency.value = hz; f.Q.value = type === 'lowpass' || type === 'highpass' ? 20 * Math.log10(q) : q; return f; };
    const out = add(ctx.createDynamicsCompressor());
    for (const [k, v] of Object.entries(PRESS)) out[k as keyof typeof PRESS].value = v;
    out.connect(dest);
    const input = gain(0), bass = gain(0);
    input.connect(filter('lowpass', SPLIT)).connect(filter('lowpass', SPLIT)).connect(bass).connect(out);
    const rest = filter('highpass', SPLIT);
    input.connect(filter('highpass', SPLIT)).connect(rest);
    // Sound from all round: the same thing reaching each ear at its own moment
    const round = gain(0.6), ears = add(ctx.createChannelMerger(2));
    [0.007, 0.0163].forEach((s, ear) => { const d = add(ctx.createDelay(0.05)); d.delayTime.value = s; round.connect(d).connect(ears, 0, ear); });
    ears.connect(out);
    const send = gain(ROOM), thin = filter('highpass', 320);
    send.connect(thin);
    thin.connect(reverbs[1]!);
    const sides = [0, 1].map(() => {
      const cut = filter('lowpass', 18000), level = gain(0), aimed = gain(1), all = gain(0), pan = add(ctx.createPanner());
      pan.panningModel = 'HRTF';
      pan.distanceModel = 'linear';
      pan.rolloffFactor = 0; // the bake knows how loud it is
      rest.connect(cut).connect(level);
      level.connect(aimed).connect(pan).connect(out);
      level.connect(all).connect(round);
      level.connect(send);
      return { cut, level, aimed, round: all, pan, x: 0, y: 0, z: -1 };
    });
    return { room, input, bass, sides, nodes };
  }

  /** The plan's time at a moment of the audio clock, and the other way round. */
  private timeAt(ctx: number) {
    const r = this.run!;
    return r.at + (ctx - r.ctx) * r.rate;
  }
  private ctxAt(t: number) {
    const r = this.run!;
    return r.ctx + (t - r.at) / r.rate;
  }

  /** The plan's time now (s), steady: the server's clock as we know it jumps by a few milliseconds with every early packet. */
  private steady(raw: number): number {
    const now = performance.now() / 1000, off = raw - now, dt = now - this.steadied;
    this.steadied = now;
    if (this.offset === null) this.since = now;
    if (this.offset === null || Math.abs(off - this.offset) < JUMP) this.astray = now;
    // (Just joined, a new clock altogether, or it has been off for a while: that's how it is, then)
    if (this.offset === null || now - this.since < SETTLES || Math.abs(off - this.offset) > 0.5 || now - this.astray > 1) this.offset = off;
    else this.offset += (off - this.offset) * Math.min(1, dt / 3);
    return now + this.offset;
  }

  /** Keep the audio clock on the plan's time `t`. */
  private chase(now: number, t: number) {
    const off = this.run ? t - this.timeAt(now) : Infinity;
    if (Math.abs(off) > JUMP) {
      for (const k of this.takes) this.drop(k, now);
      this.takes = [];
      this.run = { ctx: now, at: t, rate: 1 };
      return;
    }
    const r = this.run!, rate = Math.abs(off) > SLIP ? 1 + Math.sign(off) * RATE : Math.abs(off) < SLIP / 4 ? 1 : r.rate;
    // (Never between a start being set and it happening: it would no longer land on the beat.)
    if (rate === r.rate || this.takes.some((k) => k.from > now)) return;
    r.at = this.timeAt(now); r.ctx = now; r.rate = rate;
    for (const k of this.takes) k.src.playbackRate.setValueAtTime(rate, now);
  }

  private drop(k: { src: AudioBufferSourceNode; gain: GainNode }, now: number, fade = FADE) {
    k.gain.gain.cancelScheduledValues(now);
    k.gain.gain.setTargetAtTime(0, now, fade / 3);
    try { k.src.stop(now + fade * 2); } catch { /* it never started */ }
  }

  /** Set a take's fades on the audio clock, from now on. */
  private shape(k: Take, now: number) {
    const { part } = k, g = k.gain.gain, from = Math.max(now, k.from), level = 10 ** (this.map.club!.set.songs[part.song]!.gain / 20);
    g.cancelScheduledValues(now);
    // (Never before its first beat: there and back through the two clocks a start can come out a hair early, and that's silence)
    const t = Math.max(part.at, this.timeAt(from));
    if (k.late && from === k.from) {
      g.setValueAtTime(0, from);
      g.linearRampToValueAtTime(partLevel(part, this.timeAt(from + FADE)) * level, from + FADE);
    } else g.setValueAtTime(partLevel(part, t) * level, from);
    const { at, in: up, out } = part;
    if (up && at + up > t) g.linearRampToValueAtTime(level, this.ctxAt(at + up));
    if (!out) return;
    if (out[0] > t) g.setValueAtTime(partLevel(part, out[0]) * level, this.ctxAt(out[0]));
    if (out[0] + out[1] > t) g.linearRampToValueAtTime(0, this.ctxAt(out[0] + out[1]));
  }

  /** Start, fade and stop songs and one-shots as the plan says. */
  private follow(ctx: AudioContext, rig: Rig, plan: ClubPlan, now: number) {
    const t = this.timeAt(now), soon = document.hidden ? SOON_HIDDEN : SOON;
    for (const p of plan.parts) {
      if (t < p.at - soon || partOver(p, t)) continue;
      const key = `${p.song}@${p.at}`, out = p.out ? p.out.join() : '', song = this.songs.get(p.song);
      const k = this.takes.find((x) => x.key === key);
      if (k) {
        k.part = p;
        if (k.out !== out) { k.out = out; this.shape(k, now); }
      } else if (song && song !== 'loading') {
        const late = t > p.at - 0.02, from = late ? now + 0.02 : this.ctxAt(p.at);
        const src = ctx.createBufferSource(), gain = ctx.createGain();
        src.buffer = song.buf;
        src.loop = true;
        src.loopStart = song.lead;
        src.loopEnd = song.lead + song.loop;
        src.playbackRate.value = this.run!.rate;
        gain.gain.value = 0;
        src.connect(gain).connect(rig.input);
        src.onended = () => gain.disconnect();
        src.start(from, song.lead + (late ? (this.timeAt(from) - p.at) % song.loop : 0));
        const take: Take = { key, part: p, out, song, src, gain, from, late };
        this.takes.push(take);
        this.shape(take, now);
      }
    }
    for (let i = this.takes.length - 1; i >= 0; i--) {
      const k = this.takes[i]!, p = plan.parts.find((x) => `${x.song}@${x.at}` === k.key);
      if (p && !partOver(p, t)) continue;
      this.drop(k, now, p ? 0.01 : FADE * 2);
      this.takes.splice(i, 1);
    }
    for (const [name, at] of plan.cues ?? []) {
      const key = `${name}@${at}`, buf = this.shots.get(name);
      if (!buf || this.shotsDone.has(key) || t < at - soon) continue;
      this.shotsDone.add(key);
      const skip = Math.max(0, t - at);
      if (skip > buf.duration - 0.1) continue;
      const src = ctx.createBufferSource(), gain = ctx.createGain();
      src.buffer = buf;
      gain.gain.value = 10 ** ((shotsOf(this.map.club!.set).find((s) => s[0] === name)?.[2] ?? 0) / 20);
      src.connect(gain).connect(rig.input);
      src.start(Math.max(now, this.ctxAt(at)), skip);
      const shot: Shot = { key, src, gain };
      src.onended = () => { gain.disconnect(); this.live = this.live.filter((s) => s !== shot); };
      this.live.push(shot);
    }
    // (A match that ends during the silence: no breath, no slam)
    for (const s of this.live) if (!plan.cues?.some(([name, at]) => `${name}@${at}` === s.key)) this.drop(s, now);
  }

  private stop(now: number) {
    for (const k of [...this.takes, ...this.live]) this.drop(k, now, 0.05);
    this.takes = [];
    this.live = [];
    this.run = null;
    this.offset = null;
    this.power = 0;
  }

  /** 0..1: how much of all other sound the music covers at a place. 1 right by the speakers, 0 from the terrace to the spawns. */
  noiseAt(x: number, y: number, z: number): number {
    return this.power > 0.01 ? this.power * covers(sampleClubSound(this.head!, this.data!, x, y, z, this.there)) : 0;
  }

  /** Something you must hear: the music steps back for a moment (`k` = what's left of it). */
  duck(k: number, secs: number) {
    if (performance.now() > this.duckTill) this.duckTo = 1;
    this.duckTo = Math.min(this.duckTo, k);
    this.duckTill = Math.max(this.duckTill, performance.now() + secs * 1000);
  }

  /**
   * What the lights go by (ClubShow): what you're hearing right now, or what you would be if the sound were on. `raw`: the
   * plan's clock.
   */
  now(plan: ClubPlan, raw: number): ClubNow {
    const ctx = this.rig?.room.ctx, n = this.at;
    n.clock = this.run && ctx?.state === 'running' ? this.timeAt(ctx.currentTime) - this.lag : raw;
    let best = 0;
    n.song = null;
    for (const p of plan.parts) {
      const l = partLevel(p, n.clock);
      if (l > best) { best = l; n.song = p.song; n.t = n.clock - p.at; }
    }
    return n;
  }
  private readonly at: ClubNow = { song: null, t: 0, clock: 0 };

  /**
   * Every frame, after the listener has moved to (x, y, z). `plan`: what plays (null: nothing, as in the menu). `raw`: the
   * plan's clock (s), which may jitter. `quiet`: other music is playing.
   */
  update(x: number, y: number, z: number, plan: ClubPlan | null, raw: number, quiet: boolean) {
    const room = this.room();
    if (!room || !this.head || !this.data) return;
    const { ctx } = room, now = ctx.currentTime;
    if (!plan) {
      if (this.run) this.stop(now);
      return;
    }
    const rig = (this.rig ??= this.build(room));
    if (!quiet) this.quietSince = 0;
    else this.quietSince ||= now;
    const stopped = quiet && now > this.quietSince + 3; // (faded out: nothing to hold on to)
    // ── Keep to the plan ──
    this.lag += (latency(ctx) - this.lag) * (this.run ? 0.03 : 1);
    this.chase(now, this.steady(raw) + this.lag);
    const t = this.timeAt(now);
    this.stock(ctx, plan, t, stopped);
    this.follow(ctx, rig, stopped ? NOTHING : plan, now);
    let power = 0;
    if (!quiet) for (const k of this.takes) power += partLevel(k.part, t);
    this.power = Math.min(1, power);
    // ── What it sounds like here ──
    const real = performance.now();
    if (real >= this.nextLook) {
      this.nextLook = real + 1000 / LOOKUPS;
      const h = sampleClubSound(this.head, this.data, x, y, z, this.here, this.clear);
      rig.bass.gain.setTargetAtTime(h.bass ** BASS_SPREAD * BASS, now, 0.12);
      h.sides.forEach((s, i) => {
        const r = rig.sides[i]!, aim = Math.min(1, Math.hypot(s.x, s.y, s.z) * 1.15);
        r.level.gain.setTargetAtTime(s.level ** SPREAD, now, 0.1);
        r.cut.frequency.setTargetAtTime(Math.min(s.cutoff, ctx.sampleRate * 0.45), now, 0.1);
        r.aimed.gain.setTargetAtTime(aim, now, 0.12);
        r.round.gain.setTargetAtTime(Math.sqrt(1 - aim * aim), now, 0.12);
      });
      const ducked = real < this.duckTill;
      rig.input.gain.setTargetAtTime(quiet ? 0 : LEVEL * (ducked ? this.duckTo : 1), now, quiet ? 0.5 : ducked ? 0.03 : this.wasQuiet ? 0.04 : 0.22);
      this.wasQuiet = quiet;
    }
    // The sources go round you, never through you: turn towards the new direction a little every frame
    this.here.sides.forEach((s, i) => {
      const r = rig.sides[i]!, l = Math.hypot(s.x, s.y, s.z);
      if (l > 0.02) { r.x += (s.x / l - r.x) * 0.12; r.y += (s.y / l - r.y) * 0.12; r.z += (s.z / l - r.z) * 0.12; }
      const k = AWAY / (Math.hypot(r.x, r.y, r.z) || 1), p = r.pan;
      if (p.positionX) { p.positionX.value = x + r.x * k; p.positionY.value = y + r.y * k; p.positionZ.value = z + r.z * k; }
      else (p as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(x + r.x * k, y + r.y * k, z + r.z * k);
    });
  }
  private readonly clear = (x: number, y: number, z: number) => !this.blocked(x, y, z);

  /** Is it playing, 0..1 (0 in the blackout)? */
  get on(): number {
    return this.power;
  }

  /** For tests: what is held and what sounds. */
  get state() {
    const ctx = this.rig?.room.ctx;
    return {
      held: [...this.songs].map(([n, s]) => (s === 'loading' ? `${n}…` : `${n} ${((s.buf.length * 4) / 1e6).toFixed(0)} MB`)),
      takes: this.takes.map((k) => ({ song: k.part.song, gain: +k.gain.gain.value.toFixed(3), pos: ctx && this.run ? +(this.timeAt(ctx.currentTime) - k.part.at).toFixed(3) : 0 })),
      shots: this.live.map((s) => s.key), rate: this.run?.rate, power: this.power, clock: ctx && this.run ? this.timeAt(ctx.currentTime) - this.lag : null,
    };
  }

  /** The map is gone, and the music with it. */
  dispose() {
    this.gone = true;
    if (this.rig) this.stop(this.rig.room.ctx.currentTime);
    for (const n of this.rig?.nodes ?? []) n.disconnect();
    this.rig = null;
    this.songs.clear();
    this.shots.clear();
  }
}
const NOTHING: ClubPlan = { parts: [] };

/** How much a level of music covers, 0..1. */
const covers = (h: ClubSoundAt) => {
  const db = 10 * Math.log10(h.sides[0]!.level ** 2 + h.sides[1]!.level ** 2 + 1e-9);
  return Math.max(0, Math.min(1, (db - COVERS_NOTHING) / (COVERS_ALL - COVERS_NOTHING)));
};

/** From the audio clock to your ears (s). */
const latency = (ctx: AudioContext) => ctx.outputLatency || ctx.baseLatency || 0;
