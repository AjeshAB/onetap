/**
 * Inputs are limited in real time (apps/server/src/rooms/InputBudget.ts): nobody honest may ever notice, and nobody gets further by
 * sending more or sooner.
 *   npx tsx scripts/input-rate.ts [seeds=3]
 *
 * The real match room and the game's own Player, in one process on a clock of their own (a millisecond at a time), so a
 * minute takes seconds and the same seed plays the same.
 *
 * 1. Honest players with 150 ms of lag and 20 ms of jitter, at 30 to 240 frames a second, whose frames hang for half a second, whose
 *    connection hangs, whose tab goes to the background; the server stands still for 0.4 and 1 s; people join, respawn, and a new match
 *    begins. Every input has to count, none may wait for time to go by, and the server must never correct anybody.
 * 2. Bad connections of all sorts, next to a server that lets everything in (the last half second of what waits, 4 a tick): nobody may
 *    lose more inputs with the limit than without it, nor have them wait for longer.
 * 3. Clients that send as much as they like, whenever they like: how far they get in 10 s, next to somebody honest.
 */
import {
  DEFAULT_LOADOUT, ONETAP, PlayerBody, TICK_DT, createMapWorld, encodeInput, initPhysics, mapById, oneTapMap, speedMulOf,
  type AckMsg, type InputCmd, type MoveInput, type SnapshotMsg, type SpawnMsg, type WelcomeMsg,
} from '../packages/shared/src/index.ts';
import { Player, type PendingInput } from '../apps/client/src/game/Player.ts';
import type { Physics } from '../apps/client/src/game/Physics.ts';

const SEEDS = Number(process.argv[2] ?? 3);
let clock = 0;
Object.defineProperty(performance, 'now', { value: () => clock, configurable: true });
let seed = 1;
Math.random = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const { MatchRoom } = await import('../apps/server/src/rooms/MatchRoom.ts');
await initPhysics();
const log = console.log;
console.log = () => {};
let fails = 0;
const check = (ok: boolean, what: string) => { if (!ok) fails++; log(`${ok ? 'ok  ' : 'BAD '} ${what}`); };
/* eslint-disable @typescript-eslint/no-explicit-any */

/** A connection one way: in order, `half` ms late and up to `jitter` more. While it hangs nothing gets through, then all of it at once. */
class Lane {
  private readonly queue: [due: number, f: () => void][] = [];
  private last = 0;
  hung = 0;
  constructor(private readonly half: number, private readonly jitter: number) {}
  add(f: () => void) { this.at(clock + this.half + Math.random() * this.jitter, f); }
  protected at(due: number, f: () => void) { this.queue.push([(this.last = Math.max(this.last, due)), f]); }
  pump() { if (clock >= this.hung) while (this.queue.length && this.queue[0]![0] <= clock) this.queue.shift()![1](); }
}
/** What a bad connection does to a message sent now: how long it takes (ms), how long the ones after it are held up, and how far apart they come after that. */
interface Weather { late(t: number): number; hold(t: number): number; apart?: number; every?: number }
/** The same as TCP does it: whatever is lost holds up all that comes after, then it comes at once, or bit by bit. */
class BadLane extends Lane {
  private until = 0; private after = 0;
  constructor(private readonly w: Weather, private readonly from = clock) { super(0, 0); }
  override add(f: () => void) {
    const t = clock - this.from, hold = this.w.hold(t);
    if (hold) this.until = Math.max(this.until, clock + hold);
    let due = Math.max(clock + this.w.late(t), this.until);
    if (this.w.every) due = Math.ceil(due / this.w.every) * this.w.every;
    due = Math.max(due, this.after + (due <= this.until || due <= this.after + (this.w.apart ?? 0) ? this.w.apart ?? 0 : 0));
    this.after = due;
    this.at(due, f);
  }
}

/** One room, and the event loop it lives in. */
class Server {
  room: any;
  private readonly handlers = new Map<string, (c: unknown, m: unknown) => void>();
  private loop = () => {};
  private next = 0;
  /** What came in while it stood still. */
  private readonly socket: (() => void)[] = [];
  still = 0;
  readonly clients = new Map<string, (type: string, m: any) => void>();
  /** Inputs worked through, per player and tick, with whoever they were from. */
  readonly done = new Map<number, number[]>();
  constructor(readonly map: string) {}
  async open() {
    const room: any = (this.room = new MatchRoom());
    Object.defineProperty(room, 'metadata', { value: {}, writable: true });
    room.setMetadata = async (m: unknown) => { room.metadata = m; };
    room.onMessage = (type: string, f: any) => this.handlers.set(type, f);
    room.setSimulationInterval = (f: () => void) => { this.loop = f; };
    room.broadcast = (type: string, m: any, o?: any) => { for (const [id, f] of this.clients) if (id !== o?.except?.sessionId) f(type, m); };
    await room.onCreate({ map: this.map, maxPlayers: 16, killLimit: 100, timeLimit: 15, roomName: 'inputs', maxHp: 100 });
    const run = room.processInput.bind(room);
    room.processInput = (p: any, cmd: any) => { this.done.get(p.id)?.push(clock); const f = p.body.feet, x = f.x, z = f.z; run(p, cmd); p.went = (p.went ?? 0) + Math.min(1, Math.hypot(f.x - x, f.z - z)); };
  }
  join(id: string, get: (type: string, m: any) => void) {
    this.clients.set(id, get);
    this.room.onJoin({ sessionId: id, id, send: get, leave() {}, error() {} }, { playerName: id, loadout: DEFAULT_LOADOUT });
    const p = this.room.players.get(id);
    this.done.set(p.id, []);
    return p;
  }
  /** Something got to the server: worked through at once, or when it's back. */
  got(id: string, cmd: unknown) { const f = () => this.handlers.get('in')!({ sessionId: id }, cmd); if (clock < this.still || this.socket.length) this.socket.push(f); else f(); }
  step() {
    if (clock < this.still) return;
    // (Back again: Node may look at its timers or at the network first)
    const first = this.socket.length > 0 && Math.random() < 0.5;
    if (first) for (const f of this.socket.splice(0)) f();
    if (clock >= this.next) { this.next = clock + 8 + Math.random() * 8; this.loop(); }
    for (const f of this.socket.splice(0)) f();
  }
}

/** An honest player: Game.frame and Game.tick without the pictures. */
class Honest {
  private readonly world;
  readonly player: Player;
  private readonly inbox: Lane; private readonly outbox: Lane;
  readonly actor: any;
  private seq = 0; private lastTick = 0;
  private pending: PendingInput[] = [];
  private last = 0; private nextFrame = 0; private acc = 0;
  /** Its frames hang (or the tab is in the background) until then. */
  frozen = 0;
  private quiet = Infinity;
  private id = 0;
  /** Corrections of more than two millimetres: [m, when]. (One is possible if the server stands still for a second while you're away.) */
  readonly off: [number, number][] = [];
  acks = 0;
  /** Since then its inputs are looked at (ms), and those that were sent. */
  sent = 0;
  private yaw = Math.random() * 6; private turn = 0; private keys = { f: 1, r: 0, s: true, c: false, j: 0 };
  constructor(readonly name: string, readonly server: Server, private readonly fps: number, readonly lag: number, jitter: number, loading: number, weather?: Weather, private readonly fast = 1) {
    const map = oneTapMap(mapById(server.map).def);
    this.world = createMapWorld(map);
    this.player = new Player({ world: this.world, tags: new Map() } as unknown as Physics);
    this.inbox = weather ? new BadLane(weather) : new Lane(lag / 2, jitter); this.outbox = weather ? new BadLane(weather) : new Lane(lag / 2, jitter);
    this.actor = server.join(name, (type, m) => { const copy = type === 'ack' ? structuredClone(m) : m; this.inbox.add(() => this.hear(type, copy)); });
    this.frozen = clock + loading;
  }
  hang(ms: number) { this.inbox.hung = this.outbox.hung = clock + ms; }
  /** Nothing at all happens on its side: what the server says waits too. */
  stop(ms: number) { this.frozen = this.inbox.hung = clock + ms; }
  private hear(type: string, m: any) {
    if (type === 'welcome') { const w = m as WelcomeMsg; this.id = w.id; this.spawn(w.spawn); }
    else if (type === 'spawn') this.spawn(m as SpawnMsg);
    else if (type === 'snap') this.lastTick = (m as SnapshotMsg)[0];
    else if (type === 'ack') {
      const [seq, state] = m as AckMsg;
      while (this.pending.length && this.pending[0]!.seq <= seq) this.pending.shift();
      const err = this.player.reconcile(state, this.pending);
      if (clock < this.quiet || !this.seq) return;
      this.acks++;
      if (err > 0.002) this.off.push([err, clock]);
    }
  }
  /** (Put somewhere by the server: until it has all inputs from after that, the two differ, as ever) */
  private spawn(m: SpawnMsg) { this.player.spawn(m.x, m.y, m.z, m.yaw); this.quiet = Math.max(clock, this.frozen) + 2 * this.lag + 150; }
  step() {
    this.inbox.pump(); this.outbox.pump();
    if (!this.id || clock < this.frozen || clock < this.nextFrame) return;
    this.nextFrame = Math.max(this.nextFrame + 1000 / this.fps, clock - 5);
    const dt = Math.min(((clock - this.last) / 1000) * this.fast, 0.25);
    this.last = clock;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= TICK_DT && steps < 8) { this.tick(); this.acc -= TICK_DT; steps++; }
    if (steps === 8) this.acc = 0;
  }
  private tick() {
    if (Math.random() < 0.02) { this.turn = (Math.random() - 0.5) * 4; this.keys = { f: Math.random() < 0.85 ? 1 : -1, r: Math.random() < 0.3 ? 1 : 0, s: Math.random() < 0.6, c: Math.random() < 0.1, j: Math.random() < 0.3 ? 1 : 0 }; }
    this.yaw += this.turn * TICK_DT;
    const p = this.player, k = this.keys, seq = ++this.seq, jumpPressed = k.j === 1;
    const move: MoveInput = { forward: k.f, right: k.r, jump: k.j > 0, crouch: k.c, sprint: k.s, ads: false, yaw: this.yaw, speedMul: speedMulOf(this.actor.loadout[0], 0), gravity: ONETAP.gravity };
    if (k.j) k.j = k.j > 4 ? 0 : k.j + 1;
    p.tick(move, jumpPressed, TICK_DT);
    if (this.pending.length < 180) this.pending.push({ seq, move: { ...move }, jumpPressed });
    const cmd = encodeInput(seq, move, jumpPressed, 0, { fire: false, reload: false, toggleMode: false, slot: 0, renderTick: this.lastTick - 6 });
    this.sent++;
    this.outbox.add(() => this.server.got(this.name, cmd));
  }
}

/** How fast they run in a circle (rad/s). */
const TURN = 3;
/** Somebody who writes their own client: `rate(t)` inputs a millisecond, t ms after joining. */
class Rogue {
  private seq = 0; private owed = 0; private readonly at = clock; readonly actor: any;
  constructor(readonly name: string, private readonly server: Server, private readonly rate: (t: number) => number) { this.actor = server.join(name, () => {}); }
  step() {
    this.owed += this.rate(clock - this.at);
    for (; this.owed >= 1; this.owed--) this.server.got(this.name, [++this.seq, 1 | 128, ((clock - this.at) / 1000) * TURN, 0, this.server.room.serverTick] satisfies InputCmd);
  }
}

/** The spawn with the most room to run a circle in. */
function open(map: string): [number, number, number] {
  const { def } = mapById(map), body = new PlayerBody(createMapWorld(def));
  let best = def.spawns[0]!.p, far = 0;
  for (const { p } of def.spawns) {
    let way = 0;
    body.teleport(...p);
    for (let t = 0; t < 600; t++) { const { x, z } = body.feet; body.tick({ forward: 1, right: 0, jump: false, crouch: false, sprint: true, ads: false, yaw: (t / 60) * TURN, speedMul: 1 }, false, TICK_DT); way += Math.hypot(body.feet.x - x, body.feet.z - z); }
    if (way > far) { far = way; best = p; }
  }
  return best;
}

const play = async (server: Server, who: { step(): void }[], ms: number, each?: (t: number) => void) => {
  for (let t = 0; t < ms; t++) { clock++; for (const w of who) w.step(); server.step(); each?.(t); }
};

for (const map of ['saffron', 'afterhours']) for (let n = 1; n <= SEEDS; n++) {
  // ── 1. honest
  seed = n * 7919;
  {
    const server = new Server(map);
    await server.open();
    const all = [
      new Honest('30 fps', server, 30, 150, 20, 300), new Honest('60 fps', server, 60, 150, 20, 900), new Honest('144 fps', server, 144, 150, 20, 2500), new Honest('240 fps', server, 240, 150, 20, 4000),
      new Honest('9 fps', server, 9, 150, 20, 500), new Honest('no lag', server, 60, 0, 0, 100), new Honest('frames hang', server, 60, 150, 20, 700), new Honest('tab away', server, 60, 150, 20, 700),
      new Honest('connection hangs', server, 60, 150, 20, 700), new Honest('page hangs', server, 60, 150, 20, 700),
    ];
    const by = (name: string) => all.find((h) => h.name === name)!;
    let waited = 0;
    const update = server.room.update.bind(server.room);
    server.room.update = () => {
      const before = new Map(all.map((h) => [h, server.done.get(h.actor.id)!.length]));
      update();
      for (const h of all) { const q = h.actor.inputs?.queue ?? h.actor.queue; if (q.length && server.done.get(h.actor.id)!.length - before.get(h)! < 4) waited++; }
    };
    const respawns = () => { for (const h of all) if (Math.random() < 0.5) server.room.respawn(h.actor); };
    await play(server, all, 60_000, (t) => {
      if (t % 5000 === 3000) by('frames hang').frozen = clock + 500;
      if (t % 13000 === 8000) by('tab away').frozen = clock + 5000;
      if (t % 4000 === 1500) by('connection hangs').hang(150 + Math.random() * 250);
      if (t % 10_000 === 5000) by('page hangs').stop(800 + Math.random() * 2000);
      if (t === 12_000 || t === 31_000) server.still = clock + 400;
      if (t === 21_000 || t === 41_000) server.still = clock + 1000;
      if (t % 9000 === 6000) respawns();
      if (t === 36_000) server.room.startMatch();
      if (t === 27_000) all.push(new Honest('late', server, 60, 150, 20, 1500));
    });
    // (Nobody sends any more: what's on its way still gets there)
    for (const h of all) h.frozen = Infinity;
    await play(server, all, 1500);
    const lost = all.reduce((a, h) => a + h.sent - server.done.get(h.actor.id)!.length, 0), sent = all.reduce((a, h) => a + h.sent, 0), acks = all.reduce((a, h) => a + h.acks, 0), off = all.flatMap((h) => h.off.map(([e, t]) => [e, t, h.name] as const));
    check(lost === 0 && waited === 0 && !off.length && acks > 5000, `${map}, ${all.length} honest players for a minute: ${lost} of ${sent} inputs lost, ${waited} times one had to wait, ${off.length} of ${acks} answers corrected them`);
    if (process.env.WHY) { for (const h of all) log(`       ${h.name}: ${h.sent} sent, ${h.sent - server.done.get(h.actor.id)!.length} lost`); for (const [e, t, w] of off.slice(0, 12)) log(`       ${w}: ${(e * 100).toFixed(1)} cm at ${((t % 1e6) / 1000).toFixed(2)} s`); }
  }

  // ── 2. bad connections
  seed = n * 15485863;
  {
    const server = new Server(map);
    await server.open();
    const r = Math.random, chance = (p: number, ms: () => number) => () => (r() < p ? ms() : 0);
    let walk = 100;
    const gap = (every: number, ms: () => number) => { let next = 4000 + r() * every; return (t: number) => { if (t < next) return 0; next = t + every * (0.7 + r() * 0.6); return ms(); }; };
    const kinds: [string, Weather, number?][] = [
      ['wifi', { late: () => 20 + r() * 60, hold: chance(0.02, () => 60 + r() * 100) }],
      ['a phone', { late: () => (walk = Math.max(40, Math.min(300, walk + (r() < 0.01 ? (r() - 0.5) * 300 : 0)))) + r() * 80, hold: chance(0.02, () => 150 + r() * 350) }],
      ['far away', { late: () => 125 + r() * 20, hold: chance(0.01, () => 300) }],
      ['all in lumps', { late: () => 40 + r() * 20, hold: () => 0, every: 100 }],
      ['full buffers', { late: (t) => 40 + ((t % 6000) / 6000) * 500, hold: () => 0 }],
      ['gaps', { late: () => 60 + r() * 20, hold: gap(5000, () => 250 + r() * 200) }],
      ['gaps, slowly back', { late: () => 60 + r() * 20, hold: gap(5000, () => 250 + r() * 200), apart: 6 }],
      ['long gaps', { late: () => 60 + r() * 20, hold: gap(8000, () => 700 + r() * 2300) }],
      ['long gaps, slowly back', { late: () => 60 + r() * 20, hold: gap(8000, () => 700 + r() * 2300), apart: 5 }],
      ['one gap after another', { late: () => 60 + r() * 20, hold: gap(700, () => 300) }],
      ['a fast clock', { late: () => 20 + r() * 60, hold: chance(0.02, () => 60 + r() * 100) }, 1.003],
    ];
    const all = kinds.map(([name, w, fast]) => new Honest(name, server, 60, 200, 0, 500 + r() * 2000, w, fast));
    // The same inputs at the same time in a queue without the limit
    interface Side { lost: number; waits: number[]; queue: [seq: number, at: number][] }
    const sides = new Map(all.map((h) => [h.name, { mine: { lost: 0, waits: [], queue: [] } as Side, free: { lost: 0, waits: [], queue: [] } as Side }]));
    const got = server.got.bind(server), run = server.room.processInput, update = server.room.update.bind(server.room);
    server.got = (id, cmd) => { const s = sides.get(id)!, q = s.free.queue, one: [number, number] = [(cmd as InputCmd)[0], clock]; q.push(one); if (q.length > 30) { q.shift(); s.free.lost++; } s.mine.queue.push(one); got(id, cmd); };
    server.room.processInput = (p: any, cmd: any) => { const m = sides.get(p.client.sessionId)!.mine; while (m.queue[0]![0] < cmd.seq) { m.queue.shift(); m.lost++; } m.waits.push(clock - m.queue.shift()![1]); run(p, cmd); };
    server.room.update = () => { update(); for (const { free } of sides.values()) for (let k = Math.min(4, free.queue.length); k > 0; k--) free.waits.push(clock - free.queue.shift()![1]); };
    await play(server, all, 90_000);
    const p = (l: number[], f: number) => [...l].sort((a, b) => a - b)[Math.floor(l.length * f)] ?? 0, mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);
    const worse: string[] = [];
    for (const [name, { mine, free }] of sides) {
      const line = `${name}: ${mine.lost} inputs lost (${free.lost} without the limit), waiting ${mean(mine.waits).toFixed(0)} ms (${mean(free.waits).toFixed(0)}), 1 in 100 over ${p(mine.waits, 0.99)} (${p(free.waits, 0.99)}), at most ${p(mine.waits, 0.99999)} (${p(free.waits, 0.99999)})`;
      if (mine.lost > free.lost || mean(mine.waits) > mean(free.waits) + 5) worse.push(line);
      if (process.env.WHY) log(`       ${line}; ${all.find((h) => h.name === name)!.off.length} corrections`);
    }
    check(!worse.length, `${map}, ${all.length} bad connections for a minute and a half: ${worse.length ? `worse off with the limit: ${worse.join('; ')}` : 'nobody loses an input or waits because of the limit'}`);
  }

  // ── 3. not so honest: each of them next to somebody who sends 60 a second. Two seconds of loading, then they start
  seed = n * 104729;
  const PER = 60 / 1000, FROM = 2000, TO = 42_000, load = (f: (t: number) => number) => (t: number) => (t < FROM ? 0 : f(t - FROM));
  const tricks: [string, (t: number) => number][] = [
    ['four a tick', load(() => 4 * PER)],
    ['twenty a tick', load(() => 20 * PER)],
    ['one in twenty more', load(() => 1.05 * PER)],
    ['four a tick after twenty honest seconds', load((t) => (t < 20_000 ? PER : 4 * PER))],
    ['silent for half a second, then all of it at once', load((t) => (t % 600 < 500 ? 0 : 40 * PER))],
    ['silent for a second, then four a tick for three', load((t) => (t % 4000 < 1000 ? 0 : 4 * PER))],
    ['silent for three seconds, then four a tick for seven', load((t) => (t % 10_000 < 3000 ? 0 : 4 * PER))],
    ['a short silence now and then to keep what they have', load((t) => (t < 3000 ? 0 : t < 20_000 ? (t % 2500 < 250 ? 0 : PER) : 4 * PER))],
    ['half as many for five seconds, then four a tick', load((t) => (t % 10_000 < 5000 ? 0.5 * PER : 4 * PER))],
  ];
  const server = new Server(map);
  await server.open();
  const honest = new Rogue('honest', server, load(() => PER)), rogues = tricks.map(([name, rate]) => new Rogue(name, server, rate)), all = [honest, ...rogues];
  const from = clock, spot = open(map);
  // (All from the same place, running in the same circle)
  await play(server, all, TO, (t) => { if (t === FROM) for (const r of all) { r.actor.body.teleport(...spot); r.actor.went = 0; } });
  const count = (r: Rogue, a: number, b: number) => { let k = 0; for (const t of server.done.get(r.actor.id)!) if (t > from + a && t <= from + b) k++; return k; };
  const base = count(honest, FROM, TO);
  let worst = 0, far = 0, most = 0, name = '';
  for (const r of rogues) {
    const k = count(r, FROM, TO) / base, w = r.actor.went / honest.actor.went;
    let best = 0;
    // (Any ten seconds in a row, unless they were silent just before: that's time they stood still)
    for (let a = FROM; a <= TO - 10_000; a += 250) if (count(r, a - 1000, a) > 45 || a === FROM) best = Math.max(best, count(r, a, a + 10_000) / 600);
    if (best > most) { most = best; name = r.name; }
    worst = Math.max(worst, k); far = Math.max(far, w);
    if (process.env.WHY) log(`       ${r.name}: ${(k * 100).toFixed(1)}% of the inputs, ${(w * 100).toFixed(1)}% of the way, ${(best * 100).toFixed(1)}% in their best 10 s`);
  }
  const more = (k: number) => `${((k - 1) * 100).toFixed(1)}%`;
  check(worst < 1.04 && far < 1.04 && most < 1.1 && base > 2390, `${map}, ${rogues.length} who aren't honest: in 40 s at most ${more(worst)} more inputs than somebody who is, and ${more(far)} further; ${more(most)} in the best 10 s any of them has (${name})`);
}
log(fails ? `${fails} BAD` : 'all good');
process.exit(fails ? 1 : 0);
