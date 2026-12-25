import { Client, type Room, type RoomAvailable } from '@colyseus/sdk';
import { skinStore } from './Skins.ts';
import {
  DEFAULT_PORT,
  DEV_PORT,
  ROOM_LOBBY,
  ROOM_MATCH,
  type AckMsg,
  type KillcamMsg,
  type ChatMsg,
  type VotesMsg,
  type PingsMsg,
  type MigrateMsg,
  type CreateRoomOptions,
  type DamageMsg,
  type DeathMsg,
  type HitMsg,
  type SpawnMsg,
  type InputCmd,
  type JoinRoomOptions,
  type GunAttachments,
  type LoadoutIds,
  type WeaponMods,
  type MatchMsg,
  type RoomMetadata,
  type CheatFlags,
  type CmdResMsg,
  type CmdLogMsg,
  type SpecStateMsg,
  type RosterEntry,
  type ShotMsg,
  type SkinChoice,
  type SnapshotMsg,
  type WelcomeMsg,
} from '@blockops/shared';

/**
 * Game server URL: VITE_SERVER_URL (a path such as `/gs` = on the page's own address, as in the Dockerfile), else —
 *  - page on a default port (80/443, i.e. opened through a public tunnel): same origin under `/gs`,
 *    which the Vite dev/preview server proxies to the game server (vite.config.ts). One URL, one tunnel.
 *  - otherwise (localhost / LAN): same host as the page on the game server's port —
 *    DEV_PORT under `npm run dev` (page :5174), DEFAULT_PORT for the playtest build (page :5173).
 */
export function serverUrl(): string {
  const env = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (env) return env.startsWith('/') ? location.origin + env : env;
  if (location.port === '') return `${location.origin}/gs`;
  // (VITE_SERVER_PORT: a second dev server beside the usual one, for a branch being tried out)
  const port = import.meta.env.VITE_SERVER_PORT ?? (import.meta.env.DEV ? DEV_PORT : DEFAULT_PORT);
  return `${location.protocol}//${location.hostname}:${port}`;
}

export type RoomInfo = RoomAvailable<RoomMetadata>;

/**
 * Test-only simulated network latency: `?lag=150` delays every room message by 75 ms each way
 * (150 ms round trip); `&jitter=20` adds up to 20 ms random extra (order is preserved).
 * Read once at load. Used for the M3 latency test (docs/NEXT.md, TRD-003).
 */
const SIM = (() => {
  if (!import.meta.env.DEV) return { lag: 0, jitter: 0 }; // (dev builds only: never on the playtest)
  const q = new URLSearchParams(location.search);
  return { lag: Math.max(0, Number(q.get('lag')) || 0), jitter: Math.max(0, Number(q.get('jitter')) || 0) };
})();
export const simulatedLagMs = SIM.lag;

/**
 * Watching: things that happen in the world, held back by the watchers' extra delay (RemotePlayers.extraDelayMs) so
 * they happen when the bodies drawn get there: shots, hits, deaths. (The snapshots and the
 * first-person states carry their own time.)
 */
const DEFERRED = new Set(['shot', 'spechit', 'specdmg', 'death']);

/** Live room list via Colyseus' LobbyRoom (realtime add/remove/update). */
export class Lobby {
  readonly client = new Client(serverUrl());
  rooms = new Map<string, RoomInfo>();
  onChange: () => void = () => {};
  /** The lobby connection was lost (server down, network gone): main.ts tries again. */
  onLost: () => void = () => {};
  private lobbyRoom: Room | null = null;

  async connect(): Promise<void> {
    if (this.lobbyRoom) return;
    this.dropped = false;
    const room = await this.client.joinOrCreate(ROOM_LOBBY, { filter: { name: ROOM_MATCH } });
    this.lobbyRoom = room;
    room.onMessage('rooms', (rooms: RoomInfo[]) => {
      this.rooms = new Map(rooms.map((r) => [r.roomId, r]));
      this.onChange();
    });
    room.onMessage('+', ([roomId, info]: [string, RoomInfo]) => {
      this.rooms.set(roomId, info);
      this.onChange();
    });
    room.onMessage('-', (roomId: string) => {
      this.rooms.delete(roomId);
      this.onChange();
    });
    // Dropped: offline while the SDK tries to get back in (onReconnect), not only once it gives up (onLeave).
    room.onDrop(() => {
      this.dropped = true;
      this.onChange();
    });
    room.onReconnect(() => {
      this.dropped = false;
      this.onChange();
    });
    room.onLeave(() => {
      this.dropped = false;
      this.lobbyRoom = null;
      this.rooms.clear();
      this.onChange();
      this.onLost();
    });
  }

  private dropped = false;

  get connected() {
    return this.lobbyRoom !== null && !this.dropped;
  }

  async create(opts: CreateRoomOptions): Promise<NetSession> {
    const room = await this.client.create(ROOM_MATCH, opts);
    return new NetSession(room);
  }

  async join(code: string, opts: JoinRoomOptions): Promise<NetSession> {
    const room = await this.client.joinById(code.trim().toUpperCase(), opts);
    return new NetSession(room);
  }
}

/** One joined match room: typed send helpers + event hooks. */
export class NetSession {
  myId = 0;
  roomName = '';
  roster = new Map<number, RosterEntry>();
  /** What everyone wears, as it came (skinStore has it ready to draw). */
  readonly skins = new Map<number, SkinChoice>();
  pingMs = 0;
  /** How much the ping moves about (ms). */
  jitterMs = 0;
  private pongs = 0;
  /**
   * Counters for the F3 panel, only ever going up: time spent on incoming messages (ms), bytes in / out, messages in,
   * snapshots; and the longest wait between two snapshots (ms; the panel sets it back to 0).
   */
  readonly traffic = { ms: 0, in: 0, out: 0, msgs: 0, snaps: 0, snapGap: 0 };
  private lastSnap = 0;
  welcome: Promise<WelcomeMsg>;

  onSnapshot: (s: SnapshotMsg) => void = () => {};
  onAck: (a: AckMsg) => void = () => {};
  onShot: (shooterId: number, shot: ShotMsg) => void = () => {};
  onHit: (m: HitMsg) => void = () => {};
  onDamage: (m: DamageMsg) => void = () => {};
  onDeath: (m: DeathMsg) => void = () => {};
  /** Killcam numbers for your death (arrives just before the 'death'). */
  onKillcam: (m: KillcamMsg) => void = () => {};
  /** Someone said something. */
  onChat: (m: ChatMsg) => void = () => {};
  /** Chat commands (ALLOW CHEATS rooms): your switches now, a command's answer, someone used one. */
  onCheat: (m: CheatFlags) => void = () => {};
  onCmdRes: (m: CmdResMsg) => void = () => {};
  onCmdLog: (m: CmdLogMsg) => void = () => {};
  /** Map vote tally (results phase). */
  onVotes: (m: VotesMsg) => void = () => {};
  /** Everyone's ping (ms) by player id, from the server every 2 s (scoreboard). Bots aren't in it. */
  readonly pings = new Map<number, number>();
  /** The vote moved the room to another map: rejoin the same code with this host flag. */
  onMigrate: (m: MigrateMsg & { wasHost: boolean; spec?: boolean }) => void = () => {};
  /** Watching, not playing (docs/design/SPECTATOR.md). Kept here: it can arrive before the game's handlers exist. */
  spectating = false;
  onSpec: (on: boolean) => void = () => {};
  /** First-person spectating: the watched player's state (60 Hz), hitmarkers and damage taken. */
  onSpecState: (m: SpecStateMsg) => void = () => {};
  onSpecHit: (m: HitMsg) => void = () => {};
  onSpecDmg: (m: DamageMsg) => void = () => {};
  /** Set once a move is announced: the room closing next is expected, not an error. */
  migrating = false;
  onSpawn: (m: SpawnMsg) => void = () => {};
  onMatch: (m: MatchMsg) => void = () => {};
  onNotice: (text: string) => void = () => {};
  /** The server put a new loadout in our hands right away. */
  onLoadout: (ids: LoadoutIds) => void = () => {};
  /** What is on the guns in our hands now (after every 'loadout', and when a part we chose is on). */
  onMods: (m: WeaponMods) => void = () => {};
  /** DEV: full tuning override set from the server (F4 panel). */
  onTune: (overrides: Record<string, number>) => void = () => {};
  /** Latest match state (arrives right after welcome). */
  match: MatchMsg | null = null;
  /** performance.now() when `match` arrived (its `remaining` counts down from here). */
  matchAt = 0;
  onRoster: () => void = () => {};
  onClosed: (code: number) => void = () => {};

  private pingTimer: number;
  closed = false;

  constructor(readonly room: Room) {
    skinStore.clear();
    this.countTraffic();
    this.on('skin', (m: [number, SkinChoice]) => {
      if (Array.isArray(m) && typeof m[0] === 'number') {
        skinStore.set(m[0], m[1] ?? null);
        this.skins.set(m[0], m[1] ?? null);
      }
    });
    this.welcome = new Promise((resolve) => {
      this.on('welcome', (w: WelcomeMsg) => {
        this.myId = w.id;
        this.roomName = w.roomName;
        resolve(w);
      });
    });
    this.on('roster', (list: RosterEntry[]) => {
      this.roster = new Map(list.map((e) => [e.id, e]));
      this.onRoster();
    });
    this.on('snap', (s: SnapshotMsg) => {
      const now = performance.now(), t = this.traffic;
      if (this.lastSnap) t.snapGap = Math.max(t.snapGap, now - this.lastSnap);
      this.lastSnap = now;
      t.snaps++;
      this.onSnapshot(s);
    });
    this.on('killcam', (m: KillcamMsg) => this.onKillcam(m));
    this.on('chat', (m: ChatMsg) => this.onChat(m));
    this.on('cheat', (m: CheatFlags) => this.onCheat(m));
    this.on('cmdres', (m: CmdResMsg) => this.onCmdRes(m));
    this.on('cmdlog', (m: CmdLogMsg) => this.onCmdLog(m));
    this.on('votes', (m: VotesMsg) => this.onVotes(m));
    this.on('pings', (m: PingsMsg) => {
      this.pings.clear();
      for (const [id, ms] of Object.entries(m)) this.pings.set(Number(id), ms);
    });
    this.on('specst', (m: SpecStateMsg) => this.onSpecState(m));
    this.on('spechit', (m: HitMsg) => this.onSpecHit(m));
    this.on('specdmg', (m: DamageMsg) => this.onSpecDmg(m));
    this.on('spec', (m: number) => {
      this.spectating = m === 1;
      this.onSpec(this.spectating);
    });
    this.on('migrate', (m: MigrateMsg & { wasHost: boolean; spec?: boolean }) => {
      this.migrating = true;
      this.onMigrate(m);
    });
    this.on('ack', (a: AckMsg) => this.onAck(a));
    this.on('shot', (m: [number, ...ShotMsg]) => this.onShot(m[0], m.slice(1) as ShotMsg));
    this.on('hit', (m: HitMsg) => this.onHit(m));
    this.on('dmg', (m: DamageMsg) => this.onDamage(m));
    this.on('death', (m: DeathMsg) => this.onDeath(m));
    this.on('spawn', (m: SpawnMsg) => this.onSpawn(m));
    this.on('match', (m: MatchMsg) => {
      this.match = m;
      this.matchAt = performance.now();
      this.onMatch(m);
    });
    this.on('notice', (t: string) => this.onNotice(String(t)));
    this.on('loadout', (ids: LoadoutIds) => this.onLoadout(ids));
    this.on('mods', (m: WeaponMods) => this.onMods(m));
    this.on('tune', (o: Record<string, number>) => this.onTune(o && typeof o === 'object' ? o : {}));
    this.on('pong', (t: number) => {
      const rtt = performance.now() - t;
      if (this.pingMs) this.jitterMs = this.jitterMs * 0.7 + Math.abs(rtt - this.pingMs) * 0.3;
      this.pingMs = this.pingMs ? this.pingMs * 0.7 + rtt * 0.3 : rtt;
      // Tell the server every other second, for everyone's scoreboard.
      if (++this.pongs % 2 === 1) this.send('rtt', Math.round(this.pingMs));
    });
    // The socket dropped: the SDK tries to get back in by itself; Game's watchdog shows it and gives up in time.
    room.onDrop(() => (this.dropped = true));
    room.onReconnect(() => {
      this.dropped = false;
      this.lastHeard = performance.now();
    });
    room.onLeave((code: number) => {
      this.closed = true;
      clearInterval(this.pingTimer);
      skinStore.clear();
      this.onClosed(code);
    });
    this.pingTimer = window.setInterval(() => this.send('ping', performance.now()), 1000);
  }

  /** Measure the connection itself: every message's size, and the time it takes to unpack and act on. */
  private countTraffic() {
    const c = this.room.connection, t = this.traffic;
    const receive = c.events.onmessage;
    if (receive) {
      c.events.onmessage = (e: MessageEvent) => {
        const t0 = performance.now();
        t.msgs++;
        t.in += (e.data as ArrayBuffer).byteLength ?? 0;
        receive(e);
        t.ms += performance.now() - t0;
      };
    }
    const send = c.send.bind(c);
    c.send = (data) => {
      t.out += data.byteLength;
      send(data);
    };
  }

  private lastIn = 0;
  private lastOut = 0;
  /** Simulated latency: what's on its way in and out. */
  private readonly inbox: (() => void)[] = [];
  private readonly outbox: (() => void)[] = [];
  /** When the server was last heard from (performance.now ms): snapshots come many times a second, a pong every second. */
  lastHeard = performance.now();
  /** The connection dropped and the SDK is trying to reconnect. */
  dropped = false;
  /** How long the server has been quiet (ms). */
  get silentMs() {
    return performance.now() - this.lastHeard;
  }

  /** Watching: how long world events wait (ms; Game sets it from RemotePlayers.extraDelayMs). */
  deferMs: () => number = () => 0;
  private deferDue = 0;

  /** Hears every message just before the game does (a replay being recorded: replay/Recorder.ts). */
  tap: ((type: string, m: unknown) => void) | null = null;

  /** Message handler, optionally delayed by the simulated latency (one way), and world events while watching. */
  private on<T>(type: string, handle: (m: T) => void) {
    const cb = (m: T) => {
      this.tap?.(type, m);
      handle(m);
    };
    const deliver = DEFERRED.has(type) ? (m: T) => this.deferred(cb, m) : cb;
    this.room.onMessage(type, (m: T) => {
      this.lastHeard = performance.now();
      if (!SIM.lag && !SIM.jitter) return deliver(m);
      this.lastIn = this.later(this.inbox, this.lastIn, () => deliver(m));
    });
  }

  /** Now, or after the watchers' delay (in order: never before one held back earlier). */
  private deferred<T>(cb: (m: T) => void, m: T) {
    const now = performance.now();
    const d = this.deferMs();
    if (d <= 0 && this.deferDue <= now) return cb(m); // (playing: straight through, nothing allocated)
    this.deferDue = Math.max(this.deferDue, now + d);
    window.setTimeout(() => {
      if (!this.closed) cb(m);
    }, this.deferDue - now);
  }

  /** Send, optionally delayed by the simulated latency (one way). */
  private send(type: string, payload?: unknown) {
    const go = () => {
      if (!this.closed) this.room.send(type, payload);
    };
    if (!SIM.lag && !SIM.jitter) return go();
    this.lastOut = this.later(this.outbox, this.lastOut, go);
  }

  /** Schedule `fn` after half the lag (+ jitter), never before the previous message in the same direction. */
  private later(queue: (() => void)[], prevDue: number, fn: () => void): number {
    const now = performance.now();
    const due = Math.max(prevDue, now + SIM.lag / 2 + Math.random() * SIM.jitter);
    queue.push(fn);
    window.setTimeout(() => queue.shift()!(), due - now); // (timers due at the same moment go off in any order: whichever does takes the oldest)
    return due;
  }

  get code() {
    return this.room.roomId;
  }

  sendInput(cmd: InputCmd) {
    if (!this.closed) this.send('in', cmd);
  }

  /** Seconds left in the current match phase, counted down locally between server syncs. */
  get remaining(): number {
    if (!this.match) return 0;
    return Math.max(0, this.match.remaining - (performance.now() - this.matchAt) / 1000);
  }

  get isHost() {
    return this.match !== null && this.match.hostId === this.myId;
  }

  /** Warmup: toggle ready (F). */
  sendWarmupReady() {
    if (!this.closed) this.send('wready');
  }

  /** Warmup, host: start the match now (F held). */
  sendWarmupStart() {
    if (!this.closed) this.send('wstart');
  }

  /** Watch instead of playing, or (watching) join the game. */
  toggleSpec() {
    if (!this.closed) this.send('spec');
  }

  /** Dead or watching: who we're following (0 = nobody); in first person their state comes to us. */
  sendWatch(id: number, firstPerson: boolean) {
    if (!this.closed) this.send('watch', [id, firstPerson ? 1 : 0]);
  }

  sendChat(text: string) {
    if (!this.closed) this.send('chat', text);
  }

  /** A chat command ("/fly"). */
  sendCmd(text: string) {
    if (!this.closed) this.send('cmd', text);
  }

  /** Results phase: vote for the next map (a mapVariantId). */
  sendVote(id: string) {
    if (!this.closed) this.send('vote', id);
  }

  restartMatch() {
    if (!this.closed) this.send('restart');
  }

  /** Choose [primary, secondary, melee]: applied now if just spawned, otherwise on the next respawn. */
  sendLoadout(ids: LoadoutIds) {
    if (!this.closed) this.send('loadout', ids);
  }
  /** Everything you've chosen for your guns: a sight goes on now, the rest like a loadout. */
  sendAttach(att: GunAttachments) {
    if (!this.closed) this.send('attach', att);
  }

  /** What you wear (null = the default outfit). Everyone in the room gets it, including later joiners. */
  sendSkin(choice: SkinChoice) {
    if (!this.closed) this.send('skin', choice);
  }

  /** DEV only (F4 panel); production servers ignore it. */
  sendTune(msg: { path: string; value: number } | { reset: true }) {
    if (!this.closed) this.send('tune', msg);
  }

  async leave() {
    clearInterval(this.pingTimer);
    if (!this.closed) await this.room.leave(true).catch(() => {});
    this.closed = true;
    skinStore.clear();
  }
}
