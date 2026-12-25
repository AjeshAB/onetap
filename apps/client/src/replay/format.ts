import { Packr, Unpackr } from 'msgpackr';
import type { LoadoutIds, MatchMsg, RosterEntry, SkinChoice, SnapshotMsg, SnapPlayer, TimeOfDay, WeaponMods } from '@blockops/shared';

/**
 * What a replay is made of (docs/design/REPLAYS.md, ADR-0014). No browser or game code in here: scripts/replay-test.ts runs it.
 *
 * A replay is a match as this client lived it: **your own state 60 times a second** (`COLS`, results and not inputs, so a
 * balance change never bends an old replay) and **what the server sent** (`RECORDED`), in the order it came. Cut into
 * chunks of 20 s that each start with a `KeyFrame`: any chunk can be played without the ones before it.
 */

/**
 * Goes up when a chunk can no longer be read as it is written here. Game updates don't touch it. Changing the payload of a
 * message in `RECORDED` does: then translate the old shape in `upgrade()`.
 */
export const REPLAY_FORMAT = 2; // (1: the game before it was One Tap, with other modes, maps and guns: those can't be played any more)
export const CHUNK_TICKS = 1200; // 20 s

// ------------------------------------------------------------------ your own state, one row a tick

/** [column, how many steps to one]. Kept as whole numbers: 0.1 mm, a thousandth of a degree, and so on. */
export const COLS = [
  ['dt', 1000], // ms since the tick before (16.667, more after a stall)
  ['x', 1e4], ['y', 1e4], ['z', 1e4],
  ['vx', 1e3], ['vy', 1e3], ['vz', 1e3],
  ['yaw', 1e5], ['pitch', 1e5],
  ['eye', 1e4],
  ['slide', 1e3], ['landed', 1e3],
  ['flags', 1],
  ['want', 1], // the slot you asked for (what's on screen)
  ['slot', 1], // the slot the weapon simulation is on
  ['m0', 1], ['m1', 1], ['m2', 1],
  ['mode', 1],
  ['reload', 1e4], ['ads', 1e4], ['punchPitch', 1e4], ['punchYaw', 1e4],
  ['accuracy', 1e4], ['tired', 1e4],
  ['hp', 10],
] as const;
export type Col = (typeof COLS)[number][0];
export const NCOLS = COLS.length;
/** Column → its place in a row. */
export const C = Object.fromEntries(COLS.map(([name], i) => [name, i])) as Record<Col, number>;
const SCALE = COLS.map(([, k]) => k);

/** Bits of the `flags` column. */
export const OWN = { GROUNDED: 1, CROUCHED: 2, SPRINTING: 4, JUMPED: 8, SLID: 16, FLYING: 32, INSPECT: 64, RAIL_ON: 128 } as const;

/** What your weapon did in a tick: [dry, mode changed, swing 0 / 1 slash / 2 stab, hits and holes]. */
export type OwnShot = [origin: number[], dir: number[], end: number[], normal: number[] | 0, playerId: number, flags: number];
export type OwnEvent = [dry: number, mode: number, swing: number, shots: OwnShot[]];
export const SHOT_F = { HEAD: 1, MELEE: 2 } as const;
/** The name of the event above among the server's messages. */
export const OWN_EVENT = '@own';

// ------------------------------------------------------------------ what the server sent

/** The messages kept. Not the ones about the connection ('ack', 'pong'), the vote and the move to the next map. */
export const RECORDED: ReadonlySet<string> = new Set([
  'roster', 'snap', 'killcam', 'chat', 'cheat', 'cmdlog', 'pings', 'shot', 'hit', 'dmg', 'death', 'spawn', 'match', 'notice',
  'loadout', 'mods', 'skin',
]);
/** Those that change what is true from then on: the only ones a jump along the timeline has to go through. */
export const LASTING: ReadonlySet<string> = new Set(['roster', 'cheat', 'pings', 'death', 'spawn', 'match', 'loadout', 'mods', 'skin']);

/** One message: it came `off` ms after the tick before tick `i` of its chunk. */
export type TapeMsg = [i: number, off: number, type: string, payload: unknown];

/** Everything that is true at a moment, for starting there. Times in ms, from that moment. */
export interface KeyFrame {
  /** The server tick of the newest snapshot. */
  tick: number;
  roster: RosterEntry[];
  /** With `remaining` as it was at that moment. */
  match: MatchMsg;
  pings: [number, number][];
  alive: boolean;
  maxHp: number;
  loadout: LoadoutIds;
  /** What's on your guns. Missing: nothing (recorded before there were parts). */
  mods?: WeaponMods;
  death: { killer: number; x: number; y: number; z: number; ago: number; left: number } | null;
  lastKiller: number;
  /** Your kills of the last seconds: how long ago each was. */
  kills: number[];
  respawns: [id: number, left: number][];
  killedBy: [number, number][];
  killedWho: [number, number][];
}

export interface Chunk {
  /** The replay's tick its first row is. */
  from: number;
  n: number;
  key: KeyFrame;
  /** `n` rows of NCOLS. */
  own: Float64Array;
  msgs: TapeMsg[];
}

/** A moment on the timeline. */
export interface Mark {
  /** Tick of the replay. */
  t: number;
  kind: 'kill' | 'death' | 'assist';
  weapon: string;
  /** Who it was, on the other side of it. */
  who: string;
  head?: boolean;
  /** Your quick kills in a row with this one (2 = double), and your streak. */
  multi?: number;
  streak?: number;
}

/** What the list of replays shows, and what is needed to start one. Plain data. */
export interface ReplayMeta {
  id: string;
  format: number;
  /** Which version of the map (mapVersion.ts). Not the game's: a replay outlives updates. */
  mapVersion: string;
  /** The game's version, to show. */
  game: string;
  /** Date.now() of its first tick. */
  at: number;
  map: string;
  time: TimeOfDay;
  name: string;
  myId: number;
  roomName: string;
  /** Length in ticks and chunks, and what it takes on disk. */
  ticks: number;
  chunks: number;
  bytes: number;
  marks: Mark[];
  kills: number;
  deaths: number;
  assists: number;
  /** How the match went, if you were there to the end. */
  result: { won: boolean; draw: boolean } | null;
  /** Can't be watched before this moment (Date.now()): a match you left goes on without you. 0 = any time. */
  opens: number;
  /** Still being recorded (or the tab went away in the middle of it). */
  live?: boolean;
}

// ------------------------------------------------------------------ packing

const packr = new Packr({ useRecords: false, encodeUndefinedAsNil: true });
const unpackr = new Unpackr({ useRecords: false, mapsAsObjects: true });
export const pack = (v: unknown): Uint8Array => new Uint8Array(packr.pack(v)); // (its own copy: the packer writes into a shared buffer)
export const unpack = (b: Uint8Array): unknown => unpackr.unpack(b);

/**
 * Rows → bytes that compress well: per column the steps from one tick to the next, their low bytes together, then the next
 * bytes, and so on (nearly all zeros). 15 minutes of 16 players take about 2 MB in all.
 */
export function packRows(rows: Int32Array, n: number): Uint8Array {
  const out = new Uint8Array(n * NCOLS * 4);
  for (let c = 0; c < NCOLS; c++) {
    let was = 0;
    const at = c * n * 4;
    for (let i = 0; i < n; i++) {
      const v = rows[i * NCOLS + c]!, d = (v - was) | 0, z = (d << 1) ^ (d >> 31); // (small steps down are small numbers too)
      was = v;
      out[at + i] = z & 255;
      out[at + n + i] = (z >>> 8) & 255;
      out[at + 2 * n + i] = (z >>> 16) & 255;
      out[at + 3 * n + i] = z >>> 24;
    }
  }
  return out;
}

export function unpackRows(b: Uint8Array, n: number): Float64Array {
  if (b.length !== n * NCOLS * 4) throw new Error('replay: rows of the wrong length');
  const out = new Float64Array(n * NCOLS);
  for (let c = 0; c < NCOLS; c++) {
    let v = 0;
    const at = c * n * 4, k = SCALE[c]!;
    for (let i = 0; i < n; i++) {
      const z = b[at + i]! | (b[at + n + i]! << 8) | (b[at + 2 * n + i]! << 16) | (b[at + 3 * n + i]! << 24);
      v = (v + ((z >>> 1) ^ -(z & 1))) | 0;
      out[i * NCOLS + c] = v / k;
    }
  }
  return out;
}
/** A value as it goes into a row. */
export const toCol = (c: number, v: number) => Math.round(v * SCALE[c]!);

/** Snapshots: every player's steps since the one before, in the server's own rounding (mm, 1e-4 rad, cm/s): nothing is lost. */
const SNAP = [1, 1000, 1000, 1000, 1e4, 1e4, 1, 100] as const;
export class SnapCoder {
  private last = new Map<number, number[]>();

  encode([tick, players, ...rest]: SnapshotMsg): unknown {
    const list = players.map((p) => {
      const now = SNAP.map((k, i) => Math.round(p[i]! * k)), was = this.last.get(p[0]);
      this.last.set(p[0], now);
      // (Flags as they are; a player not seen before in this chunk: all of it, marked by a ninth number)
      return was ? now.map((v, i) => (i === 0 || i === 6 ? v : v - was[i]!)) : [...now, 1];
    });
    return [tick, list, ...rest];
  }

  decode(raw: unknown): SnapshotMsg {
    const [tick, list, ...rest] = raw as [number, number[][], ...unknown[]];
    const players = list.map((d) => {
      const was = d.length > 8 ? null : this.last.get(d[0]!);
      const now = SNAP.map((_, i) => (was && i !== 0 && i !== 6 ? was[i]! + d[i]! : d[i]!));
      this.last.set(d[0]!, now);
      return now.map((v, i) => v / SNAP[i]!) as SnapPlayer;
    });
    return [tick, players, ...rest] as SnapshotMsg;
  }
}

/** A chunk while it is being written. */
export class ChunkWriter {
  private readonly rows = new Int32Array(CHUNK_TICKS * NCOLS);
  private readonly msgs: Uint8Array[] = [];
  private readonly snaps = new SnapCoder();
  private size = 0;
  n = 0;

  private readonly key: Uint8Array;

  constructor(readonly from: number, key: KeyFrame) {
    this.key = pack(key); // (now: the game goes on changing what's in it)
  }

  get full() {
    return this.n >= CHUNK_TICKS;
  }

  message(off: number, type: string, payload: unknown) {
    // Packed at once: the game keeps hold of some of these objects and changes them
    const b = pack([this.n, Math.round(off * 100) / 100, type, type === 'snap' ? this.snaps.encode(payload as SnapshotMsg) : payload]);
    this.msgs.push(b);
    this.size += b.length;
  }

  /** The row to fill in for this tick (whole numbers: `toCol`); then `next()`. */
  row(): Int32Array {
    return this.rows.subarray(this.n * NCOLS, (this.n + 1) * NCOLS);
  }
  next() {
    this.n++;
  }

  bytes(): Uint8Array {
    const msgs = new Uint8Array(this.size);
    let at = 0;
    for (const m of this.msgs) { msgs.set(m, at); at += m.length; }
    return pack({ v: REPLAY_FORMAT, from: this.from, n: this.n, key: this.key, own: packRows(this.rows, this.n), msgs });
  }
}

export function readChunk(b: Uint8Array): Chunk {
  const c = unpack(b) as { v: number; from: number; n: number; key: Uint8Array; own: Uint8Array; msgs: Uint8Array };
  if (c?.v < REPLAY_FORMAT) throw new Error('This replay was made with an older version of the game.');
  if (!(c?.v <= REPLAY_FORMAT)) throw new Error('This replay was made with a newer version of the game.');
  if (!(Number.isInteger(c.n) && c.n > 0 && c.n <= CHUNK_TICKS)) throw new Error('replay: a broken chunk');
  const snaps = new SnapCoder(), msgs: TapeMsg[] = [];
  if (c.msgs.length)
    unpackr.unpackMultiple(c.msgs, (m: unknown) => {
      const [i, off, type, payload] = m as TapeMsg;
      // (Only what the game records itself: a file may come from anywhere)
      if (type === OWN_EVENT || RECORDED.has(type)) msgs.push([i, off, type, type === 'snap' ? snaps.decode(payload) : payload]);
    });
  return upgrade({ from: c.from, n: c.n, key: unpack(c.key) as KeyFrame, own: unpackRows(c.own, c.n), msgs }, c.v);
}

/** Chunks of older formats, brought up to what the game reads now. (There are none it can still play.) */
function upgrade(c: Chunk, _format: number): Chunk {
  return c;
}

/** Everyone's skin, kept once per replay. */
export type SkinList = [id: number, choice: SkinChoice][];
