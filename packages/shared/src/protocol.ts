import type { TimeOfDay } from './map.ts';
import type { ClubPlan } from './clubset.ts';
import type { MoveInput } from './movement.ts';
import type { BodyState } from './physics/PlayerBody.ts';
import type { WeaponInput } from './weapons/WeaponState.ts';
import type { LoadoutIds } from './weapons/defs.ts';
import type { GunAttachments, WeaponMods } from './weapons/attachments.ts';

/**
 * Network protocol (Colyseus messages, msgpack-encoded). Hot-path messages use
 * compact arrays instead of objects to keep packets small.
 *
 * Client → server
 *   'in'   InputCmd                         every tick (60 Hz); includes fire/reload/slot bits — the server
 *                                            simulates the weapon itself (shared WeaponState) and does lag-compensated hits
 *   'ping' number (client timestamp)
 *   'chat'    string                        a chat line (≤ CHAT_MAX chars; rate-limited by the server)
 *   'vote'    string                        results phase: your vote for the next map (a mapVariantId)
 *   'wready'  (none)                        warmup: toggle ready (F)
 *   'wstart'  (none)                        warmup, host only: start the match now (hold F)
 *   'restart' (no payload)                   host only: restart the match
 *   'loadout' LoadoutIds                     choose [primary, secondary, melee]; applied now if just spawned (≤10 s, not fired), else on respawn
 *   'attach'  GunAttachments                 your parts for every gun; a sight counts at once, the rest like 'loadout'
 *   'tune'    { path, value } | { reset }   DEV ONLY (F4 panel): change a tunable; ignored on production servers
 *   'cmd'     string                        a chat command ("/fly"; commands.ts), only in rooms hosted with cheats on
 *   'spec'    (no payload)                   watch instead of playing, or (watching) join the game if there's a free slot
 *   'watch'   [id, firstPerson 0/1]          who you're watching (dead or watching; 0 = nobody): in first person
 *                                            their state ('specst') comes to you
 * Server → client
 *   'welcome' WelcomeMsg                    once after joining
 *   'roster'  RosterEntry[]                 on join/leave/rename
 *   'snap'    SnapshotMsg                   30 Hz, everyone's transforms
 *   'ack'     AckMsg                        30 Hz, only to the owner: authoritative state for reconciliation
 *   'shot'    [shooterId, ...ShotMsg]       server-computed shot visuals, to everyone but the shooter
 *   'hit'     HitMsg                        to the shooter: confirmed damage
 *   'dmg'     DamageMsg                     to the victim: damage taken + attacker position
 *   'death'   DeathMsg                      broadcast: kill feed / effects
 *   'chat'    ChatMsg                       broadcast: someone said something
 *   'votes'   VotesMsg                      results phase: map vote tally (variant id → voter player ids)
 *   'migrate' MigrateMsg                    the vote picked another map: rejoin the same code (a new room opens on it)
 *   'killcam' KillcamMsg                    to the victim, just before 'death': damage summary + killer's state
 *   'spawn'   SpawnMsg                      to the player: (re)spawned
 *   'match'   MatchMsg                      on join, on every phase/score change, and every 5 s (timer resync)
 *   'notice'  string                        short toast for one player
 *   'loadout' LoadoutIds                    to the player: this loadout is now in your hands (applied immediately)
 *   'mods'    WeaponMods                    to the player: the parts now on the guns in your hands
 *   'tune'    Record<path, number>          DEV ONLY: full set of tuning overrides (on join + every change), see tuning.ts
 *   'cheat'   CheatFlags                    to the player: their cheat switches now (the client mirrors them)
 *   'cmdres'  CmdResMsg                     to the player: a command's answer (refused, or /help)
 *   'cmdlog'  CmdLogMsg                     broadcast: someone used a command (everyone sees cheats being used)
 *   'spec'    0 | 1                         to the player: you're watching now (1) or not (0; a 'spawn' follows)
 *   'specst'  SpecStateMsg                  60 Hz, ONLY to whoever watches a player in first person: that player's state
 *   'spechit' HitMsg / 'specdmg' DamageMsg  the watched player's hitmarkers / damage taken, to those watchers only
 *   'pong'    number (echo)
 */

export const ROOM_MATCH = 'match';
export const ROOM_LOBBY = 'lobby';
export const DEFAULT_PORT = 2567;
/** Game server port for `npm run dev`, so it runs beside the playtest build (`npm run playtest` on DEFAULT_PORT). */
export const DEV_PORT = 2568;
/** Client page ports: playtest build (tunneled for friends) and the dev server. */
export const PLAYTEST_CLIENT_PORT = 5173;
export const DEV_CLIENT_PORT = 5174;
export const SNAPSHOT_EVERY_TICKS = 2; // 60 Hz sim → 30 Hz snapshots
export const MAX_PLAYERS = 16;
/** Spectators (docs/design/SPECTATOR.md): at most this many watching one game, on top of its players. */
export const MAX_WATCHERS = 4;

/**
 * First-person spectating: the watched player's state, every tick, to their first-person watchers only.
 * [tick, id, x, y, z, yaw, pitch, hp, slot, mag, reloading, flags (SPEC_F), ads, punchPitch, punchYaw,
 *  fire mode index (FIRE_MODES), horizontal speed, their last input applied (seq)]
 * The seq is the watched player's own clock: their inputs reach the server in bursts on a bad connection, but each
 * one is a 60th of a second of their play, so watchers draw them on it and the bursts come out smooth.
 */
export type SpecStateMsg = [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
export const SPEC_F = { SHELL: 1, GROUNDED: 2, CROUCHED: 4, SPRINTING: 8, SLIDING: 16, SWING: 32, STAB: 64, RAIL_ON: 128 } as const;

/** Input button bits. */
export const BTN = {
  FWD: 1,
  BACK: 2,
  LEFT: 4,
  RIGHT: 8,
  JUMP: 16,
  JUMP_PRESSED: 32,
  CROUCH: 64,
  SPRINT: 128,
  ADS: 256,
  FIRE: 512,
  RELOAD: 1024,
  MODE: 2048,
  /** Bits 12–13: loadout slot (0 primary, 1 secondary, 2 melee). */
  SLOT_SHIFT: 12,
  /** Laser / light switched on (sent with every input). */
  LIGHT: 16384,
  /**
   * Weapon alt (right mouse / Z): aim with guns, stab with the knife. Separate from ADS, which is movement aiming
   * (slower walk) and is only sent while holding a gun; using ADS for both meant knife stabs never reached the server.
   */
  ALT: 32768,
} as const;

/** [seq, buttons, yaw, pitch, renderTick] — renderTick = the server tick the client was seeing (lag compensation). */
export type InputCmd = [seq: number, buttons: number, yaw: number, pitch: number, renderTick: number];

export interface InputExtras {
  fire: boolean;
  reload: boolean;
  toggleMode: boolean;
  slot: number;
  renderTick: number;
  /** Weapon alt (aim / knife stab); defaults to the movement ADS bit. */
  alt?: boolean;
  /** Laser / light switched on (missing = on). */
  railOn?: boolean;
}

export function encodeInput(seq: number, m: MoveInput, jumpPressed: boolean, pitch: number, x: InputExtras): InputCmd {
  let b = 0;
  if (m.forward > 0) b |= BTN.FWD;
  if (m.forward < 0) b |= BTN.BACK;
  if (m.right < 0) b |= BTN.LEFT;
  if (m.right > 0) b |= BTN.RIGHT;
  if (m.jump) b |= BTN.JUMP;
  if (jumpPressed) b |= BTN.JUMP_PRESSED;
  if (m.crouch) b |= BTN.CROUCH;
  if (m.sprint) b |= BTN.SPRINT;
  if (m.ads) b |= BTN.ADS;
  if (x.fire) b |= BTN.FIRE;
  if (x.reload) b |= BTN.RELOAD;
  if (x.toggleMode) b |= BTN.MODE;
  b |= (x.slot & 3) << BTN.SLOT_SHIFT;
  if (x.alt ?? m.ads) b |= BTN.ALT;
  if (x.railOn ?? true) b |= BTN.LIGHT;
  return [seq, b, m.yaw, pitch, x.renderTick];
}

export interface DecodedInput {
  seq: number;
  move: MoveInput;
  jumpPressed: boolean;
  pitch: number;
  weapon: WeaponInput;
  renderTick: number;
}

export function decodeInput(cmd: InputCmd): DecodedInput {
  const [seq, b, yaw, pitch, renderTick] = cmd;
  return {
    seq,
    move: {
      forward: (b & BTN.FWD ? 1 : 0) - (b & BTN.BACK ? 1 : 0),
      right: (b & BTN.RIGHT ? 1 : 0) - (b & BTN.LEFT ? 1 : 0),
      jump: (b & BTN.JUMP) !== 0,
      crouch: (b & BTN.CROUCH) !== 0,
      sprint: (b & BTN.SPRINT) !== 0,
      ads: (b & BTN.ADS) !== 0,
      yaw,
    },
    jumpPressed: (b & BTN.JUMP_PRESSED) !== 0,
    pitch,
    weapon: {
      fire: (b & BTN.FIRE) !== 0,
      alt: (b & BTN.ALT) !== 0,
      reload: (b & BTN.RELOAD) !== 0,
      toggleMode: (b & BTN.MODE) !== 0,
      slot: (b >> BTN.SLOT_SHIFT) & 3,
      railOn: (b & BTN.LIGHT) !== 0,
    },
    renderTick,
  };
}

export function isValidInput(cmd: unknown): cmd is InputCmd {
  return (
    Array.isArray(cmd) &&
    cmd.length === 5 &&
    Number.isInteger(cmd[0]) &&
    Number.isInteger(cmd[1]) &&
    Number.isFinite(cmd[2]) &&
    Number.isFinite(cmd[3]) &&
    Number.isFinite(cmd[4])
  );
}

/** Remote-visible flag bits in snapshots. */
export const PF = {
  CROUCHED: 1,
  GROUNDED: 2,
  SLIDING: 4,
  SPRINTING: 8,
  ADS: 16,
  DEAD: 32,
  PROTECTED: 64,
  /** Bits 7–8: held loadout slot (remote weapon model, shot sound). */
  SLOT_SHIFT: 7,
  /** The held gun has its suppressor on; its laser / its light is on. */
  SUPPRESSED: 512,
  LASER: 1024,
  LIGHT: 2048,
  /** Reloading the held gun (third-person reload animation). */
  RELOADING: 4096,
  /** A knife swing started within the last SWING_FLAG_TICKS; STAB tells a stab from a slash. */
  SWING: 8192,
  STAB: 16384,
} as const;
/** How long the SWING flag stays up after a swing (ticks): long enough that a 30 Hz snapshot always catches it. */
export const SWING_FLAG_TICKS = 12;

export const snapSlot = (flags: number) => (flags >> PF.SLOT_SHIFT) & 3;
/** Pack a loadout slot into snapshot flags. */
export const slotFlags = (slot: number) => (slot & 3) << PF.SLOT_SHIFT;

/** [id, x, y, z, yaw, pitch, flags, horizontalSpeed] */
export type SnapPlayer = [number, number, number, number, number, number, number, number];
/** [serverTick, players] */
export type SnapshotMsg = [number, SnapPlayer[]];

/** [lastProcessedSeq, state, hp, mag] */
export type AckMsg = [number, BodyState, number, number];

/** To the shooter: [victimId, damage, head (0/1), killed (0/1)] */
export type HitMsg = [number, number, number, number];
/** To the victim: [attackerId, damage, attackerX, attackerZ, hpAfter] */
export type DamageMsg = [number, number, number, number, number];
/**
 * Map vote between matches (owner 2026-12-13): every map × time is an option, id like `saffron-day`. A different winner moves the room: the server closes it and reopens the same code on the new
 * map with the same settings; clients rejoin with their host flag.
 */
export const mapVariantId = (map: string, time: TimeOfDay) => `${map}-${time}`;
export type VotesMsg = Record<string, number[]>;
/** 'pings' (every 2 s): player id → round trip in ms, as each client measured it (bots left out). Scoreboard. */
export type PingsMsg = Record<number, number>;
/** 'cmdres': [ok (1) or refused (0), text]. */
export type CmdResMsg = [number, string];
/** 'cmdlog': [player id, what they did, e.g. "/fly on"]. */
export type CmdLogMsg = [number, string];
/**
 * Close code when the host removes you (/kick). (Was 4003, which Colyseus also uses for "failed to reconnect": a dropped
 * connection told people the host had removed them. 2026-12-18.)
 */
export const KICKED_CODE = 4303;
export interface MigrateMsg {
  code: string;
  map: string;
  time: TimeOfDay;
  /** Map name, for the "moving to…" line. */
  name: string;
}

/** Chat (docs/design/HUD.md → Event log): [playerId, text]. */
export type ChatMsg = [number, string];
/** Longest chat line (characters). */
export const CHAT_MAX = 120;

/**
 * Killcam card (docs/design/HUD.md → Killcam), to the victim: [killerId, taken, takenHits, takenHeads, given,
 * givenHits, killerHp, distance m]. Taken / given = between you and your killer during your life.
 */
export type KillcamMsg = [number, number, number, number, number, number, number, number];

/** How a kill happened, for the kill feed / killcam (DeathMsg.mods bits). */
export const KILL_MOD = { noscope: 4 } as const;

export interface DeathMsg {
  killer: number;
  victim: number;
  weapon: string;
  head: boolean;
  assist: number;
  /** KILL_MOD bits. */
  mods: number;
  /** Killer's kills in a row without dying, this one included (0: no killer / self-kill). */
  streak: number;
  /** Killer's quick kills in a row (each within COMBAT.multiKillWindow s of the last): 2 = double, … */
  multi: number;
  /** The victim's streak this death ended. */
  ended: number;
  /** The first kill of the match. */
  first: boolean;
  /** Victim's position (cube burst) */
  x: number;
  y: number;
  z: number;
}
export interface SpawnMsg {
  x: number;
  y: number;
  z: number;
  yaw: number;
  protectedFor: number;
  /** The loadout you spawned with. */
  loadout: LoadoutIds;
  /** Your max health (room setting). */
  maxHp: number;
  /** The parts on them (missing, in older replays: none). */
  mods?: WeaponMods;
}

export interface WelcomeMsg {
  id: number;
  tick: number;
  roomName: string;
  /** Map id (see MAPS) this room plays on. */
  map: string;
  /** Time of day the room plays at (see mapAt). */
  time: TimeOfDay;
  spawn: SpawnMsg;
}

export interface RosterEntry {
  id: number;
  name: string;
  color: number;
  team: number;
  kills: number;
  deaths: number;
  assists: number;
  /** Headshot kills this match (results tablet: HS %). */
  hs: number;
  /** Current [primary, secondary, melee] (other players' weapon models + shot sounds). */
  loadout: LoadoutIds;
  /** The parts on their guns (missing: none). */
  mods?: WeaponMods;
  /** A server-run bot (docs/design/BOTS.md). */
  bot?: boolean;
  /** Watching, not playing (docs/design/SPECTATOR.md): not on the scoreboard. */
  spec?: boolean;
}

/** [ox, oy, oz, ex, ey, ez, nx, ny, nz] — normal is 0,0,0 when the shot hit nothing. */
export type ShotMsg = [number, number, number, number, number, number, number, number, number];

export interface CreateRoomOptions extends JoinRoomOptions {
  roomName: string;
  maxPlayers: number;
  /** Map id (see MAPS). Unknown or missing = the default map. */
  map?: string;
  /** 'day' (default) or 'night'. Maps without a night version play by day. */
  time?: TimeOfDay;
  /** Minutes (one of MATCH.timeLimits). */
  timeLimit: number;
  /** Kills to win (one of ONETAP.killLimits). */
  killLimit: number;
  /** Health per player (one of MATCH.hpOptions). */
  maxHp: number;
  /** Bot fill (docs/design/BOTS.md): bots take empty slots up to maxPlayers at this skill. Omitted = no bots (default). */
  bots?: 'easy' | 'normal' | 'hard';
  /** Testing only, dev server: bots carry random parts. */
  botParts?: boolean;
  /** Testing only (`?matchsecs=N` URL): match clock in seconds instead of timeLimit minutes. */
  matchSeconds?: number;
  /** Made with HOST A GAME (custom rules, shared by code): matchmaking leaves it alone. */
  hosted?: boolean;
  /**
   * Hosted only: chat commands (commands.ts). 'all' (or true) = everyone may use them; 'host' = only the host (owner,
   * 2026-12-18; everyone still sees each one used). No awards in such a room.
   */
  cheats?: boolean | 'host' | 'all';
  /** Hosted only: false = nobody may watch (docs/design/SPECTATOR.md). Default: watching allowed. */
  spectators?: boolean;
}

export interface JoinRoomOptions {
  playerName: string;
  /** Saved loadout to spawn with. */
  loadout?: LoadoutIds;
  /** Your parts for every gun. */
  att?: GunAttachments;
  /** Rejoining after a map vote moved the room: keep the host role (honoured only right after a move). */
  wasHost?: boolean;
  /** Join as a spectator (watch, don't play). */
  spectate?: boolean;
}

export interface RoomMetadata {
  roomName: string;
  map: string;
  time?: TimeOfDay;
  timeLimit: number;
  killLimit: number;
  maxHp: number;
  /** Bot skill when the room fills empty slots with bots. */
  bots?: 'easy' | 'normal' | 'hard';
  /** A hosted (custom) game rather than a matchmade one. */
  hosted?: boolean;
  /** Map id (see MAPS); `map` is its display name. */
  mapId?: string;
  /** Chat commands allowed (the room list shows CHEATS). */
  cheats?: boolean;
  /** ...for the host only (HOST CHEATS). */
  cheatsHost?: boolean;
  /** Player slots (the room's maxClients also has MAX_WATCHERS seats for spectators). */
  maxPlayers?: number;
  /** How many of the clients are watching, not playing. */
  watchers?: number;
  /** The host turned watching off. */
  noWatch?: boolean;
}

/** Players (not watchers) in a listed room, and its player slots. */
export function roomPlayers(r: { clients: number; maxClients: number; metadata?: RoomMetadata | null }): { n: number; max: number; watchers: number } {
  const watchers = r.metadata?.watchers ?? 0;
  return { n: Math.max(0, r.clients - watchers), max: r.metadata?.maxPlayers ?? r.maxClients, watchers };
}

export type MatchPhase = 'playing' | 'results';

/** End-of-match awards (player ids; 0 = nobody qualified). */
export interface MatchAwards {
  topFragger: number;
  topKills: number;
  bestKd: number;
  kd: number;
  headhunter: number;
  headshots: number;
}

export interface MatchMsg {
  phase: MatchPhase;
  /** The most kills anyone has. */
  lead: number;
  /** Seconds left in this phase (match clock while playing, countdown to the next match on results). */
  remaining: number;
  timeLimit: number;
  killLimit: number;
  /** Health per player in this room. */
  maxHp: number;
  hostId: number;
  /** Chat commands allowed in this room... */
  cheats?: boolean;
  /** ...but only the host may use them. */
  cheatsHost?: boolean;
  /** The host turned watching off (no SPECTATE button). */
  noWatch?: boolean;
  /**
   * Warmup (phase stays 'playing'): 1 warming up (remaining = warmup left), 2 counting down to the match
   * (remaining = seconds to go). Absent once the match proper is on.
   */
  warmup?: 1 | 2;
  /** Warmup: ids of the players who are ready (F). */
  ready?: number[];
  /** Maps with a club: what its speakers play and when, the same for everyone (clubset.ts). */
  music?: ClubPlan;
  /** Results only: the winner's team (ffaTeam: their own), or -1 for a draw. */
  winner?: number;
  awards?: MatchAwards;
}

/** Player colours handed out in join order (blocky, readable, distinct). */
export const PLAYER_COLORS = [
  0xe8553e, 0x3e8ee8, 0x4cbf5a, 0xf0c24b, 0xa05be0, 0x2ec4c4, 0xf08a3c, 0xe85aa8,
  0x8fbf3a, 0x5a6be8, 0xc4a484, 0x3cf0a0, 0xe83e6b, 0x6be8e8, 0xb0b0b0, 0x8b5a2b,
];

export function sanitizeName(raw: unknown, fallback = 'Player'): string {
  const s = typeof raw === 'string' ? raw.replace(/[^\p{L}\p{N} _\-.]/gu, '').trim().slice(0, 16) : '';
  return s || fallback;
}
