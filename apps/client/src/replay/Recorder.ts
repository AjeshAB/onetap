import { FIRE_MODES, type DeathMsg, type MatchMsg, type RosterEntry, type SkinChoice } from '@blockops/shared';
import type { Player } from '../game/Player.ts';
import type { ShotResult, Weapon } from '../game/Weapon.ts';
import { C, ChunkWriter, OWN, OWN_EVENT, RECORDED, SHOT_F, toCol, type KeyFrame, type OwnEvent, type OwnShot, type ReplayMeta, type SkinList } from './format.ts';

/** Where a recording goes while it is made (store.ts). Nothing here waits for it. */
export interface Sink {
  chunk(meta: ReplayMeta, i: number, bytes: Uint8Array, skins: SkinList): void;
  /** The last word on it; `keep` false: too short to be worth having. */
  close(meta: ReplayMeta, keep: boolean): void;
}

/** What `Weapon.tick` gives back, as far as a replay needs it. */
export interface OwnResult {
  dry: boolean;
  modeChanged: boolean;
  swing: 'slash' | 'stab' | null;
  results: ShotResult[];
}

export interface OwnTick {
  p: Player;
  w: Weapon;
  res: OwnResult;
  want: number;
  inspect: boolean;
  hp: number;
}

/** Shorter than this and it's thrown away: joined and left again. */
const WORTH_KEEPING = 15 * 60;

/**
 * Writes down a match while you play it (docs/design/REPLAYS.md). Costs next to nothing: 26 numbers a tick into a buffer
 * that is there already, every server message packed again as it comes (about 45 a second), and every 20 s a chunk handed
 * to the browser, which compresses and stores it on threads of its own. The server never knows.
 */
export class Recorder {
  private chunk: ChunkWriter;
  private chunkN = 0;
  /** Ticks so far. */
  private t = 0;
  private lastAt = 0;
  private roster: Map<number, RosterEntry>;
  private readonly skins: Map<number, SkinChoice>;
  private closed = false;

  constructor(
    private readonly meta: ReplayMeta,
    /** Everything that is true right now (Game). */
    private readonly key: () => KeyFrame,
    skins: Iterable<[number, SkinChoice]>,
    private readonly sink: Sink,
    /** When the last tick was (ms, performance.now's clock). */
    at: number,
  ) {
    this.lastAt = at;
    this.skins = new Map(skins);
    const k = key();
    this.roster = new Map(k.roster.map((r) => [r.id, r]));
    this.chunk = new ChunkWriter(0, k);
    this.meta.live = true;
    this.match(k.match);
  }

  /** A message from the server, as it reaches the game. */
  message(type: string, m: unknown) {
    if (this.closed || !RECORDED.has(type)) return;
    if (type === 'skin') {
      const [id, choice] = m as [number, SkinChoice];
      this.skins.set(id, choice ?? null);
      return;
    }
    this.chunk.message(performance.now() - this.lastAt, type, m);
    if (type === 'roster') this.roster = new Map((m as RosterEntry[]).map((r) => [r.id, r]));
    else if (type === 'death') this.mark(m as DeathMsg);
    else if (type === 'match') this.match(m as MatchMsg);
  }

  /** One tick of you, at `at` (ms). Called right after it. */
  tick({ p, w, res, want, inspect, hp }: OwnTick, at: number) {
    if (this.closed) return;
    const { chunk } = this, r = chunk.row(), { move } = p, { st } = w, c = p.correction;
    const put = (col: number, v: number) => { r[col] = toCol(col, v); };
    put(C.dt, Math.max(0, Math.min(600_000, at - this.lastAt)));
    // (With what is left of the last small correction from the server: where you saw yourself, not where you were told)
    put(C.x, p.feet.x + c.x); put(C.y, p.feet.y + c.y); put(C.z, p.feet.z + c.z);
    put(C.vx, move.vel.x); put(C.vy, move.vel.y); put(C.vz, move.vel.z);
    put(C.yaw, p.yaw); put(C.pitch, p.pitch); put(C.eye, p.eye);
    put(C.slide, move.slideTime); put(C.landed, p.landed);
    r[C.flags] = (move.grounded ? OWN.GROUNDED : 0) | (move.crouched ? OWN.CROUCHED : 0) | (move.sprinting ? OWN.SPRINTING : 0) | (move.jumped ? OWN.JUMPED : 0) | (move.slid ? OWN.SLID : 0)
      | (move.flying ? OWN.FLYING : 0) | (inspect ? OWN.INSPECT : 0) | (st.railOn ? OWN.RAIL_ON : 0);
    r[C.want] = want; r[C.slot] = st.slot;
    for (let i = 0; i < 3; i++) r[C.m0 + i] = st.mags[i] ?? 0;
    r[C.mode] = FIRE_MODES.indexOf(st.modes[st.slot] ?? 'semi');
    put(C.reload, st.reloading); put(C.ads, st.ads); put(C.punchPitch, st.punchPitch); put(C.punchYaw, st.punchYaw);
    put(C.accuracy, st.accuracy); put(C.tired, st.sprintPenalty);
    put(C.hp, hp);
    if (res.dry || res.modeChanged || res.swing || res.results.length) chunk.message(0, OWN_EVENT, ownEvent(res));
    chunk.next();
    this.lastAt = at;
    this.t++;
    if (chunk.full) this.cut();
  }

  /** The chunk is full (or this is the end): off it goes, and the next one starts with everything that is true now. */
  private cut() {
    const { chunk } = this;
    this.meta.ticks = this.t;
    this.meta.chunks = ++this.chunkN;
    this.chunk = new ChunkWriter(this.t, this.key());
    this.sink.chunk(this.meta, this.chunkN - 1, chunk.bytes(), [...this.skins]);
  }

  private mark(m: DeathMsg) {
    const me = this.meta.myId, t = this.t, name = (id: number) => this.roster.get(id)?.name ?? '';
    const base = { t, weapon: m.weapon, ...(m.head ? { head: true } : {}) };
    if (m.victim === me) {
      this.meta.deaths++;
      this.meta.marks.push({ ...base, kind: 'death', who: m.killer && m.killer !== me ? name(m.killer) : '' });
    } else if (m.killer === me) {
      this.meta.kills++;
      this.meta.marks.push({ ...base, kind: 'kill', who: name(m.victim), multi: m.multi, streak: m.streak });
    } else if (m.assist === me) {
      this.meta.assists++;
      this.meta.marks.push({ ...base, kind: 'assist', who: name(m.victim) });
    }
  }

  private match(m: MatchMsg) {
    if (m.phase === 'results') {
      const mine = this.roster.get(this.meta.myId)?.team ?? 0;
      this.meta.result = { won: m.winner === mine, draw: m.winner === -1 };
      this.meta.opens = 0; // over: anybody may see where everybody was
    } else if (!m.warmup) this.meta.opens = Date.now() + m.remaining * 1000;
  }

  /** That was it: the match is over, or you left. */
  close() {
    if (this.closed) return;
    const keep = this.t >= WORTH_KEEPING;
    if (keep && this.chunk.n > 0) this.cut();
    this.closed = true;
    this.meta.live = false;
    this.sink.close(this.meta, keep);
  }

  get seconds() {
    return this.t / 60;
  }
}

/** As small numbers as they need to be: mm for places, 1e-4 for directions. */
const mm = (v: { x: number; y: number; z: number }, k = 1000) => [Math.round(v.x * k), Math.round(v.y * k), Math.round(v.z * k)];

export function ownEvent(res: OwnResult): OwnEvent {
  return [
    res.dry ? 1 : 0, res.modeChanged ? 1 : 0, res.swing === 'stab' ? 2 : res.swing ? 1 : 0,
    res.results.map((s): OwnShot => [mm(s.origin), mm(s.dir, 1e4), mm(s.end), s.normal ? mm(s.normal, 1e4) : 0, s.playerId ?? 0, (s.head ? SHOT_F.HEAD : 0) | (s.melee ? SHOT_F.MELEE : 0)]),
  ];
}
