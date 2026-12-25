import * as THREE from 'three';
import type { Room } from '@colyseus/sdk';
import {
  DEFAULT_LOADOUT, cleanMods, FIRE_MODES, TICK_DT, WEAPONS, sanitizeName,
  type DeathMsg, type LoadoutIds, type RosterEntry, type SnapshotMsg, type SpawnMsg, type WelcomeMsg,
} from '@blockops/shared';
import type { Player } from '../game/Player.ts';
import type { ShotResult, Weapon } from '../game/Weapon.ts';
import { NetSession } from '../net/Net.ts';
import { ReplayClock } from './clock.ts';
import { C, CHUNK_TICKS, LASTING, NCOLS, OWN, OWN_EVENT, SHOT_F, readChunk, type Chunk, type KeyFrame, type OwnEvent, type ReplayMeta } from './format.ts';
import type { OwnResult } from './Recorder.ts';
import type { Loaded } from './store.ts';

/** What a replay needs of the game (Game implements it). */
export interface Stage {
  /** One frame of the game: a tick if `ticks`, drawn if `draw`. */
  replayFrame(now: number, ticks: boolean, draw: boolean): void;
  /** Another moment altogether: nothing of the old one stays, `k` is what's true now. */
  replayRewind(k: KeyFrame): void;
  /** Nothing is heard until it's switched off again. */
  hush(on: boolean): void;
  /** Another gun is on its way into your hands (it takes a moment, even if everything is there): wait for it. Null: no. */
  gunComing(): Promise<unknown> | null;
  /** Pause / go on with everything that sounds. */
  holdSound(on: boolean): void;
}

const TICK_MS = TICK_DT * 1000;
/** A jump lands this many ticks early and plays up to the moment unseen: the kill feed, smoke, tracers and wounds are then all there. */
const RUN_UP = 6 * 60;
/** Snapshots from this many ticks before the run-up, so that everybody stands where they stood. */
const SNAPS_FROM = 45;
/** Forward by less than this and it's simply played, quickly. */
const NEAR = 8 * 60;
export const SPEEDS = [0.25, 0.5, 1, 2, 4] as const;

const NOTHING: OwnResult = { dry: false, modeChanged: false, swing: null, results: [] };

/** A room that is only a recording: the game's NetSession talks to it and never knows. */
class TapeRoom {
  readonly roomId = '';
  readonly connection = { events: {}, send() {} };
  private readonly handlers = new Map<string, (m: unknown) => void>();
  onMessage(type: string, cb: (m: never) => void) { this.handlers.set(type, cb as (m: unknown) => void); }
  play(type: string, m: unknown) { this.handlers.get(type)?.(m); }
  onDrop() {}
  onReconnect() {}
  onLeave() {}
  send() {}
  async leave() {}
}

/**
 * Plays a replay (docs/design/REPLAYS.md): the real game, with the recording in place of the server and of your hands.
 *
 * One recorded tick is one frame, 60 a second (owner: no interpolation needed). Per tick: what the server sent before it goes to the
 * same handlers as in the match, your own state comes from the recording instead of the simulation, and the game draws a
 * frame. All of it by the replay's clock (`ReplayClock`).
 */
export class ReplayPlayer {
  readonly meta: ReplayMeta;
  readonly net: NetSession;
  private readonly room = new TapeRoom();
  private readonly clock = new ReplayClock();
  private readonly bytes: Uint8Array[];
  /** Where each chunk starts (ticks). */
  private readonly from: number[] = [];
  private readonly open = new Map<number, Chunk>();
  readonly length: number;
  /** The next tick to play. */
  at = 0;
  speed: number = 1;
  paused = true;
  /** Real milliseconds since the last frame (the game's quality control goes by it). */
  realMs = TICK_MS;
  /** Something about the playback changed: the controls draw themselves again. */
  onChange: () => void = () => {};
  private stage: Stage | null = null;
  private chunk!: Chunk;
  private row = 0;
  /** Next message of the chunk. */
  private msg = 0;
  private event: OwnEvent | null = null;

  constructor({ meta, chunks, skins }: Loaded) {
    this.meta = meta;
    this.bytes = chunks;
    let at = 0;
    for (let i = 0; i < chunks.length; i++) {
      // (Every chunk but the last is CHUNK_TICKS long: only the last has to be opened to know the whole)
      this.from.push(at);
      at += i < chunks.length - 1 ? CHUNK_TICKS : this.at_(i).n;
    }
    this.length = at;
    this.net = new NetSession(this.room as unknown as Room);
    for (const [id, choice] of skins) this.room.play('skin', [id, choice]);
    const { key, own } = this.at_(0);
    const spawn: SpawnMsg = { x: own[C.x]!, y: own[C.y]!, z: own[C.z]!, yaw: own[C.yaw]!, protectedFor: 0, loadout: key.loadout, mods: key.mods, maxHp: key.maxHp };
    const welcome: WelcomeMsg = { id: meta.myId, tick: key.tick, roomName: 'REPLAY', map: meta.map, time: meta.time, spawn };
    this.room.play('welcome', welcome);
    this.room.play('roster', key.roster);
    this.room.play('match', key.match);
  }

  private at_(i: number): Chunk {
    let c = this.open.get(i);
    if (!c) {
      c = clean(readChunk(this.bytes[i]!));
      this.open.set(i, c);
      if (this.open.size > 3) this.open.delete(this.open.keys().next().value!);
    }
    return c;
  }

  /** The game is ready (map loaded, session made): from the top. */
  async begin(stage: Stage) {
    this.stage = stage;
    this.clock.now = Math.max(this.clock.now, performance.now());
    await this.seek(0);
    this.setPaused(false);
  }
  get ready() {
    return this.stage !== null;
  }

  // ---------------------------------------------------------------- the frame loop

  private lastReal = 0;
  private owed = 0;
  /** The screen's own beat (ms a frame), smoothed. */
  private beat = 1000 / 60;

  /** Every frame the browser gives us (`real` = its time). */
  run(real: number) {
    if (!this.stage) return;
    const ms = real - this.lastReal;
    this.lastReal = real;
    if (this.paused || this.exporting || this.seeking) return;
    this.realMs = Math.min(100, ms);
    if (ms > 0 && ms < 50) this.beat += (ms - this.beat) * 0.05;
    // On a screen of 60, 120, 180 or 240 Hz a tick is a whole number of frames: count frames, and it never stutters
    const per = TICK_MS / this.beat, whole = Math.round(per);
    const even = whole >= 1 && Math.abs(per - whole) < 0.04 * whole;
    this.owed += (even ? (ms > this.beat * 1.7 ? ms / TICK_MS : 1 / whole) : ms / TICK_MS) * this.speed;
    if (this.owed > 8) this.owed = this.speed; // (the tab was away)
    let n = Math.floor(this.owed + 1e-6);
    if (n <= 0) return;
    this.owed = Math.max(0, this.owed - n);
    while (n-- > 0 && this.at < this.length) this.step(n === 0 || this.at === this.length - 1);
    if (this.at >= this.length) this.setPaused(true);
    this.onChange();
  }
  /** An export steps it itself. */
  exporting = false;
  /** Tab is held: the scoreboard of this moment. */
  board = false;

  /** Play one tick. */
  step(draw: boolean) {
    const stage = this.stage!;
    if (this.at >= this.length) return;
    this.enter(this.at);
    const { chunk, row, clock } = this, was = clock.now, at = was + Math.max(1, chunk.own[row * NCOLS + C.dt]!);
    this.event = null;
    for (; this.msg < chunk.msgs.length && chunk.msgs[this.msg]![0] <= row; this.msg++) {
      const [, off, type, m] = chunk.msgs[this.msg]!;
      if (type === OWN_EVENT) this.event = m as OwnEvent;
      else clock.run(Math.min(at, was + Math.max(0, off)), () => this.play(type, m));
    }
    clock.run(at, () => stage.replayFrame(at, true, draw));
    this.at++;
  }

  /** The same moment once more (the window changed its size while it was paused). */
  redraw() {
    const { stage, clock } = this;
    if (stage) clock.run(clock.now, () => stage.replayFrame(clock.now, false, true));
  }

  private play(type: string, m: unknown) {
    try {
      this.room.play(type, m);
    } catch (e) {
      console.warn(`[replay] '${type}' at ${this.at}`, e); // (one bad message is not the end of it)
    }
  }

  /** The chunk and row of a tick. */
  private enter(t: number) {
    const i = Math.min(this.from.length - 1, Math.floor(t / CHUNK_TICKS)), chunk = this.at_(i);
    if (chunk !== this.chunk) {
      this.chunk = chunk;
      this.msg = 0;
    }
    this.row = t - this.from[i]!;
  }

  // ---------------------------------------------------------------- jumping

  private wanted: number | null = null;
  private seeking: Promise<void> | null = null;

  /**
   * Go to a tick. Everything is as it was: who was where, the score, your gun, the feed. Asked for another one before it's
   * there (dragging along the line), it goes on to the last one asked for.
   */
  seek(t: number): Promise<void> {
    this.wanted = t;
    this.seeking ??= (async () => {
      try {
        while (this.wanted !== null && this.stage) {
          const to = this.wanted;
          this.wanted = null;
          await this.goTo(to);
          if (this.paused) await this.nudge(); // (so the moment is on the screen)
          this.onChange();
        }
      } finally {
        this.seeking = null;
        this.owed = 0;
      }
    })();
    return this.seeking;
  }

  /** Exactly there, without a sound or a picture (an export starts like this). */
  async goTo(t: number) {
    const { stage } = this;
    if (!stage) return;
    t = Math.max(0, Math.min(this.length - 1, Math.round(t)));
    stage.hush(true);
    try {
      if (t < this.at || t - this.at > NEAR) this.jump(Math.max(0, t - RUN_UP));
      for (;;) {
        // (Hundreds of ticks in one go: a gun that changes hands on the way has to be there before the next one)
        const gun = stage.gunComing();
        if (gun) await gun;
        if (this.at >= t || !this.stage) break;
        this.step(false);
      }
    } finally {
      stage.hush(false);
      settle();
    }
  }

  /** One tick on, and on the screen. */
  async nudge() {
    this.step(true);
    const gun = this.stage?.gunComing();
    if (!gun) return;
    await gun;
    await new Promise((r) => setTimeout(r)); // 
    this.redraw();
  }

  /** To the start of a run-up: what is true there, and nothing left of where we were. */
  private jump(start: number) {
    const stage = this.stage!, { clock } = this;
    clock.flush();
    this.enter(start);
    const { chunk } = this;
    clock.run(clock.now + 20_000, () => stage.replayRewind(chunk.key)); // (20 s on: whatever faded, rang or burned has long finished)
    // Through what changed for good since the chunk began; of the rest only the last positions
    let now = clock.now;
    const ago = (row: number) => { let ms = 0; for (let i = row; i < this.row; i++) ms += chunk.own[i * NCOLS + C.dt]!; return ms; };
    const end = now + ago(0);
    this.at = this.from[Math.min(this.from.length - 1, Math.floor(start / CHUNK_TICKS))]!;
    for (this.msg = 0; this.msg < chunk.msgs.length && chunk.msgs[this.msg]![0] < this.row; this.msg++) {
      const [i, off, type, m] = chunk.msgs[this.msg]!;
      if (!LASTING.has(type) && !(type === 'snap' && i >= this.row - SNAPS_FROM)) continue;
      now = Math.min(end, Math.max(now, end - ago(i) + off));
      clock.run(now, () => this.play(type, m));
    }
    clock.run(end, () => {});
    this.at = start;
  }

  setPaused(p: boolean) {
    if (!p && this.at >= this.length) void this.seek(0);
    if (p === this.paused) return;
    this.paused = p;
    this.owed = 0;
    this.lastReal = performance.now();
    this.stage?.holdSound(p);
    this.onChange();
  }

  setSpeed(s: number) {
    this.speed = s;
    this.owed = 0;
    this.onChange();
  }

  /** No more of it. What was still waiting on its clock is done now, or a toast would hang there in the next match. */
  end() {
    this.stage?.hush(true);
    this.clock.flush();
    this.stage?.hush(false);
    this.stage = null;
    this.paused = true;
    this.onChange = () => {};
  }

  // ---------------------------------------------------------------- you (Game.tick asks, instead of simulating)

  own(c: number): number {
    return this.chunk.own[this.row * NCOLS + c]!;
  }
  flag(bit: number): boolean {
    return (this.own(C.flags) & bit) !== 0;
  }

  /** In place of `Player.tick`. */
  body(p: Player) {
    const x = this.own(C.x), y = this.own(C.y), z = this.own(C.z), m = p.move, b = p.body;
    p.prevFeet.copy(p.feet);
    p.prevEye = p.eye;
    p.feet.set(x, y, z);
    if (p.feet.distanceToSquared(p.prevFeet) > 9) p.prevFeet.copy(p.feet); // (a respawn)
    p.correction.set(0, 0, 0);
    b.feet.x = x; b.feet.y = y; b.feet.z = z;
    m.vel.x = this.own(C.vx); m.vel.y = this.own(C.vy); m.vel.z = this.own(C.vz);
    m.grounded = this.flag(OWN.GROUNDED); m.crouched = this.flag(OWN.CROUCHED); m.sprinting = this.flag(OWN.SPRINTING);
    m.jumped = this.flag(OWN.JUMPED); m.slid = this.flag(OWN.SLID); m.flying = this.flag(OWN.FLYING);
    m.slideTime = this.own(C.slide);
    p.yaw = this.own(C.yaw); p.pitch = this.own(C.pitch); p.eye = this.own(C.eye);
    p.landed = this.own(C.landed);
  }

  /** In place of `Weapon.tick`: your gun as it was, and what it did. */
  weapon(w: Weapon): OwnResult {
    const { st } = w, slot = Math.max(0, Math.min(w.loadout.length - 1, this.own(C.slot)));
    st.slot = slot;
    for (let i = 0; i < 3; i++) st.mags[i] = this.own(C.m0 + i);
    st.modes[slot] = FIRE_MODES[this.own(C.mode)] ?? 'semi';
    st.reloading = this.own(C.reload); st.ads = this.own(C.ads);
    st.punchPitch = this.own(C.punchPitch); st.punchYaw = this.own(C.punchYaw);
    st.accuracy = this.own(C.accuracy); st.sprintPenalty = this.own(C.tired);
    st.railOn = this.flag(OWN.RAIL_ON);
    const e = this.event;
    if (!e) return NOTHING;
    const [dry, mode, swing, shots] = e;
    return {
      dry: !!dry, modeChanged: !!mode, swing: swing === 2 ? 'stab' : swing ? 'slash' : null,
      results: shots.map(([o, d, end, n, playerId, f]): ShotResult => ({
        origin: vec(o, 1000), dir: vec(d, 1e4), end: vec(end, 1000), normal: n ? vec(n, 1e4) : null,
        targetId: null, playerId: playerId || null, head: (f & SHOT_F.HEAD) !== 0, killed: false, melee: (f & SHOT_F.MELEE) !== 0,
      })),
    };
  }
}

/**
 * After a jump: whatever moves on the HUD began seconds ago in the replay, but only just now on the page (a level popping up, a toast sliding
 * in). It has long come to rest.
 */
function settle() {
  const hud = document.getElementById('hud');
  for (const a of hud?.getAnimations({ subtree: true }) ?? []) if (Number.isFinite(Number(a.effect?.getComputedTiming().endTime))) a.finish();
}

const vec = (v: number[], k: number) => new THREE.Vector3(v[0]! / k, v[1]! / k, v[2]! / k);

// ------------------------------------------------------------------ other versions, other people's files

/**
 * A replay may be older than the game (a gun that has gone since), or a file from anywhere. The parts that become names,
 * models and lists on the screen are checked once, here, as the server does for a live match.
 */
function clean(c: Chunk): Chunk {
  c.key.roster = roster(c.key.roster);
  c.key.loadout = loadout(c.key.loadout);
  c.key.mods = cleanMods(c.key.mods);
  for (const m of c.msgs) {
    const [, , type, p] = m;
    if (type === 'roster') m[3] = roster(p as RosterEntry[]);
    else if (type === 'spawn') { const s = p as SpawnMsg; s.loadout = loadout(s.loadout); s.mods = cleanMods(s.mods); }
    else if (type === 'loadout') m[3] = loadout(p as LoadoutIds);
    else if (type === 'mods') m[3] = cleanMods(p);
    else if (type === 'death') { const d = p as DeathMsg; d.weapon = String(d.weapon).replace(/[^\w-]/g, ''); d.streak |= 0; d.multi |= 0; d.ended |= 0; }
    else if (type === 'snap') m[3] = (p as SnapshotMsg).map((v, i) => (i === 0 ? Number(v) : v)) as SnapshotMsg;
  }
  return c;
}
const known = (id: unknown, or: string) => (typeof id === 'string' && Object.hasOwn(WEAPONS, id) ? id : or);
const loadout = (ids: LoadoutIds): LoadoutIds => [known(ids?.[0], DEFAULT_LOADOUT[0]), known(ids?.[1], DEFAULT_LOADOUT[1]), known(ids?.[2], DEFAULT_LOADOUT[2])];
const roster = (list: RosterEntry[]): RosterEntry[] =>
  (Array.isArray(list) ? list : []).map((r) => ({
    ...r, id: Number(r.id), team: Number(r.team), name: sanitizeName(r.name), kills: Number(r.kills) || 0, deaths: Number(r.deaths) || 0, assists: Number(r.assists) || 0, hs: Number(r.hs) || 0,
    loadout: loadout(r.loadout), mods: cleanMods(r.mods),
  }));
