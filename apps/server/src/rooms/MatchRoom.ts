import { Room, ServerError, matchMaker, type Client } from 'colyseus';
import {
  mapById, timesOf, COMBAT, DEFAULT_LOADOUT, SAFFRON, makeLoadout, MATCH, MAX_PLAYERS,
  MAX_WATCHERS, FIRE_MODES, SPEC_F, PF, SWING_FLAG_TICKS, PLAYER_COLORS, PlayerBody, RAPIER, SNAPSHOT_EVERY_TICKS, TICK_DT,
  TICK_RATE, aimDir, bulletDamage, meleeDamage, speedMulOf, applyTuning, sanitizeTune, createMapWorld, createWeaponState,
  decodeInput, eyeOf, footSpeed, initPhysics, isValidInput, KILL_MOD, MAPS, mapVariantId, ROOM_MATCH, CHAT_MAX, WEAPONS,
  slotFlags, rayHitPlayer, sanitizeName, shotRng, tickWeapon, noCheats, KICKED_CODE, ClubDj, ONE_HIT_KILL, ffaTeam,
  navFor, oneTapKills, oneTapLoadout, oneTapMap, powerOut, ONETAP, STATIC_FILTER, cleanAttachments, effectiveGun, modsFor, railIs, sameMods,
  PRIMARIES, SECONDARIES,
  type TimeOfDay, type SpecStateMsg, type KillcamMsg, type VotesMsg,
  type PingsMsg, type MigrateMsg, type ChatMsg, type AckMsg, type CreateRoomOptions, type DamageMsg, type DeathMsg,
  type DecodedInput, type HitMsg, type HitboxPose, type HitZone, type InputCmd, type RoomMetadata, type JoinRoomOptions,
  type LoadoutIds, type WeaponDef, type MatchAwards, type MatchMsg, type MatchPhase, type MapDef, type RosterEntry,
  type SnapPlayer, type SnapshotMsg, type SpawnMsg, type Vec3, type WeaponState, type WelcomeMsg, type CheatFlags,
  type SpawnPoint, type GunAttachments, type WeaponMods,
} from '@blockops/shared';
import { Cheats } from './Cheats.ts';
import { pickFfaSpawn } from './ffaSpawn.ts';
import { InputBudget, InputTime } from './InputBudget.ts';
import { SkinRelay } from './skins.ts';
import { BotBrain, type BotHost } from '../bots/BotBrain.ts';
import { BOT_NAMES, BOT_PROFILES, BOT_SKILL_IDS, pickBotLoadout, type BotSkillId } from '../bots/profiles.ts';


/** A* searches allowed per room per server tick (all bots together): path planning never spikes a tick. */
const PATHS_PER_TICK = 1;
/** Gunfire hearing range for bots (m; CS: 2000 u, 1000 u suppressed; snipers carry further). */
const HEAR_SHOT = 50;
const HEAR_SUPPRESSED = 25;
const HEAR_SNIPER = 120;

/** Position history kept per player for lag compensation (ticks). */
const HISTORY = 64;

/**
 * Dev only (`npm run dev`, the server's --dev flag): live tuning (F4 panel) and a short match clock (matchSeconds). The
 * playtest server (`npm run playtest`) never has them: it was keyed on NODE_ENV=production before, which the playtest never
 * set (2026-12-20). The shared defs are module-level objects, so tuning overrides are process-wide: every room gets the same
 * values (and the broadcast).
 */
const DEV_TUNING = process.argv.includes('--dev') && process.env.NODE_ENV !== 'production';
let tuneOverrides: Record<string, number> = {};
const liveRooms = new Set<MatchRoom>();
/** Every map × time a vote can pick (same ids as the client's map cards). */
const VARIANTS = MAPS.flatMap(({ id, def }) =>
  timesOf(def).map((time) => ({ id: mapVariantId(id, time), map: id, time, name: def.name })),
);
const VARIANT_IDS = new Set(VARIANTS.map((v) => v.id));
/** Seconds left on the results once every human has voted. */
const ALL_VOTED_DELAY = 3;
/**
 * Warmup (owner, 2026-12-20): a new room's first match opens with up to 90 s of warmup (kills don't count), so friends can
 * load in. It ends when every player is ready (F), the host holds F, or the time runs out; then a short countdown and the
 * match proper. Back-to-back matches skip it.
 */
const WARMUP_SECS = 90;
const WARMUP_COUNTDOWN = 5;

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I confusion
const activeCodes = new Set<string>();
/** Which songs the clubs have played, in any room: a new room goes on with the ones that haven't had their turn. */
const clubHeard: string[] = [];
function makeRoomCode(): string {
  for (;;) {
    let c = '';
    for (let i = 0; i < 5; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!activeCodes.has(c)) {
      activeCodes.add(c);
      return c;
    }
  }
}

interface HistoryEntry extends HitboxPose {
  tick: number;
  alive: boolean;
}

/** A loadout change is applied immediately within this window after spawning, if the player hasn't fired (CS buy time). */
const LOADOUT_GRACE_TICKS = 10 * TICK_RATE;

/** Damage between two players during one life (killcam). */
interface LifeLog {
  taken: number;
  takenHits: number;
  takenHeads: number;
  given: number;
  givenHits: number;
}
function lifeOf(p: { life: Map<number, LifeLog> }, other: number): LifeLog {
  let l = p.life.get(other);
  if (!l) p.life.set(other, (l = { taken: 0, takenHits: 0, takenHeads: 0, given: 0, givenHits: 0 }));
  return l;
}

interface ServerPlayer {
  id: number;
  client: Client;
  name: string;
  color: number;
  /** A team of their own (ffaTeam): everyone for themselves. */
  team: number;
  body: PlayerBody;
  /** Weapons in hand (slot 0 primary, 1 secondary, 2 melee) and their ids; `pendingLoadout` waits for the next spawn. */
  loadout: WeaponDef[];
  loadoutIds: LoadoutIds;
  pendingLoadout: LoadoutIds | null;
  /** The parts they've chosen, by gun. What is really on the guns in their hands: `weapon`. */
  att: GunAttachments;
  spawnTick: number;
  firedSinceSpawn: boolean;
  weapon: WeaponState;
  /** Their inputs, as many as there is real time for. */
  inputs: InputBudget<InputCmd>;
  lastSeq: number;
  yaw: number;
  pitch: number;
  ads: boolean;
  /** Round trip the client measured (ms), reported with 'rtt'; scoreboard. */
  ping?: number;
  /** Kills in a row without dying; quick-kill chain and when its last kill was (HUD streaks). */
  streak: number;
  multi: number;
  lastKillTick: number;
  /** Recent chat lines (ms timestamps) for the rate limit. */
  chatTimes: number[];
  /** This life: damage taken from / given to each other player (killcam damage summary). */
  life: Map<number, LifeLog>;
  // combat
  hp: number;
  alive: boolean;
  respawnTick: number;
  protectedUntil: number;
  lastDamageTick: number;
  damageLog: Map<number, { amount: number; tick: number }>;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  history: HistoryEntry[];
  /** Tick of the last knife swing (SWING snapshot flag) and whether it was a stab. */
  swingTick: number;
  swingStab: boolean;
  /** Tick of their last gunshot (bots notice / hear shooters). */
  lastShotTick: number;
  /** Set for bots (docs/design/BOTS.md): their AI. `client` is then a stand-in that drops messages. */
  bot: BotBrain | null;
  /** Chat-command cheats on this player (ALLOW CHEATS rooms; Cheats.ts). */
  cheat: CheatFlags;
  /** Watching, not playing (docs/design/SPECTATOR.md): never alive, on no team's count, not in snapshots. */
  spec: boolean;
  /** Dead or watching: the player they're watching (their client says). */
  watching: number;
  /** ...and in first person: then that player's state comes to us every tick ('specst'). */
  watchFp: boolean;
}

/** Neutral weapon input used while the results screen is up (players frozen, gravity still applies). */
const FROZEN_WEAPON = { fire: false, alt: false, reload: false, toggleMode: false, slot: 0 };

/**
 * Authoritative One Tap room (shared/onetap.ts): shared player physics + shared weapon simulation at 60 Hz from client
 * inputs, lag-compensated hitscan, health/regen, deaths, respawns with spawn protection, everyone for themselves with a match
 * clock, a kill limit, a results screen and auto-restart.
 */
export class MatchRoom extends Room {
  private map: MapDef = SAFFRON;
  private mapId = 'saffron';
  /** How this room was created (a map vote reopens it with the same settings on another map). */
  private createOpts: Partial<CreateRoomOptions> & { code?: string; moved?: boolean } = {};
  /** Just reopened by a map vote: rejoining players keep their team / host (until this time, ms). */
  private movedUntil = 0;
  /** Map vote (results phase): player session → variant id. */
  private votes = new Map<string, string>();
  /** Set when the vote moved the room: reopen on this map once disposed. */
  private moveTo: MigrateMsg | null = null;
  private time: TimeOfDay = 'day';
  private world!: RAPIER.World;
  private players = new Map<string, ServerPlayer>();
  private serverTick = 0;
  /** How much real time went by since the last tick: that many inputs a player may have worked through. */
  private inputTime = new InputTime(performance.now());
  // match flow
  private phase: MatchPhase = 'playing';
  private phaseEndsTick = 0;
  /** Warmup: 0 off (the match proper), 1 warming up, 2 counting down to the start. Phase stays 'playing' meanwhile. */
  private warmup: 0 | 1 | 2 = 0;
  /** Warmup: the players who pressed F. */
  private warmupReady = new Set<number>();
  /** A club's DJ: picks the songs and times the blackout, so everyone hears and sees the same (`MatchMsg.music`). */
  private dj: ClubDj | null = null;
  /** The most kills anyone has. */
  private lead = 0;
  private timeLimit: number = ONETAP.timeLimit;
  private killLimit: number = ONETAP.killLimit;
  /** Has this match had its first kill yet (first blood)? */
  private firstBlood = false;
  /** Health per player (host setting). What kills in one hit (oneTapKills) ignores it. */
  private maxHp = MATCH.defaultHp;
  /** Hosted with ALLOW CHEATS: chat commands work (Cheats.ts), and no awards. */
  private cheatsOn = false;
  /** ...for the host only (everyone else gets told so; everyone still sees what the host used). */
  private cheatsHostOnly = false;
  private cheats!: Cheats;
  /** /freeze: bots stand still and hold fire. */
  private botsFrozen = false;
  private matchSeconds = ONETAP.timeLimit * 60;
  private hostId = 0;
  /** Player slots; maxClients is this plus MAX_WATCHERS seats for spectators (none when the host turned watching off). */
  private maxPlayers = 8;
  /** Spectators allowed (docs/design/SPECTATOR.md): on unless the host turned it off. */
  private allowWatch = true;
  /** Player skins (relayed, in memory only). */
  private skins = new SkinRelay(this);
  private winner = -1;
  private awards: MatchAwards | null = null;
  /** Bots fill empty slots up to max players at this skill (null = off, the default). */
  private botSkill: BotSkillId | null = null;
  private botHost: BotHost | null = null;
  private pathBudget = 0;
  /** Dev: server tick cost with bots (logged every 30 s). */
  private tickMs = { sum: 0, max: 0, n: 0 };

  async onCreate(options: Partial<CreateRoomOptions> & { code?: string; moved?: boolean }) {
    // A map vote reopens the room on the same code (the old room is gone by now).
    const code = typeof options?.code === 'string' && /^[A-Z0-9]{5}$/.test(options.code) && !activeCodes.has(options.code) ? options.code : null;
    if (code) activeCodes.add(code);
    this.roomId = code ?? makeRoomCode();
    this.createOpts = { ...(options ?? {}) };
    this.movedUntil = options?.moved ? Date.now() + 30_000 : 0;
    if (options?.moved) this.clock.setTimeout(() => { if (!this.humanCount()) void this.disconnect(); }, 30_000);
    await initPhysics();
    const chosen = mapById(options?.map);
    this.map = oneTapMap(chosen.def);
    this.mapId = chosen.id;
    const times = timesOf(chosen.def);
    this.time = times.find((t) => t === options?.time) ?? times[0]!;
    this.world = createMapWorld(this.map);

    const max = Number(options?.maxPlayers);
    this.maxPlayers = Number.isFinite(max) ? Math.max(2, Math.min(MAX_PLAYERS, Math.round(max))) : 8;
    this.allowWatch = !(options?.hosted === true && options?.spectators === false);
    this.maxClients = this.maxPlayers + (this.allowWatch ? MAX_WATCHERS : 0);
    this.timeLimit = pick(MATCH.timeLimits, options?.timeLimit, ONETAP.timeLimit);
    this.killLimit = pick(ONETAP.killLimits, options?.killLimit, ONETAP.killLimit);
    this.maxHp = pick(MATCH.hpOptions, options?.maxHp, MATCH.defaultHp);
    this.cheatsOn = options?.hosted === true && (options?.cheats === true || options?.cheats === 'all' || options?.cheats === 'host');
    this.cheatsHostOnly = this.cheatsOn && options?.cheats === 'host';
    this.cheats = this.makeCheats();
    this.botSkill = BOT_SKILL_IDS.includes(options?.bots as BotSkillId) ? (options!.bots as BotSkillId) : null;
    if (this.botSkill) this.setupBots();
    const meta: RoomMetadata = {
      roomName: sanitizeName(options?.roomName, 'One Tap room'),
      map: this.map.name,
      time: this.time,
      timeLimit: this.timeLimit,
      killLimit: this.killLimit,
      maxHp: this.maxHp,
    };
    if (this.botSkill) meta.bots = this.botSkill;
    if (options?.hosted) meta.hosted = true; // a hosted (custom) game: matchmaking never drops people into it
    if (this.cheatsOn) meta.cheats = true;
    if (this.cheatsHostOnly) meta.cheatsHost = true;
    meta.mapId = this.mapId;
    meta.maxPlayers = this.maxPlayers;
    meta.watchers = 0;
    if (!this.allowWatch) meta.noWatch = true;
    await this.setMetadata(meta);
    const secs = DEV_TUNING ? Number(options?.matchSeconds) : NaN; // (testing: dev server only)
    this.matchSeconds = Number.isFinite(secs) && secs >= 10 && secs <= 3600 ? Math.round(secs) : this.timeLimit * 60;
    this.phaseEndsTick = this.matchSeconds * TICK_RATE;
    // The first match only: a map vote's new room (moved) goes straight in, and so does a dev test's short match.
    if (!options?.moved && !(DEV_TUNING && Number.isFinite(secs))) {
      this.warmup = 1;
      this.phaseEndsTick = WARMUP_SECS * TICK_RATE;
    }
    if (this.map.club) {
      this.dj = new ClubDj(this.map.club.set, Math.random, clubHeard);
      if (this.warmup) this.dj.warmup(this.seconds);
      else this.dj.begin(this.seconds);
    }

    this.onMessage('in', (client, cmd: unknown) => {
      const p = this.players.get(client.sessionId);
      if (!p || !isValidInput(cmd) || cmd[0] <= p.lastSeq) return;
      p.inputs.push(cmd);
    });

    this.onMessage('skin', (client, m: unknown) => {
      const p = this.players.get(client.sessionId);
      if (p) this.skins.set(p.id, m);
    });

    this.onMessage('chat', (client, raw: unknown) => {
      const p = this.players.get(client.sessionId);
      if (!p || typeof raw !== 'string') return;
      // One line, printable, capped; at most 3 lines per 3 s per player.
      const text = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, CHAT_MAX);
      if (!text) return;
      const now = Date.now();
      p.chatTimes = p.chatTimes.filter((t) => now - t < 3000);
      if (p.chatTimes.length >= 3) return;
      p.chatTimes.push(now);
      const msg: ChatMsg = [p.id, text];
      this.broadcast('chat', msg);
    });

    this.onMessage('cmd', (client, raw: unknown) => {
      const p = this.players.get(client.sessionId);
      if (p) this.cheats.run(p, raw);
    });

    this.onMessage('vote', (client, id: unknown) => {
      if (this.phase !== 'results' || typeof id !== 'string' || !VARIANT_IDS.has(id) || !this.players.has(client.sessionId)) return;
      this.votes.set(client.sessionId, id);
      this.sendVotes();
      // Every human has voted: no need to wait out the results, start in 3 s (owner).
      const humans = [...this.players.values()].filter((p) => !p.bot && !p.spec);
      if (humans.length && humans.every((p) => this.votes.has(p.client.sessionId))) {
        const soon = this.serverTick + ALL_VOTED_DELAY * TICK_RATE;
        if (soon < this.phaseEndsTick) {
          this.phaseEndsTick = soon;
          this.sendMatch(); // everyone's countdown jumps to 3
        }
      }
    });

    // Warmup: F toggles ready; the host holding F starts the match for everyone.
    this.onMessage('wready', (client) => {
      const p = this.players.get(client.sessionId);
      if (!p || p.bot || p.spec || this.warmup !== 1) return;
      if (!this.warmupReady.delete(p.id)) this.warmupReady.add(p.id);
      if (!this.checkWarmupReady()) this.sendMatch();
    });
    this.onMessage('wstart', (client) => {
      const p = this.players.get(client.sessionId);
      if (!p || p.id !== this.hostId || this.warmup !== 1) return;
      this.beginCountdown();
      this.broadcast('notice', `${p.name} started the match`);
    });

    this.onMessage('spec', (client) => {
      const p = this.players.get(client.sessionId);
      if (p && !p.bot) this.toggleSpec(p);
    });

    this.onMessage('watch', (client, m: unknown) => {
      const p = this.players.get(client.sessionId);
      if (!p || !Array.isArray(m) || !Number.isInteger(m[0])) return;
      p.watching = m[0] as number;
      p.watchFp = m[1] === 1;
    });

    this.onMessage('restart', (client) => {
      const p = this.players.get(client.sessionId);
      if (!p || p.id !== this.hostId) return;
      this.startMatch();
      this.broadcast('notice', `${p.name} restarted the match`);
    });

    if (DEV_TUNING) {
      // Dev only: put yourself somewhere ('put' [x, y, z]).
      this.onMessage('put', (client, at: unknown) => {
        const p = this.players.get(client.sessionId);
        if (p?.alive && Array.isArray(at) && at.length === 3 && at.every((v) => typeof v === 'number' && Math.abs(v) < 200)) p.body.teleport(at[0], at[1], at[2]);
      });
      this.onMessage('tune', (_client, msg: unknown) => {
        const m = (msg ?? {}) as { path?: unknown; value?: unknown; reset?: unknown };
        if (m.reset === true) tuneOverrides = {};
        else {
          const s = sanitizeTune(m.path, m.value);
          if (!s) return;
          tuneOverrides = { ...tuneOverrides, [s.path]: s.value };
        }
        applyTuning(tuneOverrides);
        for (const room of liveRooms) room.broadcast('tune', tuneOverrides);
      });
    }

    this.onMessage('loadout', (client, ids: unknown) => {
      const p = this.players.get(client.sessionId);
      if (!p) return;
      const want = oneTapLoadout(ids);
      if (this.canSwapNow(p)) {
        this.giveLoadout(p, want);
      } else p.pendingLoadout = want;
    });

    this.onMessage('attach', (client, att: unknown) => {
      const p = this.players.get(client.sessionId);
      if (!p) return;
      p.att = cleanAttachments(att);
      const had = modsOf(p.weapon), want = modsFor(p.loadout, p.att);
      p.weapon.optic = want.optic; // (only looks and their own zoom)
      if (this.canSwapNow(p)) {
        p.weapon.suppressed = want.suppressed;
        p.weapon.rail = want.rail;
      }
      if (sameMods(had, modsOf(p.weapon))) return;
      client.send('mods', modsOf(p.weapon));
      this.rosterDue = true;
    });

    this.onMessage('ping', (client, t: unknown) => {
      if (Number.isFinite(t)) client.send('pong', t);
    });
    // Each client's own smoothed round trip, for everyone's scoreboard.
    this.onMessage('rtt', (client, ms: unknown) => {
      const p = this.players.get(client.sessionId);
      if (p && typeof ms === 'number' && Number.isFinite(ms)) p.ping = Math.max(0, Math.min(9999, Math.round(ms)));
    });

    liveRooms.add(this);
    // Fixed 60 Hz against the real clock. A plain 16.7 ms interval fires late on Windows (timer granularity), which ran
    // the whole server at ~38–41 Hz: bots, match clocks, respawns, regen all at ~65 % speed.
    // Now the interval only wakes us often; each wake runs however many ticks are due (a few at most after a stall).
    let last = performance.now(), due = 0;
    const TICK_MS = 1000 / TICK_RATE;
    this.setSimulationInterval(() => {
      const now = performance.now();
      due = Math.min(due + (now - last), TICK_MS * 4);
      last = now;
      while (due >= TICK_MS) {
        due -= TICK_MS;
        this.update();
      }
      if (this.rosterDue && now - this.rosterAt >= PARTS_ROSTER_MS) this.broadcastRoster();
    }, TICK_MS / 2);
    console.log(`[room ${this.roomId}] created "${this.metadata.roomName}" (max ${this.maxPlayers}${this.allowWatch ? ` + ${MAX_WATCHERS} watching` : ''}, ${this.timeLimit} min / ${this.killLimit} kills${this.botSkill ? `, ${this.botSkill} bots` : ''})`);
  }

  /**
   * Room for one more? Players up to maxPlayers; spectators (asked for, or a full game) up to MAX_WATCHERS if the host
   * allows watching. Colyseus' own maxClients counts both, so the split is checked here.
   */
  onAuth(_client: Client, options?: Partial<JoinRoomOptions>) {
    const watch = options?.spectate === true;
    if (watch && !this.allowWatch) throw new ServerError(403, 'The host turned watching off for this game.');
    if (!watch && this.playerCount() < this.maxPlayers) return true;
    if (this.allowWatch && this.watcherCount() < MAX_WATCHERS) return true;
    throw new ServerError(403, watch ? 'Too many people are watching this game.' : 'That room is full.');
  }

  onJoin(client: Client, options?: Partial<JoinRoomOptions & CreateRoomOptions>) {
    const moved = Date.now() < this.movedUntil;
    // Asked to watch, or the game's full (onAuth let them in only if a watcher seat is free).
    const watch = this.allowWatch && (options?.spectate === true || this.playerCount() >= this.maxPlayers);
    const p = this.addPlayer(client, sanitizeName(options?.playerName, ''), options ?? {});
    if (!this.hostId || (moved && options?.wasHost)) this.hostId = p.id;
    const spawn = this.respawn(p, false);
    const welcome: WelcomeMsg = { id: p.id, tick: this.serverTick, roomName: this.metadata.roomName, map: this.mapId, time: this.time, spawn };
    client.send('welcome', welcome);
    if (watch) {
      this.setSpec(p, true);
      if (options?.spectate !== true) client.send('notice', "The game is full, so you're watching. Join from the menu when a slot opens");
    }
    this.syncBots();
    this.broadcastRoster();
    this.sendMatch(client);
    this.skins.sendAll(client);
    if (this.phase === 'results') this.sendVotes(client);
    if (DEV_TUNING && Object.keys(tuneOverrides).length) client.send('tune', tuneOverrides);
    console.log(`[room ${this.roomId}] ${p.name} ${p.spec ? 'is watching' : 'joined'} (${this.playerCount()}/${this.maxPlayers}, ${this.watcherCount()} watching)`);
  }

  /** A new player (human, or a bot when `bot` is set). Not spawned yet. */
  private addPlayer(client: Client, name: string, options: Partial<JoinRoomOptions>, bot: BotSkillId | null = null): ServerPlayer {
    const id = this.freeId();
    const used = new Set([...this.players.values()].map((p) => p.color));
    const color = PLAYER_COLORS.find((c) => !used.has(c)) ?? PLAYER_COLORS[id % PLAYER_COLORS.length]!;
    const p: ServerPlayer = {
      id,
      client,
      name: name || `Player ${id}`,
      color,
      team: ffaTeam(id),
      body: new PlayerBody(this.world),
      weapon: createWeaponState(makeLoadout(DEFAULT_LOADOUT)),
      loadout: makeLoadout(DEFAULT_LOADOUT),
      loadoutIds: [...DEFAULT_LOADOUT],
      pendingLoadout: oneTapLoadout(options.loadout),
      att: cleanAttachments(options.att),
      spawnTick: 0,
      firedSinceSpawn: false,
      inputs: new InputBudget(),
      lastSeq: 0,
      yaw: 0,
      pitch: 0,
      ads: false,
      streak: 0,
      multi: 0,
      lastKillTick: -9999,
      life: new Map(),
      chatTimes: [],
      hp: this.maxHp,
      alive: true,
      respawnTick: 0,
      protectedUntil: 0,
      lastDamageTick: -9999,
      damageLog: new Map(),
      kills: 0,
      deaths: 0,
      assists: 0,
      headshots: 0,
      swingTick: -9999,
      swingStab: false,
      history: [],
      lastShotTick: -9999,
      bot: null,
      cheat: noCheats(),
      spec: false,
      watching: 0,
      watchFp: false,
    };
    if (bot) p.bot = new BotBrain(p, BOT_PROFILES[bot], id);
    this.players.set(client.sessionId, p);
    return p;
  }

  /** People in the room, playing or watching. */
  private humanCount(): number {
    let n = 0;
    for (const p of this.players.values()) if (!p.bot) n++;
    return n;
  }

  /** People playing (not bots, not watching): what player slots and bot fill count. */
  private playerCount(): number {
    let n = 0;
    for (const p of this.players.values()) if (!p.bot && !p.spec) n++;
    return n;
  }

  private watcherCount(): number {
    let n = 0;
    for (const p of this.players.values()) if (p.spec) n++;
    return n;
  }

  /**
   * Start or stop watching (docs/design/SPECTATOR.md). Watching: out of the game at once (no death, no kill feed),
   * never respawned. Back to playing: spawned now.
   */
  private setSpec(p: ServerPlayer, on: boolean) {
    if (on) {
      p.spec = true;
      p.alive = false;
      p.hp = 0;
      p.respawnTick = Number.MAX_SAFE_INTEGER;
      p.streak = p.multi = 0;
      p.client.send('spec', 1);
    } else {
      p.spec = false;
      p.respawnTick = this.serverTick;
      p.client.send('spec', 0);
    }
    this.syncBots();
    this.broadcastRoster();
    void this.setMetadata({ ...this.metadata, watchers: this.watcherCount() });
    if (on) this.warmupReady.delete(p.id);
    if (this.warmup === 1 && !this.checkWarmupReady()) this.sendMatch();
  }

  /** The menu's WATCH / JOIN GAME button. */
  private toggleSpec(p: ServerPlayer) {
    if (!p.spec) {
      if (!this.allowWatch) return p.client.send('notice', 'The host turned watching off for this game');
      if (this.watcherCount() >= MAX_WATCHERS) return p.client.send('notice', `${MAX_WATCHERS} people are watching already`);
      // Nobody else playing (no bots, alone): nothing to watch (owner, 2026-12-19).
      let others = false;
      for (const o of this.players.values()) if (o !== p && !o.spec) others = true;
      if (!others) return p.client.send('notice', "There's nobody else playing to watch");
      this.setSpec(p, true);
      console.log(`[room ${this.roomId}] ${p.name} is watching`);
      return;
    }
    if (this.playerCount() >= this.maxPlayers) return p.client.send('notice', 'The game is full. Try again when someone leaves');
    this.setSpec(p, false);
    console.log(`[room ${this.roomId}] ${p.name} stopped watching`);
  }

  onLeave(client: Client) {
    const p = this.players.get(client.sessionId);
    if (!p) return;
    p.body.dispose();
    this.players.delete(client.sessionId);
    this.skins.drop(p.id);
    if (p.id === this.hostId) {
      // Host leaves: the longest-staying human takes over (Map keeps join order). Bots never host.
      const humans = [...this.players.values()].filter((o) => !o.bot);
      this.hostId = (humans.find((o) => !o.spec) ?? humans[0])?.id ?? 0; // a player before a watcher
      this.sendMatch();
    }
    this.syncBots();
    this.leadChanged();
    this.sendMatch(); // (the score to beat may have gone with them)
    this.broadcastRoster();
    if (p.spec) void this.setMetadata({ ...this.metadata, watchers: this.watcherCount() });
    this.warmupReady.delete(p.id);
    if (this.warmup === 1 && !this.checkWarmupReady()) this.sendMatch();
    console.log(`[room ${this.roomId}] ${p.name} left (${this.playerCount()}/${this.maxPlayers}, ${this.watcherCount()} watching)`);
  }

  // ------------------------------------------------------------------ bots (docs/design/BOTS.md)

  /** Room created with bots: the map's nav grid (built once per map, shared by rooms) and the bots' view of the room. */
  private setupBots() {
    const nav = navFor(this.map, this.world);
    const room = this;
    this.botHost = {
      get tick() { return room.serverTick; },
      get world() { return room.world; },
      get maxHp() { return room.maxHp; },
      nav,
      players: () => room.players.values(),
      spawns: () => room.map.ffa!,
      dark: this.time === 'night' || this.map.time === 'night',
      get powerOut() { return powerOut(room.dj?.plan, room.serverTick / TICK_RATE); },
      pathBudget: () => room.pathBudget-- > 0,
    };
  }

  /**
   * Player-replacement bots (like CS bot_quota "fill"): bots take the empty slots up to max players, a human joining
   * takes a bot's place, a human leaving gets one back. No humans → no bots.
   */
  private syncBots() {
    if (!this.botSkill) return;
    // Bots take the slots people aren't playing in, as long as anyone's in the room: a host can watch a game of bots
    // (owner, 2026-12-17: playing and watching both count as someone being there).
    const want = this.humanCount() > 0 ? Math.max(0, this.maxPlayers - this.playerCount()) : 0;
    let bots = [...this.players.values()].filter((p) => p.bot);
    while (bots.length > want) {
      const victim = bots.reduce((a, b) => (b.kills < a.kills ? b : a)); // (whoever is last makes room)
      this.removeBot(victim);
      bots = bots.filter((b) => b !== victim);
    }
    while (bots.length < want) bots.push(this.addBot());
  }

  private addBot(skill: BotSkillId = this.botSkill ?? 'normal'): ServerPlayer {
    const taken = new Set([...this.players.values()].map((p) => p.name));
    const free = BOT_NAMES.filter((n) => !taken.has(`BOT ${n}`));
    const name = `BOT ${free.length ? free[Math.floor(Math.random() * free.length)] : this.freeId()}`;
    const key = `bot-${this.freeId()}-${this.serverTick}`;
    // Stand-in client: bots get no messages.
    const stub = { sessionId: key, id: key, send() {}, leave() {}, error() {} } as unknown as Client;
    const p = this.addPlayer(stub, name, { loadout: pickBotLoadout(), att: DEV_TUNING && this.createOpts.botParts ? randomParts() : undefined }, skill);
    this.respawn(p, false);
    console.log(`[room ${this.roomId}] ${p.name} (${skill}) joined`);
    return p;
  }

  private removeBot(p: ServerPlayer) {
    p.body.dispose();
    this.players.delete(p.client.sessionId);
    this.skins.drop(p.id);
  }

  private logTickCost(ms: number) {
    const t = this.tickMs;
    t.sum += ms;
    t.max = Math.max(t.max, ms);
    if (++t.n < 30 * TICK_RATE) return;
    let bots = 0;
    for (const p of this.players.values()) if (p.bot) bots++;
    console.log(`[room ${this.roomId}] tick avg ${(t.sum / t.n).toFixed(2)} ms, max ${t.max.toFixed(2)} ms (${bots} bots, ${this.players.size} players)`);
    t.sum = t.max = t.n = 0;
  }

  // ------------------------------------------------------------------ chat commands (ALLOW CHEATS, Cheats.ts)

  private makeCheats(): Cheats {
    const sp = (p: unknown) => p as ServerPlayer;
    const setBotsMeta = () => void this.setMetadata({ ...this.metadata, bots: this.botSkill ?? undefined });
    return new Cheats({
      enabled: () => this.cheatsOn,
      hostOnly: () => this.cheatsHostOnly,
      isHost: (p) => p.id === this.hostId,
      players: () => [...this.players.values()],
      playing: () => this.phase === 'playing',
      applyFlags: (q) => {
        const p = sp(q);
        p.body.canFly = p.cheat.fly;
        p.body.speedScale = p.cheat.speed;
        p.client.send('cheat', p.cheat);
      },
      heal: (q) => {
        const p = sp(q);
        p.hp = this.maxHp;
      },
      kill: (q) => this.kill(sp(q), null, 'suicide', false),
      give: (q, gun) => {
        const p = sp(q);
        const ids: LoadoutIds = [...p.loadoutIds];
        ids[gun.class === 'pistol' ? 1 : 0] = gun.id;
        this.giveLoadout(p, ids);
      },
      teleport: (q, to) => {
        const p = sp(q), t = sp(to);
        p.body.teleport(t.body.feet.x, t.body.feet.y, t.body.feet.z);
      },
      setTimeLeft: (secs) => {
        this.phaseEndsTick = this.serverTick + secs * TICK_RATE;
        this.sendMatch();
      },
      end: () => this.endMatch(),
      restart: () => this.startMatch(),
      kick: (q) => {
        const p = sp(q);
        if (p.bot) {
          this.removeBot(p);
          this.broadcastRoster();
        } else p.client.leave(KICKED_CODE);
      },
      setBots: (skill) => {
        if (!skill) {
          this.botSkill = null;
          for (const p of [...this.players.values()]) if (p.bot) this.removeBot(p);
        } else {
          if (!this.botHost) this.setupBots();
          this.botSkill = skill;
          for (const p of this.players.values()) if (p.bot) p.bot = new BotBrain(p, BOT_PROFILES[skill], p.id);
          this.syncBots();
        }
        setBotsMeta();
        this.broadcastRoster();
      },
      addBot: () => {
        if (this.players.size - this.watcherCount() >= this.maxPlayers) return false;
        if (!this.botHost) this.setupBots();
        this.addBot();
        this.broadcastRoster();
        return true;
      },
      kickBots: () => {
        const bots = [...this.players.values()].filter((p) => p.bot);
        for (const b of bots) this.removeBot(b);
        this.botSkill = null;
        setBotsMeta();
        this.broadcastRoster();
        return bots.length;
      },
      freezeBots: () => (this.botsFrozen = !this.botsFrozen),
    });
  }

  /** Bots within earshot of a gunshot. */
  private botsHear(shooter: ServerPlayer, eye: Vec3, def: WeaponDef | undefined) {
    if (!this.botSkill) return;
    const range = def?.kind === 'gun' && def.class === 'sniper' ? HEAR_SNIPER : shooter.weapon.suppressed[shooter.weapon.slot] ? HEAR_SUPPRESSED : HEAR_SHOT;
    for (const o of this.players.values()) {
      if (!o.bot || !o.alive || o === shooter) continue;
      const f = o.body.feet;
      const d = Math.hypot(f.x - eye.x, f.y - eye.y, f.z - eye.z);
      if (d < range) o.bot.onNoise(eye.x, eye.y - 1.6, eye.z, d, this.serverTick);
    }
  }

  onDispose() {
    activeCodes.delete(this.roomId);
    liveRooms.delete(this);
    if (this.moveTo) {
      // The vote moved us: reopen the same code on the new map with the same settings; clients are rejoining.
      const opts = { ...this.createOpts, map: this.moveTo.map, time: this.moveTo.time, code: this.roomId, moved: true };
      setTimeout(() => void matchMaker.createRoom(ROOM_MATCH, opts).catch((e) => console.error(`[room ${opts.code}] reopen failed`, e)), 200);
    }
    if (liveRooms.size === 0 && Object.keys(tuneOverrides).length) {
      // Last room closed: tuning resets (owner decision: overrides don't outlive the session).
      tuneOverrides = {};
      applyTuning(tuneOverrides);
    }
    console.log(`[room ${this.roomId}] disposed`);
  }

  private freeId(): number {
    const used = new Set([...this.players.values()].map((p) => p.id));
    let id = 1;
    while (used.has(id)) id++;
    return id;
  }

  /** Where to come back to life: out of everybody's sight (ffaSpawn.ts). */
  private ffaSpawn(p: ServerPlayer): SpawnPoint {
    const others = [...this.players.values()].filter((o) => o !== p && o.alive && !o.spec).map((o) => o.body.feet);
    return pickFfaSpawn(this.world, this.map.ffa!, others, ONETAP.spawnSight);
  }

  /** The most kills anyone has. */
  private leadChanged() {
    let lead = 0;
    if (!this.warmup) for (const o of this.players.values()) if (!o.spec) lead = Math.max(lead, o.kills);
    this.lead = lead;
  }

  /** Spawn out of sight; full health, fresh weapon, spawn protection. */
  private respawn(p: ServerPlayer, notify = true): SpawnMsg {
    const best = this.ffaSpawn(p);
    p.body.teleport(...best.p);
    p.yaw = (best.yaw * Math.PI) / 180;
    p.hp = this.maxHp;
    p.alive = true;
    p.spawnTick = this.serverTick;
    p.firedSinceSpawn = false;
    let news = false;
    if (p.pendingLoadout) {
      p.loadoutIds = p.pendingLoadout;
      p.pendingLoadout = null;
      news = true;
    }
    p.loadout = makeLoadout(p.loadoutIds);
    p.protectedUntil = this.serverTick + Math.round(COMBAT.spawnProtection * TICK_RATE);
    p.damageLog.clear();
    p.life.clear();
    // Keep the held slot (the client's Weapon.reset() does the same), so draw timers stay in sync.
    const slot = p.weapon.slot, had = modsOf(p.weapon), mods = modsFor(p.loadout, p.att);
    p.weapon = createWeaponState(p.loadout, mods);
    p.weapon.slot = slot;
    if (notify && (news || !sameMods(had, mods))) this.broadcastRoster();
    p.weapon.accuracy = p.loadout[slot]?.kind === 'gun' ? (p.loadout[slot] as { accuracy: { init: number } }).accuracy.init : 0;
    const msg: SpawnMsg = {
      x: best.p[0], y: best.p[1], z: best.p[2], yaw: p.yaw, protectedFor: COMBAT.spawnProtection,
      loadout: [...p.loadoutIds], maxHp: this.maxHp, mods,
    };
    if (notify) p.client.send('spawn', msg);
    return msg;
  }

  /** A loadout change applies at once only right after spawning, before the first shot. */
  private canSwapNow(p: ServerPlayer): boolean {
    return p.alive && !p.firedSinceSpawn && this.serverTick - p.spawnTick <= LOADOUT_GRACE_TICKS;
  }

  /** Swap weapons right now and tell everyone. */
  private giveLoadout(p: ServerPlayer, ids: LoadoutIds) {
    this.applyLoadout(p, ids);
    p.client.send('loadout', p.loadoutIds);
    p.client.send('mods', modsOf(p.weapon));
    this.broadcastRoster();
  }

  /** (Fresh weapon state, same slot: the client does the same when it gets 'loadout'.) */
  private applyLoadout(p: ServerPlayer, ids: LoadoutIds) {
    p.loadoutIds = [...ids];
    p.loadout = makeLoadout(p.loadoutIds);
    p.pendingLoadout = null;
    const slot = p.weapon.slot;
    p.weapon = createWeaponState(p.loadout, modsFor(p.loadout, p.att));
    p.weapon.slot = slot;
    const d = p.loadout[slot];
    p.weapon.accuracy = d?.kind === 'gun' ? d.accuracy.init : 0;
  }

  // ------------------------------------------------------------------ simulation

  private update() {
    const t0 = this.botSkill && DEV_TUNING ? performance.now() : 0;
    this.serverTick++;
    const tick = this.serverTick;

    if (tick >= this.phaseEndsTick && !this.moveTo) {
      if (this.warmup === 1) this.beginCountdown();
      else if (this.warmup === 2) this.startMatch();
      else if (this.phase === 'playing') this.endMatch();
      else this.finishVote();
    }
    if (tick % (5 * TICK_RATE) === 0) this.sendMatch(); // keep clocks in sync
    else if (this.dj && tick % TICK_RATE === 0 && this.stepDj()) this.sendMatch();
    if (tick % (2 * TICK_RATE) === 0) this.sendPings();

    this.pathBudget = PATHS_PER_TICK;
    this.inputTime.tick(performance.now());
    for (const p of this.players.values()) {
      if (p.bot) {
        const cmd = p.bot.update(this.botHost!);
        if (this.botsFrozen) {
          // /freeze: standing still, holding fire (the brain keeps thinking, so it carries on when unfrozen).
          cmd.move.forward = cmd.move.right = 0;
          cmd.move.jump = cmd.move.sprint = false;
          cmd.jumpPressed = false;
          cmd.weapon.fire = cmd.weapon.alt = false;
        }
        this.processInput(p, cmd);
      }
      for (let n = p.bot ? 0 : p.inputs.take(this.inputTime); n > 0; n--) this.processInput(p, decodeInput(p.inputs.queue.shift()!));

      if (p.alive) {
        // Regen (COD-style, forgiving).
        if (p.hp < this.maxHp && tick - p.lastDamageTick > COMBAT.regenDelay * TICK_RATE) {
          p.hp = Math.min(this.maxHp, p.hp + COMBAT.regenRate * TICK_DT);
        }
        if (p.body.feet.y < -25) this.kill(p, null, 'fall', false);
      } else if (tick >= p.respawnTick && this.phase === 'playing') {
        if (p.bot && Math.random() < 0.25) {
          // Bots sometimes try a different kit, like a player would.
          p.pendingLoadout = pickBotLoadout();
        }
        this.respawn(p);
      }
    }
    this.world.step();
    // Record poses for lag compensation.
    for (const p of this.players.values()) {
      const f = p.body.feet;
      p.history.push({ tick, x: f.x, y: f.y, z: f.z, crouched: p.body.move.crouched, alive: p.alive });
      if (p.history.length > HISTORY) p.history.shift();
    }

    if (tick % SNAPSHOT_EVERY_TICKS === 0) this.sendSnapshots();
    this.sendWatchers();
    if (t0) this.logTickCost(performance.now() - t0);
  }

  private processInput(p: ServerPlayer, cmd: DecodedInput) {
    p.lastSeq = cmd.seq;
    p.yaw = cmd.move.yaw;
    p.pitch = cmd.pitch;
    cmd.move.gravity = ONETAP.gravity; // (the client does the same)
    if (!p.alive) return; // dead: inputs are acknowledged but ignored
    if (this.phase === 'results') {
      // Frozen: the same neutral input the client sends, so prediction stays exact.
      cmd.move.forward = cmd.move.right = 0;
      cmd.move.jump = cmd.move.crouch = cmd.move.sprint = cmd.move.ads = false;
      cmd.jumpPressed = false;
      cmd.weapon = { ...FROZEN_WEAPON, slot: p.weapon.slot, railOn: cmd.weapon.railOn };
    }

    p.ads = cmd.move.ads;
    cmd.move.speedMul = speedMulOf(p.loadout[p.weapon.slot], p.weapon.ads); // CS: speed from the held weapon (client does the same)
    p.body.tick(cmd.move, cmd.jumpPressed, TICK_DT);

    const m = p.body.move;
    const res = tickWeapon(
      p.loadout,
      p.weapon,
      cmd.weapon,
      // Flying counts as standing for accuracy (the client passes the same). Nobody ever reloads.
      { speed: footSpeed(m), grounded: m.grounded || m.flying, crouched: m.crouched, sprinting: m.sprinting, infAmmo: true, steadyAir: true },
      TICK_DT,
      (k) => shotRng(p.id, cmd.seq, k),
    );
    if (res.shots.length || res.swing) {
      p.protectedUntil = 0; // firing cancels spawn protection
      p.firedSinceSpawn = true;
    }

    const f = p.body.feet;
    const eye = eyeOf(f.x, f.y, f.z, m.crouched);
    const def = p.loadout[p.weapon.slot]!;
    if (def.kind === 'gun') {
      const gun = effectiveGun(def, !!p.weapon.suppressed[p.weapon.slot]);
      for (const shot of res.shots) {
        // CS: bullets go where view + punch points, plus spread.
        const dir = aimDir(cmd.move.yaw + shot.aimYaw, cmd.pitch + shot.aimPitch, shot.spreadX, shot.spreadY);
        this.fireHitscan(p, eye, dir, def.range, cmd.renderTick, (zone, dist) => (oneTapKills(def, zone, false) ? ONE_HIT_KILL : bulletDamage(gun, dist, zone)), def.id, true);
      }
    } else if (res.swing && def.kind === 'melee') {
      p.swingTick = this.serverTick;
      p.swingStab = res.swing === 'stab';
      const spec = res.swing === 'stab' ? def.stab : def.slash;
      const sure = p.swingStab; // a stab kills from any side
      const dir = aimDir(cmd.move.yaw, cmd.pitch);
      // Reach is to the body surface: the hit volume (pad) gives sideways forgiveness, not extra reach.
      this.fireHitscan(p, eye, dir, spec.range - def.hitPad, cmd.renderTick, (zone) => (sure ? ONE_HIT_KILL : meleeDamage(spec.damage, zone, def.armorRatio)), def.id, false, res.swing === 'stab' ? def.backstabMul : 1, def.hitPad);
    }
  }


  private playerById(id: number): ServerPlayer | undefined {
    for (const p of this.players.values()) if (p.id === id) return p;
    return undefined;
  }

  /** Pose of a player at a (fractional) past tick, from the history buffer. */
  private poseAt(p: ServerPlayer, t: number): HistoryEntry | null {
    const h = p.history;
    if (h.length === 0) return null;
    if (t >= h[h.length - 1]!.tick) return h[h.length - 1]!;
    for (let i = h.length - 1; i > 0; i--) {
      const a = h[i - 1]!, b = h[i]!;
      if (a.tick <= t && t <= b.tick) {
        const k = (t - a.tick) / Math.max(1, b.tick - a.tick);
        return { tick: t, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, crouched: k < 0.5 ? a.crouched : b.crouched, alive: a.alive && b.alive };
      }
    }
    return h[0]!;
  }

  /**
   * Lag-compensated ray: map first (Rapier, map colliders only), then other players' hitboxes
   * rewound to what the shooter saw (renderTick, capped).
   */
  private fireHitscan(
    shooter: ServerPlayer,
    eye: Vec3,
    dir: Vec3,
    range: number,
    renderTick: number,
    damageFor: (zone: HitZone, distance: number) => number,
    weapon: string,
    visual: boolean,
    backstabMul = 1,
    meleePad = 0.15,
  ) {
    const ray = new RAPIER.Ray(eye, dir);
    const mapHit = this.world.castRayAndGetNormal(ray, range, true, undefined, STATIC_FILTER);
    const mapT = mapHit ? mapHit.timeOfImpact : range;
    const t = Math.max(this.serverTick - COMBAT.maxRewindTicks, Math.min(this.serverTick, renderTick || this.serverTick));

    let best: { victim: ServerPlayer; t: number; head: boolean; zone: HitZone } | null = null;
    for (const o of this.players.values()) {
      if (o === shooter || !o.alive) continue;
      const pose = this.poseAt(o, t);
      if (!pose || !pose.alive) continue;
      const hit = rayHitPlayer(eye, dir, mapT, pose, visual ? 0 : meleePad);
      if (hit && (!best || hit.t < best.t)) best = { victim: o, t: hit.t, head: hit.head, zone: hit.zone };
    }

    const endT = best ? best.t : mapT;
    if (visual) {
      shooter.lastShotTick = this.serverTick;
      this.botsHear(shooter, eye, WEAPONS[weapon]);
      const n = (!best && mapHit?.normal) || { x: 0, y: 0, z: 0 };
      this.broadcast(
        'shot',
        [shooter.id, eye.x, eye.y, eye.z, eye.x + dir.x * endT, eye.y + dir.y * endT, eye.z + dir.z * endT, n.x, n.y, n.z],
        { except: shooter.client },
      );
    }
    if (!best) return;

    const v = best.victim;
    let dmg = damageFor(best.zone, best.t);
    if (backstabMul !== 1) {
      // CS backstab: attacker and victim face the same way (dot > 0.8) → damage × 3.
      const vx = -Math.sin(v.yaw), vz = -Math.cos(v.yaw);
      const ax = -Math.sin(shooter.yaw), az = -Math.cos(shooter.yaw);
      if (vx * ax + vz * az > 0.8) dmg *= backstabMul;
    }
    // How it happened (kill feed): no-scope (a sniper fired without aiming).
    let mods = 0;
    const wdef = WEAPONS[weapon];
    if (wdef?.kind === 'gun' && wdef.class === 'sniper' && !shooter.ads) mods |= KILL_MOD.noscope;
    this.damage(v, shooter, dmg, best.head, weapon, mods);
  }

  private damage(v: ServerPlayer, attacker: ServerPlayer, amount: number, head: boolean, weapon: string, mods = 0) {
    if (!v.alive || this.serverTick < v.protectedUntil || this.phase !== 'playing') return;
    if (v.cheat.god) return; // /god
    const dealt = Math.min(v.hp, amount);
    v.hp -= amount;
    v.lastDamageTick = this.serverTick;
    v.bot?.onDamaged(attacker, this.serverTick);
    const log = v.damageLog.get(attacker.id);
    v.damageLog.set(attacker.id, { amount: (log && this.serverTick - log.tick < COMBAT.assistWindow * TICK_RATE ? log.amount : 0) + dealt, tick: this.serverTick });
    const killed = v.hp <= 0;
    if (attacker !== v) {
      // Killcam summary: what each side did to the other this life.
      const lv = lifeOf(v, attacker.id);
      lv.taken += dealt;
      lv.takenHits++;
      if (head) lv.takenHeads++;
      const la = lifeOf(attacker, v.id);
      la.given += dealt;
      la.givenHits++;
    }
    const af = attacker.body.feet;
    const dmgMsg: DamageMsg = [attacker.id, Math.round(dealt), round(af.x), round(af.z), Math.max(0, Math.round(v.hp))];
    v.client.send('dmg', dmgMsg);
    this.toWatchers(v, 'specdmg', dmgMsg);
    const hitMsg: HitMsg = [v.id, Math.round(dealt), head ? 1 : 0, killed ? 1 : 0];
    if (attacker !== v) {
      attacker.client.send('hit', hitMsg);
      this.toWatchers(attacker, 'spechit', hitMsg);
    }
    if (killed) this.kill(v, attacker, weapon, head, mods);
  }

  private kill(v: ServerPlayer, killer: ServerPlayer | null, weapon: string, head: boolean, mods = 0) {
    v.alive = false;
    v.hp = 0;
    v.deaths++;
    v.respawnTick = this.serverTick + Math.round(COMBAT.respawnTime * TICK_RATE);
    // Streaks (docs/design/HUD.md): the victim's ends; the killer's grows, and quick kills chain into multi-kills.
    const ended = v.streak;
    v.streak = v.multi = 0;
    let first = false;
    if (killer && killer !== v) {
      killer.kills++;
      if (head) killer.headshots++;
      killer.streak++;
      killer.multi = this.serverTick - killer.lastKillTick <= COMBAT.multiKillWindow * TICK_RATE ? killer.multi + 1 : 1;
      killer.lastKillTick = this.serverTick;
      first = !this.firstBlood && !this.warmup;
      if (!this.warmup) this.firstBlood = true;
    }
    const credited = !!killer && killer !== v;
    let won = false;
    if (!this.warmup) {
      this.leadChanged();
      won = credited && killer.kills >= this.killLimit; // (warmup kills don't count)
    }
    // Assist: someone else who dealt ≥ assistDamage within the window.
    let assist = 0;
    for (const [id, e] of v.damageLog) {
      if (killer && id === killer.id) continue;
      if (e.amount >= COMBAT.assistDamage && this.serverTick - e.tick <= COMBAT.assistWindow * TICK_RATE) {
        const a = [...this.players.values()].find((o) => o.id === id);
        if (a) {
          a.assists++;
          assist = a.id;
          break;
        }
      }
    }
    v.damageLog.clear();
    const f = v.body.feet;
    if (killer && killer !== v) {
      const l = v.life.get(killer.id);
      const kf = killer.body.feet;
      const cam: KillcamMsg = [
        killer.id,
        Math.round(l?.taken ?? 0), l?.takenHits ?? 0, l?.takenHeads ?? 0,
        Math.round(l?.given ?? 0), l?.givenHits ?? 0,
        Math.max(0, Math.round(killer.hp)),
        Math.round(Math.hypot(kf.x - f.x, kf.y - f.y, kf.z - f.z)),
      ];
      v.client.send('killcam', cam);
    }
    v.life.clear();
    const msg: DeathMsg = {
      killer: killer?.id ?? 0,
      victim: v.id,
      weapon,
      head,
      assist,
      mods,
      streak: credited ? killer.streak : 0,
      multi: credited ? killer.multi : 0,
      ended,
      first,
      x: round(f.x),
      y: round(f.y),
      z: round(f.z),
    };
    this.broadcast('death', msg);
    this.broadcastRoster();
    if (killer && killer !== v) {
      if (won) this.endMatch();
      else {
        this.stepDj();
        this.sendMatch();
      }
    }
  }

  // ------------------------------------------------------------------ match flow

  /** The server's clock as clients know it (RemotePlayers.serverSeconds). */
  private get seconds(): number {
    return this.serverTick / TICK_RATE;
  }

  /** The club's DJ looks at the score and the clock: the next song, or the blackout. True if there's news for everyone. */
  private stepDj(): boolean {
    if (!this.dj || this.phase !== 'playing' || this.warmup) return false;
    return this.dj.step(this.seconds, this.lead, this.killLimit, this.phaseEndsTick / TICK_RATE);
  }

  /** Time or kill limit reached: freeze everyone, pick the winner and awards, show results. */
  private endMatch() {
    if (this.phase !== 'playing' || this.warmup) return;
    this.phase = 'results';
    this.dj?.results(this.seconds);
    this.votes.clear();
    this.sendVotes();
    this.phaseEndsTick = this.serverTick + MATCH.resultsTime * TICK_RATE;
    const all = [...this.players.values()].filter((p) => !p.spec);
    this.winner = this.pickWinner(all);
    const best = (score: (p: ServerPlayer) => number) => {
      let top: ServerPlayer | null = null;
      for (const p of all) if (score(p) > 0 && (!top || score(p) > score(top))) top = p;
      return top;
    };
    const kd = (p: ServerPlayer) => (p.kills ? p.kills / Math.max(1, p.deaths) : 0);
    const frag = best((p) => p.kills);
    const kdp = best(kd);
    const hs = best((p) => p.headshots);
    this.awards = this.cheatsOn ? null : {
      topFragger: frag?.id ?? 0,
      topKills: frag?.kills ?? 0,
      bestKd: kdp?.id ?? 0,
      kd: kdp ? Math.round(kd(kdp) * 100) / 100 : 0,
      headhunter: hs?.id ?? 0,
      headshots: hs?.headshots ?? 0,
    };
    this.sendMatch();
    console.log(`[room ${this.roomId}] match over: ${all.find((p) => p.team === this.winner)?.name ?? 'nobody'} won, ${this.lead} kills at most`);
  }

  /** Most kills, then fewest deaths; −1 if nobody got anywhere, or it's a tie. */
  private pickWinner(all: ServerPlayer[]): number {
    const [a, b] = [...all].sort((x, y) => y.kills - x.kills || x.deaths - y.deaths);
    if (!a || !a.kills || (b && a.kills === b.kills && a.deaths === b.deaths)) return -1;
    return a.team;
  }

  /** The vote tally to everyone: variant id → voter ids. */
  private sendVotes(client?: Client) {
    const tally: VotesMsg = {};
    for (const [sid, id] of this.votes) {
      const p = this.players.get(sid);
      if (p) (tally[id] ??= []).push(p.id);
    }
    if (client) client.send('votes', tally);
    else this.broadcast('votes', tally);
  }

  /**
   * Results over: the most-voted map wins (ties and no votes keep this one). Same map → next match here; another
   * map → everyone is told to move, this room closes, and onDispose reopens the code on the new map.
   */
  private finishVote() {
    const here = mapVariantId(this.mapId, this.time);
    const count = new Map<string, number>();
    for (const [sid, id] of this.votes) if (this.players.has(sid)) count.set(id, (count.get(id) ?? 0) + 1);
    let best = here, bestN = count.get(here) ?? 0;
    for (const [id, n] of count) if (n > bestN) (best = id), (bestN = n);
    this.votes.clear();
    const humans = [...this.players.values()].filter((p) => !p.bot);
    if (best === here || !humans.length) return this.startMatch();
    const v = VARIANTS.find((x) => x.id === best)!;
    console.log(`[room ${this.roomId}] vote: moving to ${best}`);
    this.move(v);
  }
  /** Everyone in this room moves to one with that map on the same code (onDispose opens it, with `createOpts`). */
  private move(v: { map: string; time: TimeOfDay; name: string }) {
    this.moveTo = { code: this.roomId, map: v.map, time: v.time, name: v.name };
    this.lock();
    for (const p of this.players.values()) {
      if (p.bot) continue;
      // Each player rejoins with their own host flag.
      p.client.send('migrate', { ...this.moveTo, wasHost: p.id === this.hostId, spec: p.spec });
    }
    this.clock.setTimeout(() => void this.disconnect(), 600);
  }

  /** New match: reset scores and stats, respawn everyone. */
  private startMatch() {
    this.phase = 'playing';
    this.warmup = 0; // (the host's restart in warmup skips the rest of it)
    this.warmupReady.clear();
    this.phaseEndsTick = this.serverTick + this.matchSeconds * TICK_RATE;
    this.dj?.begin(this.seconds);
    this.lead = 0;
    this.firstBlood = false;
    this.winner = -1;
    this.awards = null;
    for (const p of this.players.values()) {
      p.kills = p.deaths = p.assists = p.headshots = 0;
      p.streak = p.multi = 0;
      if (!p.spec) this.respawn(p);
    }
    this.broadcastRoster();
    this.sendMatch();
  }

  /** Warmup: every player (not bots, not watchers) ready → the countdown. True if it started. */
  private checkWarmupReady(): boolean {
    if (this.warmup !== 1) return false;
    const humans = [...this.players.values()].filter((p) => !p.bot && !p.spec);
    if (!humans.length || !humans.every((p) => this.warmupReady.has(p.id))) return false;
    this.beginCountdown();
    return true;
  }

  /** Warmup over: a few seconds' countdown (still warmup: kills still don't count), then startMatch. */
  private beginCountdown() {
    if (this.warmup !== 1) return;
    this.warmup = 2;
    this.phaseEndsTick = this.serverTick + WARMUP_COUNTDOWN * TICK_RATE;
    this.dj?.countdown(this.seconds, this.phaseEndsTick / TICK_RATE);
    this.sendMatch();
    console.log(`[room ${this.roomId}] warmup over, match in ${WARMUP_COUNTDOWN} s`);
  }

  private sendMatch(to?: Client) {
    const msg: MatchMsg = {
      phase: this.phase,
      lead: this.lead,
      remaining: Math.max(0, (this.phaseEndsTick - this.serverTick) / TICK_RATE),
      timeLimit: this.timeLimit,
      killLimit: this.killLimit,
      maxHp: this.maxHp,
      hostId: this.hostId,
    };
    if (this.cheatsOn) msg.cheats = true;
    if (this.cheatsHostOnly) msg.cheatsHost = true;
    if (!this.allowWatch) msg.noWatch = true;
    if (this.dj) msg.music = this.dj.plan;
    if (this.warmup) {
      msg.warmup = this.warmup;
      msg.ready = [...this.warmupReady];
    }
    if (this.phase === 'results') {
      msg.winner = this.winner;
      if (this.awards) msg.awards = this.awards;
    }
    if (to) to.send('match', msg);
    else this.broadcast('match', msg);
  }

  // ------------------------------------------------------------------ networking

  private sendSnapshots() {
    const list: SnapPlayer[] = [];
    for (const p of this.players.values()) {
      if (p.spec) continue; // watchers have no body anyone sees
      const m = p.body.move;
      const flags =
        (m.crouched ? PF.CROUCHED : 0) |
        (m.grounded ? PF.GROUNDED : 0) |
        (m.slideTime > 0 ? PF.SLIDING : 0) |
        (m.sprinting ? PF.SPRINTING : 0) |
        (p.ads ? PF.ADS : 0) |
        (!p.alive ? PF.DEAD : 0) |
        (this.serverTick < p.protectedUntil ? PF.PROTECTED : 0) |
        slotFlags(p.weapon.slot) |
        (p.weapon.suppressed[p.weapon.slot] ? PF.SUPPRESSED : 0) |
        (p.weapon.railOn && railIs(p.weapon.rail[p.weapon.slot], 'laser') ? PF.LASER : 0) |
        (p.weapon.railOn && railIs(p.weapon.rail[p.weapon.slot], 'light') ? PF.LIGHT : 0) |
        (p.weapon.reloading > 0 ? PF.RELOADING : 0) |
        (this.serverTick - p.swingTick < SWING_FLAG_TICKS ? PF.SWING | (p.swingStab ? PF.STAB : 0) : 0);
      const f = p.body.feet;
      list.push([p.id, round(f.x), round(f.y), round(f.z), round(p.yaw, 1e4), round(p.pitch, 1e4), flags, round(footSpeed(m), 100)]);
    }
    const snap: SnapshotMsg = [this.serverTick, list];
    this.broadcast('snap', snap);
    for (const p of this.players.values()) {
      if (p.bot) continue;
      const ack: AckMsg = [p.lastSeq, p.body.getState(), Math.round(p.hp), p.weapon.mags[p.weapon.slot] ?? 0];
      p.client.send('ack', ack);
    }
  }

  /**
   * First-person spectating (docs/design/SPECTATOR.md): every tick, the watched player's state to the ones watching
   * them in first person, and to nobody else (players never pay for it).
   */
  private sendWatchers() {
    for (const w of this.players.values()) {
      if (w.bot || w.alive || !w.watchFp || !w.watching) continue;
      const t = this.playerById(w.watching);
      if (!t || !t.alive || t.spec) continue;
      const m = t.body.move, st = t.weapon, f = t.body.feet, slot = st.slot;
      const flags =
        (st.shellReloading ? SPEC_F.SHELL : 0) |
        (m.grounded || m.flying ? SPEC_F.GROUNDED : 0) |
        (m.crouched ? SPEC_F.CROUCHED : 0) |
        (m.sprinting ? SPEC_F.SPRINTING : 0) |
        (m.slideTime > 0 ? SPEC_F.SLIDING : 0) |
        (st.railOn ? SPEC_F.RAIL_ON : 0) |
        (this.serverTick - t.swingTick < SWING_FLAG_TICKS ? SPEC_F.SWING | (t.swingStab ? SPEC_F.STAB : 0) : 0);
      const msg: SpecStateMsg = [
        this.serverTick, t.id, round(f.x), round(f.y), round(f.z), round(t.yaw, 1e4), round(t.pitch, 1e4), Math.max(0, Math.round(t.hp)),
        slot, st.mags[slot] ?? 0, round(st.reloading), flags, round(st.ads, 100), round(st.punchPitch, 100),
        round(st.punchYaw, 100), FIRE_MODES.indexOf(st.modes[slot] ?? 'semi'),
        round(footSpeed(m), 100), t.lastSeq,
      ];
      w.client.send('specst', msg);
    }
  }

  /** The watched player's hitmarkers / damage, to whoever watches them in first person. */
  private toWatchers(p: ServerPlayer, type: 'spechit' | 'specdmg', msg: unknown) {
    for (const w of this.players.values()) if (!w.bot && !w.alive && w.watchFp && w.watching === p.id) w.client.send(type, msg);
  }

  /** Everyone's ping (scoreboard). */
  private sendPings() {
    const m: PingsMsg = {};
    let any = false;
    for (const p of this.players.values()) {
      if (p.bot || p.ping === undefined) continue;
      m[p.id] = p.ping;
      any = true;
    }
    if (any) this.broadcast('pings', m);
  }

  /** Somebody changed a part: the others hear of it a few times a second at most, however often it changes. */
  private rosterDue = false;
  private rosterAt = 0;

  private broadcastRoster() {
    this.rosterDue = false;
    this.rosterAt = performance.now();
    const roster: RosterEntry[] = [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      team: p.team,
      kills: p.kills,
      deaths: p.deaths,
      assists: p.assists,
      hs: p.headshots,
      loadout: [...p.loadoutIds],
      ...(hasParts(p.weapon) ? { mods: modsOf(p.weapon) } : {}),
      ...(p.bot ? { bot: true } : {}),
      ...(p.spec ? { spec: true } : {}),
    }));
    this.broadcast('roster', roster);
  }
}

/** The least time between player lists sent because of a changed part (ms). */
const PARTS_ROSTER_MS = 200;
const modsOf = (w: WeaponState): WeaponMods => ({ suppressed: [...w.suppressed], optic: [...w.optic], rail: [...w.rail] });
const hasParts = (w: WeaponState) => w.suppressed.some(Boolean) || w.optic.some(Boolean) || w.rail.some(Boolean);

/** Testing (CreateRoomOptions.botParts): something in every place it can go. */
function randomParts(): GunAttachments {
  const any = (list?: readonly string[]) => list?.[Math.floor(Math.random() * list.length)];
  return Object.fromEntries([...PRIMARIES, ...SECONDARIES].map((g) => [g.id, { optic: any(g.slots?.optic), barrel: any(g.slots?.barrel), rail: any(g.slots?.rail) }]));
}

/** Round for the wire (remote-player positions only; owner acks stay full precision). */
function round(v: number, k = 1000) {
  return Math.round(v * k) / k;
}

/** Accept a host-chosen limit only if it's one of the allowed options. */
function pick(allowed: readonly number[], v: unknown, fallback: number): number {
  const n = Number(v);
  return allowed.includes(n) ? n : fallback;
}
