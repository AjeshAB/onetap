import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  BOT_WORDS, CHEAT_GUNS, COMBAT, ClubDj, FIRE_MODES, KICKED_CODE, MAPS, NOT_PEOPLE_ONLY, ONETAP, PLAYER, SAFFRON, SLOT, SLOT_COUNT, SPEC_F,
  SPEED_RANGE, TICK_DT, WEAPONS, applyTuning, commandsFor, encodeInput, findCommand, findGun, initPhysics, isMelee, mapAt, mapById, mapVariantId, noCheats,
  ATTACHMENTS, SUPPRESSOR, cleanAttachments, makeLoadout, modsFor, oneTapLoadout, oneTapMap, parseCommand, sameMods, punchRad, speedMulOf,
  type AttSlot, type AttachmentSet, type GunAttachments, type WeaponMods,
  type AckMsg, type CheatFlags, type DamageMsg, type DeathMsg, type HitMsg, type KillcamMsg, type LoadoutIds, type MapDef, type MatchMsg, type MigrateMsg,
  type MoveInput, type RosterEntry, type ShotMsg, type SnapshotMsg, type SpawnMsg, type SpecStateMsg, type WeaponInput,
} from '@blockops/shared';
import { captureScene, lensActive } from '../render/ScopeLens.ts';
import { OPTIC_BODY_LAYER } from '../render/Fittings.ts';
import { Input } from '../input/Input.ts';
import { Renderer } from '../render/Renderer.ts';
import { buildMapMeshes, preloadMapAssets } from '../render/MapBuilder.ts';
import { flashLight } from '../render/MuzzleFlash.ts';
import { preloadWeaponFiles } from '../render/WeaponModels.ts';
import { prepareGuns } from '../render/GunParts.ts';
import { preloadAcoustics } from '../audio/Acoustics.ts';
import { ClubMusic, preloadClub } from '../audio/ClubMusic.ts';
import { clubTint } from '../render/ClubShader.ts';
import { clubDim, clubOff, updateClub } from '../render/ClubShow.ts';
import { buildShaders, drawOnce } from '../render/Warm.ts';
import { onSplash, prepareWater, setWaterQuality, underWater, updateWater, wade, warmWater } from '../render/Water.ts';
import { runJobs, type Job, type Progress } from '../assets/Preload.ts';
import { createSky } from '../render/Sky.ts';
import { Acoustics } from '../audio/Acoustics.ts';
import { MenuMusic } from '../audio/MenuMusic.ts';
import type { Fitted } from '../render/Fittings.ts';
import type { ReticleChoice } from '../render/Reticles.ts';
import { Rails, type RailView } from './Rails.ts';
import { STEP, Viewmodel } from '../render/Viewmodel.ts';
import { Effects } from '../render/Effects.ts';
import { kickOf } from '../render/GunMoves.ts';
import { enableShotLights, pointLights } from '../render/ShotLights.ts';
import { WEAPON_MATERIAL } from '../render/WeaponModels.ts';
import { Sfx, preloadWading, stepKindOf, type StepKind } from '../audio/Sfx.ts';
import { Hud, type ChatSuggest } from '../ui/Hud.ts';
import { headUrl } from '../ui/HudIcons.ts';
import type { ResultsData } from '../ui/ResultsTablet.ts';
import type { BoardData, BoardRow } from '../ui/Scoreboard.ts';
import type { WarmupCard } from '../ui/Hud.ts';
import type { PracticeInfo } from '../ui/LoadoutPanel.ts';
import { Announcer } from '../ui/Announcer.ts';
import type { Settings } from '../ui/settings.ts';
import { MOUSE_RAD } from '../ui/sensitivity.ts';
import type { NetSession } from '../net/Net.ts';
import { RemotePlayers } from '../net/RemotePlayers.ts';
import type { ReplayPlayer, Stage } from '../replay/ReplayPlayer.ts';
import { Recorder, type OwnResult } from '../replay/Recorder.ts';
import { replayStore } from '../replay/store.ts';
import { mapVersion } from '../replay/mapVersion.ts';
import { C, OWN, REPLAY_FORMAT, type KeyFrame, type ReplayMeta } from '../replay/format.ts';
import { version } from '../../package.json';
import { Perf, PART } from './Perf.ts';
import { gpuName } from '../ui/PerfPanel.ts';
import { Physics } from './Physics.ts';
import { Player, type PendingInput } from './Player.ts';
import { Weapon, type ShotResult } from './Weapon.ts';
import { Targets } from './Targets.ts';
import { skinStore } from '../net/Skins.ts';
import { modelFilesFor, visualFor, type WeaponVisual } from './WeaponCatalog.ts';

const MAX_PITCH = Math.PI / 2 - 0.01;
/** Warmup: how long the host holds F to start the match. */
const WARMUP_HOLD_MS = 1200;
/** You, to the water (render/Water.ts): everyone else goes by their player id. */
const OWN_FEET = -1000;
/** The map's lamps also light other players and the practice dummies (and whatever they hold). */
const FL_CHARACTERS = { deep: true, clone: [WEAPON_MATERIAL] };
/**
 * Largest shadow box half-size (m). Maps wider than this get a box that follows the camera, so shadow texels stay
 * small (the PCF filter's noise shows up as dither when they are stretched over a whole big map).
 */
const SHADOW_R = 40;
const SUN_DIST = 60;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const MAX_PENDING = 180; // 3 s of unacked inputs before we stop recording
/** Whose keys count in a replay: nobody's (its controls have their own). */
const NO_HANDS: Pick<Input, 'tapped' | 'held' | 'fire' | 'ads'> = { tapped: () => false, held: () => false, fire: false, ads: false };

const NEUTRAL: Omit<MoveInput, 'yaw'> = { forward: 0, right: 0, jump: false, crouch: false, sprint: false, ads: false };

/** Per-match state. Practice = local targets; online = server-authoritative with prediction. */
interface Session {
  kind: 'practice' | 'online';
  physics: Physics;
  player: Player;
  weapon: Weapon;
  targets: Targets | null;
  net: NetSession | null;
  remotes: RemotePlayers | null;
  pending: PendingInput[];
  seq: number;
  /** Online combat state (practice: always alive, 100 HP). */
  alive: boolean;
  hp: number;
  /** `t`: when (performance.now ms). */
  death: { killer: number; at: THREE.Vector3; respawnAt: number; t: number } | null;
  lastKiller: number;
  kills: { t: number }[];
  /** Health per player (room setting; practice 100). */
  maxHp: number;
  /** For "loadout changes apply right away just after spawning" (CS buy time, mirrored on the server). */
  spawnedAt: number;
  firedSinceSpawn: boolean;
}

/** Behind the main menu, always: Saffron at night. */
const MENU_MAP = mapAt(SAFFRON, 'night');
/** World speed during the end-of-match finale. */
const FINALE_SLOWMO = 0.25;
/** How much harder the finale bursts are than a normal death (cube count, speed). */
const FINALE_BURST = 1.9;

/** Loadout changes apply immediately within this window after spawning, if you haven't fired (server: LOADOUT_GRACE_TICKS). */
const LOADOUT_GRACE_MS = 10_000;
const NOTHING_ON: AttachmentSet = {};
/** The Micro Dot's own reticle. */
const RED_DOT: ReticleChoice = { shape: 'dot', color: 'red' }, RED_CHEVRON: ReticleChoice = { shape: 'chevron', color: 'red' };
/**
 * Spectating (docs/design/SPECTATOR.md): the bodycam over the right shoulder of whoever you watch (owner, 2026-12-17:
 * third person, "an angle like bodycam"). Metres behind their eyes / to their right / above; how fast the view follows
 * their aim (1/s).
 */
const SPEC_CAM = { back: 2.1, side: 0.85, up: 0.32, follow: 14 };
/** Muzzle flash light colour. */
const MUZZLE_COLOR = 0xffb867;
const HTML_ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escHtml = (t: string) => t.replace(/[&<>"']/g, (c) => HTML_ESC[c]!);


/**
 * Game shell: renderer, scene, input, HUD, audio live for the whole page;
 * a Session (practice or online) is created per match.
 * Loop: fixed 60 Hz simulation + render every animation frame with interpolation.
 */
/** The match's server quiet this long (ms): CONNECTION LOST goes up. Snapshots come many times a second. */
const NET_QUIET_MS = 2500;
/** …and this long: give up, leave the room, back to the menu. */
const NET_GIVE_UP_MS = 15000;

/** The jolt of your own shot (joltView): how much wider the picture gets and how far it tips (rad) at 1, and how fast it's gone (1/s). */
const JOLT = { wide: 0.014, roll: 0.009, gone: 13 };
/** What a gun's bullet knocks out of a wall, next to a rifle's. */
const IMPACT: Record<string, number> = { longbow: 2, sparrow: 1.4, handcannon: 1.3, sixer: 1.3, service: 0.8, whisper: 0.8, g18: 0.7 };
/** Sound round an edge: stepping this far aside (m) clears the view → it counts as this much of a wall (soundWall). */
const ROUND_EDGE = [[0.5, 0.12], [1.2, 0.25], [2.2, 0.38], [3.6, 0.52], [6, 0.7]] as const;
/** Round two: this far from the sound, this far from you (m), what it counts as. */
const TWO_EDGES = [[1.2, 1.2, 0.5], [2.5, 1.2, 0.62], [1.2, 2.5, 0.62], [2.5, 2.5, 0.75], [5, 1.2, 0.85], [1.2, 5, 0.85]] as const;
const ASIDE = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]] as const;

export class Game implements Stage {
  readonly input: Input;
  readonly renderer: Renderer;
  readonly sfx = new Sfx();
  /** The current map's baked sound map (reverb, loudness of tight spaces): docs/design/ACOUSTICS.md. */
  private acoustics = new Acoustics();
  /** Results-screen music (original 8-bit pieces in audio/MenuMusic.ts): a fanfare or a lament, then a quiet loop. */
  private victoryMusic = new MenuMusic(() => this.sfx.musicOut(), 'victory');
  private defeatMusic = new MenuMusic(() => this.sfx.musicOut(), 'defeat');
  /** How far there is room to step aside: from the sound, then from you (soundWall). */
  private aside = new Float64Array(10);
  private occRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  readonly hud = new Hud();
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(90, 1, 0.05, 400);
  private sky: THREE.Mesh;
  private sun: THREE.DirectionalLight;
  /** Lit lamps of the current map (night): real point lights for players, plus a flat list for lighting the gun. */
  private lamps: { x: number; y: number; z: number; range: number; r: number; g: number; b: number }[] = [];
  private readonly clubTinted = new THREE.Color();
  private readonly vmSky = new THREE.Color();
  private readonly vmGround = new THREE.Color();
  private readonly vmKey = new THREE.Color();
  private readonly vmSkyBase = new THREE.Color();
  private shadowFollow = false;
  private readonly sunDir = new THREE.Vector3();
  private readonly sunX = new THREE.Vector3();
  private readonly sunY = new THREE.Vector3();
  private effects = new Effects();
  /** The current map's baked light, props and sound map are in (setMap). */
  private mapReady: Promise<void> = Promise.resolve();
  /** The gun in your hands is built (selectSlot). */
  private vmReady: Promise<void> = Promise.resolve();
  private viewmodel: Viewmodel;
  private scoped = false;
  /** Loadout slot the player wants (0 = primary, 1 = secondary, 2 = melee). */
  private wantSlot = 0;
  /** Your laser or light is switched on (T). */
  private railOn = true;
  /** Z = toggle aim (trackpad players can't hold right-click). Cleared on weapon switch, death, pause. */
  private aimToggle = false;
  /** Skin texture whose head is on the health bar (redrawn when it changes). */
  private hudHeadTex: THREE.Texture | null = null;
  /** Kill feed / event log / streak banners / killcam card. */
  private announcer!: Announcer;
  /** When each player respawns (performance.now ms), from 'death' messages: team heads' countdowns. */
  private respawnAt = new Map<number, number>();
  private teamHeadsKey = '';
  private teamHeadsSkins = -1;
  /** Per-frame head-state pass (bound once; no closure per frame). */
  private headPass: { s: Session | null; now: number } = { s: null, now: 0 };
  private readonly updateHead = (r: RosterEntry) => {
    const s = this.headPass.s!;
    const net = s.net!;
    const me = r.id === net.myId;
    const dead = me ? !s.alive : (s.remotes?.isDead(r.id) ?? false);
    const mate = r.team === (net.roster.get(net.myId)?.team ?? 0);
    const at = this.respawnAt.get(r.id) ?? 0;
    this.hud.setHeadState(r.id, dead, mate ? (at - this.headPass.now) / 1000 : -1);
  };
  /** This match: who killed you (killer id → times) and whom you killed (victim id → times), for the results tablet. */
  private killedBy = new Map<number, number>();
  private killedWho = new Map<number, number>();
  /** Id of the map being played online (map vote: which card is the current one). */
  private mapId = 'saffron';
  private finaleAt = new THREE.Vector3();
  /** World time scale (1 = normal; the end-of-match finale slows it). */
  private timeScale = 1;
  /**
   * End-of-match finale (owner 2026-12-13): time slows, everybody but the winner explodes one by one (nearest first), then the
   * results tablet. `due` = real-time ms per explosion; `show` = when the tablet comes up.
   */
  private finale: { s: Session; t: number; queue: { id: number; at: number }[]; show: number; data: ResultsData; me: boolean } | null = null;

  private boardT = 0;
  /** Practice session counters (MATCH tab): bullets fired, bullets that hit a dummy, of those in the head. */
  private prac = { shots: 0, hits: 0, heads: 0, t0: 0 };

  /** Practice: what the MATCH tab shows instead of a scoreboard. Null outside practice. */
  practiceInfo(): PracticeInfo | null {
    const s = this.s;
    if (!s || s.kind !== 'practice') return null;
    return {
      map: this.map.name,
      variant: mapVariantId(this.mapId, this.map.time ?? 'day'),
      targets: this.score,
      shots: this.prac.shots,
      hits: this.prac.hits,
      heads: this.prac.heads,
      seconds: (performance.now() - this.prac.t0) / 1000,
      loadout: this.settings.loadout,
    };
  }

  /** Hold Tab over a replay: the scoreboard of that moment. */
  private replayBoard(on: boolean) {
    this.hud.showScoreboard(on);
    const d = on ? this.scoreboard() : null;
    if (d) this.hud.board.update(d);
  }

  /** The live scoreboard (Tab tablet, MATCH tab): everyone's K / D / A, HS %, ping, who's dead. Null outside a match. */
  scoreboard(): BoardData | null {
    const s = this.s;
    const net = s?.net;
    if (!s || !net) return null;
    const m = net.match;
    const rows: BoardRow[] = [];
    const watching: string[] = [];
    for (const r of net.roster.values()) {
      if (r.spec) {
        watching.push(r.name); // spectators: a line under the table, not a row in it
        continue;
      }
      rows.push({
        id: r.id, name: r.name, team: r.team, kills: r.kills, deaths: r.deaths, assists: r.assists, hs: r.hs ?? 0,
        head: headUrl(skinStore.look(r.id).tex), bot: r.bot,
        dead: r.id === net.myId ? !s.alive : (s.remotes?.isDead(r.id) ?? false),
        ping: r.id === net.myId ? Math.round(net.pingMs) : (net.pings.get(r.id) ?? -1),
        ready: m?.warmup === 1 && !r.bot && !!m.ready?.includes(r.id),
      });
    }
    const secs = Math.ceil(net.remaining);
    return {
      map: this.map.name,
      myId: net.myId,
      clock: m?.phase === 'results' ? 'END' : m?.warmup ? 'WARMUP' : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`,
      goal: m ? `FIRST TO ${m.killLimit}` : '',
      rows,
      cheats: m?.cheats ? (m.cheatsHost ? 'host' : 'all') : undefined,
      watching,
    };
  }

  /** The warmup card (Hud.setWarmup), or null once the match proper is on. */
  private warmupCard(s: Session): WarmupCard | null {
    const net = s.net;
    const m = net?.match;
    if (!net || !m?.warmup || m.phase !== 'playing') return null;
    const secs = Math.ceil(net.remaining);
    if (m.warmup === 2) return { countdown: secs, left: 0, ready: 0, players: 0, me: false, host: false, hold: 0 };
    let players = 0;
    for (const r of net.roster.values()) if (!r.bot && !r.spec) players++;
    const ready = m.ready ?? [];
    return {
      countdown: 0,
      left: secs,
      ready: ready.length,
      players,
      me: ready.includes(net.myId),
      host: net.isHost && !net.roster.get(net.myId)?.spec,
      hold: this.warmHoldAt ? Math.min(1, (performance.now() - this.warmHoldAt) / WARMUP_HOLD_MS) : 0,
    };
  }

  /** Results screen up (between matches)? main.ts frees the mouse for it and keeps the Esc tablet away. */
  get inResults(): boolean {
    return this.matchPhase === 'results';
  }
  /** Called when the results phase starts (true) / the next match starts (false). */
  onResultsPhase: (on: boolean) => void = () => {};
  /** You're a spectator now, or not any more (main.ts: a watcher keeps their mouse). */
  onWatching: (on: boolean) => void = () => {};
  /** The map vote moved the room: main.ts rejoins the same code on the new map. */
  onMigrate: (m: MigrateMsg & { wasHost: boolean; spec?: boolean }) => void = () => {};
  /** Killcam numbers from the server, waiting for the 'death' that follows. */
  private killcamNums: KillcamMsg | null = null;
  private aimToggleSlot = -1;
  /** Previous slot, for Q (last weapon). */
  private lastSlot = SLOT.melee as number;
  private tmpFwd = new THREE.Vector3();
  private tmpUp = new THREE.Vector3();
  private lastPredictedHit = 0;
  private matchPhase: MatchMsg['phase'] | null = null;
  /** The last match message's warmup state (1 warming up, 2 counting down, 0 the match proper). */
  private matchWarmup = 0;
  /** Warmup, host: when F went down (held long enough, it starts the match). 0 = not holding. */
  private warmHoldAt = 0;
  private killcamYaw = 0;
  private killcamPitch = 0;
  /** Spectating: the player followed (0 = nobody), the one the server was told about, the bodycam's smoothed aim. */
  private specId = 0;
  private specSent = -1;
  private specOn = false;
  /** Jump straight to the target's aim (just switched) instead of turning to it. */
  private specSnap = true;
  private specYaw = 0;
  private specPitch = 0;
  /** Seconds until the next look for someone to watch, while there's nobody. */
  private specRetry = 0;
  private specPose = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, crouched: false };
  private specRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  private specIds: number[] = [];
  /** First person (owner, 2026-12-17: through their eyes, with their gun, ammo and health) or the bodycam; Space. */
  private specFp = true;
  private specSentFp = false;
  /** First person: the watched player's states (60 Hz, 'specst'), drawn on the same clock as everyone else. */
  private specBuf: SpecStateMsg[] = [];
  /**
   * Their own clock (SpecStateMsg's seq) against the server's ticks, smoothed: their states are drawn by seq, so inputs
   * that reached the server in a burst come out evenly again. NaN = not known yet.
   */
  private specSeqOff = NaN;
  /** ...its envelope: their states that reached the server soonest (jumps up, eases down); specSeqOff follows it gently. */
  private specSeqEnv = NaN;
  /** The state being shown this frame (for the gun's sway). */
  private specCur: SpecStateMsg | null = null;
  /** Their weapon, mirrored from those states: the HUD and the gun on screen read it exactly like your own. */
  private specMirror: Weapon | null = null;
  /** While watching in first person: your own weapon and slot, put back afterwards. */
  private specOwn: { weapon: Weapon; wantSlot: number } | null = null;
  private specKitKey = '';
  private specSwing = false;
  private specHp = -1;
  private specCrouch = 0;
  /** The watched player's slot last put on screen (-1: none yet). */
  private specSlot = -1;
  /** This frame's interpolated view of the watched player. */
  private specView = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, ads: 0, punchPitch: 0, punchYaw: 0 };
  /** Saffron by day until a match picks a map: it is also the scene behind the main menu on boot. */
  private map: MapDef = SAFFRON; // replaced by MENU_MAP at the end of the constructor
  private readonly tmpLight = new THREE.Color();
  private readonly tmpLight2 = new THREE.Color();
  private vmLifted = false;
  private hemi: THREE.HemisphereLight | null = null;
  private s: Session | null = null;

  private acc = 0;
  private lastTime = performance.now();
  private paused = true;
  private score = 0;
  private stepDist = 0;
  private landDip = 0;
  private camRoll = 0;
  /** Explosion screen shake (radians of jitter), decays quickly. */
  private shake = 0;
  private boomPos = new THREE.Vector3();
  private punch = 0;
  /**
   * Your own shot, felt (docs/design/COMBAT_FEEL.md → Punch): the picture jolts wider and tips a hair to one side, and
   * is back in two tenths of a second. Never your aim: the middle of the screen stays where it is.
   */
  private jolt = 0;
  private joltSide = 1;
  /** Rounds through the barrel lately, and until the next bit of smoke off it (s). */
  private barrel = 0;
  private smokeIn = 0;
  /** Cubes of smoke the shot of this tick puts at the muzzle. */
  private smokeN = 0;
  /** The sights are on their way up (or there): what the last sound of them was. */
  private sightsUp = false;
  private adsWas = 0;
  private push = new THREE.Vector3();
  private fovCurrent = 90;
  private showStats = false;
  private menuOrbit = 0;
  /** Frame timing for the F3 panel. */
  readonly perf: Perf;
  /** How far the server's last answer moved you (m). */
  private lastErr = 0;
  private gpuName = '';
  /** Traffic counters when the panel last read them, and when (ms). */
  private netSeen = { t: 0, in: 0, out: 0, msgs: 0, snaps: 0 };
  private tmpEye = new THREE.Vector3();

  /** DEV: tuning overrides changed (server broadcast or reset on leave), for the F4 panel. */
  onTuning: (overrides: Record<string, number>) => void = () => {};
  /** Your look for the first-person arms (set by main.ts; returns the same object until something changes). */
  armsLook: () => { tex: THREE.Texture; slim: boolean } | null = () => null;

  private netWatch = 0;
  private netLostEl: HTMLElement | null = null;

  /**
   * The match's connection watchdog (owner, 2026-12-19: a dead connection left the game half there, frozen players
   * and missing pieces). The server talks many times a second; quiet for NET_QUIET_MS (or the socket dropped while the
   * SDK tries to get back in) puts CONNECTION LOST over the game, and NET_GIVE_UP_MS of it leaves the room, back to
   * the menu with a line saying why.
   */
  private watchConnection(s: Session, net: NetSession) {
    window.clearInterval(this.netWatch);
    this.netWatch = window.setInterval(() => {
      if (this.s !== s || net.closed) return this.netLost(null);
      const quiet = net.silentMs;
      if (!net.dropped && quiet < NET_QUIET_MS) return this.netLost(null);
      if (quiet >= NET_GIVE_UP_MS && !document.hidden) {
        void this.leave(); // (leaves the room too, which stops the SDK's retries)
        this.onDisconnected('Lost the connection to the game server.');
        return;
      }
      this.netLost(Math.max(0, Math.ceil((NET_GIVE_UP_MS - quiet) / 1000)));
    }, 250);
  }

  /** CONNECTION LOST over the game, with the seconds until it gives up; null hides it (and stops the watchdog). */
  private netLost(secs: number | null) {
    if (secs === null) {
      if (!this.s) window.clearInterval(this.netWatch);
      if (this.netLostEl) this.netLostEl.hidden = true;
      return;
    }
    let el = this.netLostEl;
    if (!el) {
      el = this.netLostEl = document.createElement('div');
      el.id = 'net-lost';
      el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="bars" d="M4 20v-3M9 20v-7M14 20v-3"/><path class="x" d="M15 5l6 6M21 5l-6 6"/></svg><b>CONNECTION LOST<i>.</i><i>.</i><i>.</i></b><span></span>`;
      document.body.append(el);
    }
    el.hidden = false;
    const line = `Reconnecting. Returning to the menu in ${secs}s`;
    const span = el.querySelector('span')!;
    if (span.textContent !== line) span.textContent = line;
  }

  /** Called when an online session ends unexpectedly (server closed / kicked). */
  onDisconnected: (reason: string) => void = () => {};

  constructor(
    canvas: HTMLCanvasElement,
    public settings: Settings,
  ) {
    this.input = new Input(canvas);
    this.renderer = new Renderer(canvas);
    this.perf = new Perf(this.renderer);
    const map = this.map;
    this.hud.minimap?.setMap(map);

    this.scene.fog = new THREE.Fog(map.fog.color, map.fog.near, map.fog.far);
    this.sky = createSky(map);
    this.scene.add(this.sky);
    this.scene.add(new THREE.HemisphereLight(map.ambient.sky, map.ambient.ground, map.ambient.intensity * (map.playerLight ?? 1)));
    const sunDir = new THREE.Vector3(...map.sun.dir).normalize();
    this.sun = new THREE.DirectionalLight(map.sun.color, map.sun.intensity);
    this.sun.position.copy(sunDir).multiplyScalar(60);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    const r = this.fitShadowBox(map);
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 1; sc.far = 160;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target);
    this.renderer.onShadowConfig = (_on, size) => {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    };

    this.sfx.envAt = (x, y, z, out) => this.acoustics.sample(x, y, z, out);
    this.sfx.wallAt = (x, y, z) => this.soundWall(x, y, z);
    this.sfx.duckMusic = (k, secs) => this.clubMusic?.duck(k, secs);
    this.sfx.musicNoise = (x, y, z) => this.clubMusic?.noiseAt(x, y, z) ?? 0;
    this.sfx.musicPower = () => this.clubMusic?.on ?? 0;
    this.scene.add(this.effects.group, this.rails.beams.group);
    this.viewmodel = new Viewmodel(sunDir);
    this.viewmodel.onCue = (weapon, kind, gain, within) => this.sfx.handling(weapon, kind, gain, within);
    this.viewmodel.onHush = () => this.sfx.hushHands();
    this.vmReady = this.viewmodel.setWeapon(visualFor('longbow'));
    this.scene.add(this.camera);
    // The menu backdrop. setMap builds its meshes, lamps and acoustics.
    this.setMap(MENU_MAP);

    this.applySettings(settings);
    window.addEventListener('resize', () => this.onResize());
    this.onResize();
  }

  get inMatch() {
    return this.s !== null;
  }

  /** The field of view here (degrees, top to bottom): your own, or One Tap's if that's wider. Not through a scope. */
  private get viewFov() {
    return Math.max(this.settings.fov, ONETAP.fov);
  }

  get session(): NetSession | null {
    return this.s?.net ?? null;
  }

  applySettings(s: Settings) {
    this.settings = s;
    this.input.setBinds(s.binds);
    this.renderer.setQuality(s.quality);
    setWaterQuality(s.quality !== 'low');
    this.sfx.setVolume(s.volume);
    this.victoryMusic.setVolume(s.musicVolume);
    this.defeatMusic.setVolume(s.musicVolume);
    this.setStats(s.showStats);
  }

  /** Shadow box half-size for a map, and whether it has to follow the camera. Resets the sun to the map centre. */
  private fitShadowBox(map: MapDef): number {
    this.sun.castShadow = !map.lightmap; // baked maps carry their shadows in the lightmap
    const whole = Math.max(...map.size) * 0.62;
    this.shadowFollow = whole > SHADOW_R;
    this.sunDir.set(...map.sun.dir).normalize();
    this.sunX.crossVectors(WORLD_UP, this.sunDir).normalize();
    this.sunY.crossVectors(this.sunDir, this.sunX);
    this.sun.target.position.set(0, 0, 0);
    this.sun.position.copy(this.sunDir).multiplyScalar(SUN_DIST);
    return Math.min(whole, SHADOW_R);
  }

  /** Big maps: centre the shadow box on the camera, moving in whole shadow texels so shadow edges don't crawl. */
  private followShadow() {
    if (!this.shadowFollow) return;
    const texel = (SHADOW_R * 2) / this.sun.shadow.mapSize.x;
    const c = this.camera.position;
    const u = Math.round(c.dot(this.sunX) / texel) * texel;
    const v = Math.round(c.dot(this.sunY) / texel) * texel;
    const t = this.sun.target.position;
    t.copy(this.sunX).multiplyScalar(u).addScaledVector(this.sunY, v);
    this.sun.position.copy(t).addScaledVector(this.sunDir, SUN_DIST);
  }


  /** Swap the world (meshes, sky, light, fog) for another map. Only between sessions. */
  private setMap(map: MapDef) {
    if (map === this.map) return;
    this.map = map;
    this.hud.minimap?.setMap(map);
    const fog = this.scene.fog as THREE.Fog;
    fog.color.setHex(map.fog.color);
    fog.near = map.fog.near;
    fog.far = map.fog.far;
    this.scene.remove(this.sky);
    this.sky.geometry.dispose();
    (this.sky.material as THREE.Material).dispose();
    this.sky = createSky(map);
    this.scene.add(this.sky);
    for (const c of this.scene.children) {
      if (c instanceof THREE.HemisphereLight) {
        c.color.setHex(map.ambient.sky);
        c.groundColor.setHex(map.ambient.ground);
        c.intensity = map.ambient.intensity * (map.playerLight ?? 1);
      }
    }
    this.sun.color.setHex(map.sun.color);
    this.sun.intensity = map.sun.intensity;
    this.sun.position.set(...map.sun.dir).normalize().multiplyScalar(60);
    const sc = this.sun.shadow.camera;
    const r = this.fitShadowBox(map);
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r;
    sc.updateProjectionMatrix();
    const old = this.scene.getObjectByName('map');
    if (old) {
      this.scene.remove(old);
      old.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose(); // textures are cached and shared
        }
      });
    }
    this.clubMusic?.dispose();
    this.clubMusic = null;
    this.clubDj = null;
    if (map.club) {
      const id = MAPS.find((m) => m.def.name === map.name)!.id;
      this.clubMusic = new ClubMusic(id, mapById(id).def, () => this.sfx.musicRoom(), (x, y, z) => this.soundOccluded(x, y, z));
    } else clubOff();
    const mapRoot = enableShotLights(buildMapMeshes(map, this.renderer.maxAnisotropy), { club: !!map.club, water: !!map.water });
    this.scene.add(mapRoot);
    onSplash((x, y, z, kind, size, who) => this.sfx.splash(x, y, z, kind, size, who === OWN_FEET));
    this.sfx.waterMap(!!map.water);
    this.setupLamps(map);
    this.mapReady = Promise.all([mapRoot.ready, this.loadAcoustics(map)]).then(() => {});
    pointLights.clear();
  }

  /**
   * The map's lamps are baked into its lightmap (none is a live light: owner, 2026-12-18). The gun in your hands has
   * its own little light rig, set from the map's time of day; `lightViewmodel` warms it near a lamp (CPU only).
   */
  private setupLamps(map: MapDef) {
    this.lamps = [];
    const c = new THREE.Color();
    // (No THREE.PointLight per lamp any more, owner 2026-12-18: every fixed lamp is baked, none is a live light; the
    // gun in your hands still warms up near one: `lamps`, a few distance checks on the CPU, not a light.)
    for (const l of map.lampsOn ? (map.lights ?? []) : []) {
      if (l.bakedOnly) continue; // (the lightmap only)
      c.setHex(l.color).multiplyScalar(l.intensity);
      this.lamps.push({ x: l.p[0], y: l.p[1], z: l.p[2], range: l.range, r: c.r, g: c.g, b: c.b });
    }
    // White = the gun's usual daylight; a night map's dim blue moon scales it right down.
    this.vmSkyBase.setHex(map.ambient.sky).multiplyScalar(map.ambient.intensity / 1.35);
    this.vmGround.setHex(map.ambient.ground).multiplyScalar(map.ambient.intensity / 1.35);
    this.vmKey.setHex(map.sun.color).multiplyScalar(map.sun.intensity / 2.3);
    this.viewmodel.setLight(this.vmSkyBase, this.vmGround, this.vmKey);
  }

  /** Night: warm the gun up as you walk under a lamp. A handful of distance checks, no allocations. */
  private lightViewmodel() {
    this.hemi ??= this.scene.children.find((c): c is THREE.HemisphereLight => c instanceof THREE.HemisphereLight) ?? null;
    const dim = clubDim(); // (a club's blackout: the people in it go dark too, and your gun)
    if (this.hemi) this.hemi.intensity = this.map.ambient.intensity * (this.map.playerLight ?? 1) * dim;
    if (this.map.club) this.sun.intensity = this.map.sun.intensity * dim;
    // Point lights: flashes (shots) light it as before; steady ones only a little (owner, 2026-12-19). The gun's own night
    // light is very low (~0.1), and a steady light near you lifted it up to 0.4 while most of what you see, further
    // off, isn't lit by it at all.
    const cp = this.camera.position;
    const pf = pointLights.lightAt(cp.x, cp.y, cp.z, this.tmpLight, 'flash');
    const pfk = Math.min(0.4, Math.max(pf.r, pf.g, pf.b) * 0.35);
    const fr = pf.r, fg = pf.g, fb = pf.b, fpk = Math.max(fr, fg, fb);
    const pst = pointLights.lightAt(cp.x, cp.y, cp.z, this.tmpLight, 'steady');
    const psk = Math.min(0.1, Math.max(pst.r, pst.g, pst.b) * 0.08);
    const spk = Math.max(pst.r, pst.g, pst.b);
    const pl = this.tmpLight2.setRGB(
      (fpk > 0 ? (fr / fpk) * pfk : 0) + (spk > 0 ? (pst.r / spk) * psk : 0),
      (fpk > 0 ? (fg / fpk) * pfk : 0) + (spk > 0 ? (pst.g / spk) * psk : 0),
      (fpk > 0 ? (fb / fpk) * pfk : 0) + (spk > 0 ? (pst.b / spk) * psk : 0),
    );
    const pk = Math.max(pl.r, pl.g, pl.b);
    if (!this.lamps.length && pk < 0.01 && dim > 0.995) {
      // (Nothing lighting it: back to its plain rig once, not left at the last flash's light.)
      if (this.vmLifted) { this.vmLifted = false; this.viewmodel.setLight(this.vmSkyBase, this.vmGround, this.vmKey); }
      return;
    }
    this.vmLifted = true;
    const p = this.camera.position;
    let r = 0, g = 0, b = 0;
    for (const l of this.lamps) {
      const d2 = (l.x - p.x) ** 2 + (l.y - p.y) ** 2 + (l.z - p.z) ** 2;
      if (d2 >= l.range * l.range) continue;
      const win = 1 - d2 / (l.range * l.range);
      const k = (win * win) / (1 + 0.25 * d2);
      r += l.r * k; g += l.g * k; b += l.b * k;
    }
    const peak = Math.max(r, g, b);
    if (peak > 0.9) {
      const cap = 0.9 / peak;
      r *= cap; g *= cap; b *= cap;
    }
    const ps = pk > 0 ? 1 : 0; // (pl is already the lift)
    const tint = clubTint(p.x, p.z, this.clubTinted).multiplyScalar(dim);
    this.vmSky.setRGB(this.vmSkyBase.r * tint.r + r + pl.r * ps, this.vmSkyBase.g * tint.g + g + pl.g * ps, this.vmSkyBase.b * tint.b + b + pl.b * ps);
    this.viewmodel.setLight(this.vmSky, this.tmpLight.copy(this.vmGround).multiply(tint), this.tmpLight2.copy(this.vmKey).multiply(tint));
  }

  // ---------------------------------------------------------------- sessions

  async startPractice(mapId?: string, time?: string, progress?: Progress) {
    await this.leave();
    this.behindTablet();
    this.setMap(oneTapMap(mapAt(mapById(mapId).def, time)));
    const physics = await this.loadWorld(progress);
    const player = new Player(physics);
    const sp = this.map.spawns[0]!;
    player.spawn(...sp.p, THREE.MathUtils.degToRad(sp.yaw));
    const targets = new Targets(physics, this.map.targets);
    this.scene.add(enableShotLights(targets.group, { ...FL_CHARACTERS, club: !!this.map.club, water: !!this.map.water }));
    physics.step();
    const weapon = new Weapon(physics);
    weapon.setLoadout(this.settings.loadout, this.chosen(this.settings.loadout));
    this.s = { kind: 'practice', physics, player, weapon, targets, net: null, remotes: null, pending: [], seq: 0, alive: true, hp: COMBAT.maxHp, death: null, lastKiller: 0, kills: [], maxHp: COMBAT.maxHp, spawnedAt: performance.now(), firedSinceSpawn: false };
    this.score = 0;
    this.mapId = mapById(mapId).id;
    this.prac.shots = this.prac.hits = this.prac.heads = 0;
    this.prac.t0 = performance.now();
    this.hud.setMode('practice');
    this.wantSlot = SLOT.primary;
    this.selectSlot(SLOT.primary, true);
    this.hud.setScore(0);
    this.hud.setHealth(COMBAT.maxHp, COMBAT.maxHp);
    await this.settle(progress);
  }


  async startOnline(net: NetSession, progress?: Progress) {
    await this.leave();
    const welcome = await net.welcome;
    this.mapId = mapById(welcome.map).id;
    this.behindTablet();
    this.setMap(oneTapMap(mapAt(mapById(welcome.map).def, welcome.time)));
    this.clubMusic?.expect(net.match?.music);
    const physics = await this.loadWorld(progress);
    const player = new Player(physics);
    const remotes = new RemotePlayers();
    this.scene.add(enableShotLights(remotes.group, { ...FL_CHARACTERS, club: !!this.map.club, water: !!this.map.water }));
    remotes.myId = welcome.id;
    player.spawn(welcome.spawn.x, welcome.spawn.y, welcome.spawn.z, welcome.spawn.yaw);
    const weapon = new Weapon(physics);
    weapon.setLoadout(welcome.spawn.loadout, welcome.spawn.mods);
    const maxHp = welcome.spawn.maxHp;
    const s: Session = { kind: 'online', physics, player, weapon, targets: null, net, remotes, pending: [], seq: 0, alive: true, hp: maxHp, death: null, lastKiller: 0, kills: [], maxHp, spawnedAt: performance.now(), firedSinceSpawn: false };
    this.s = s;
    this.hud.setHealth(maxHp, maxHp);
    const nameOf = (id: number) => net.roster.get(id)?.name ?? (id === 0 ? 'the void' : `Player ${id}`);

    net.onSnapshot = (snap: SnapshotMsg) => remotes.onSnapshot(snap, net.roster);
    net.onKillcam = (k: KillcamMsg) => (this.killcamNums = k);
    net.onVotes = (tally) => this.hud.results.setVotes(tally, net.myId);
    net.onMigrate = (m) => {
      this.hud.results.setMoving(m.name);
      this.onMigrate(m);
    };
    this.hud.results.onVote = (id) => net.sendVote(id);
    net.onCheat = (f) => {
      this.cheat = { ...noCheats(), ...f };
      this.applyCheats(s);
    };
    net.onCmdRes = ([ok, text]) => this.sysLine(ok === 1, text);
    net.onCmdLog = ([id, text]) => {
      const name = net.roster.get(id)?.name ?? 'Someone';
      this.hud.event(`<b>${escHtml(name)}</b><span class="ev-cmd">${escHtml(text)}</span>`, 8000);
    };
    net.onChat = ([id, text]) => {
      this.announcer.chat(id, text, net.roster, net.myId);
      this.sfx.chat();
    };
    this.announcer ??= new Announcer(this.hud, this.sfx);
    this.announcer.reset();
    net.onRoster = () => {
      this.announcer.onRoster(net.roster, net.myId);
      remotes.myTeam = this.viewTeam(s);
      remotes.onRoster(net.roster);
      this.teamHeadsKey = ''; // line-up changed: rebuild the heads beside the score
    };
    net.onAck = ([seq, state, hp]: AckMsg) => {
      while (s.pending.length && s.pending[0]!.seq <= seq) s.pending.shift();
      this.lastErr = player.reconcile(state, s.pending);
      if (s.alive) {
        s.hp = hp;
        this.hud.setHealth(hp, s.maxHp);
      }
    };
    net.onShot = (id: number, shot: ShotMsg) => this.remoteShot(id, shot);
    net.onHit = ([, , head]: HitMsg) => {
      // Server-confirmed hit: show the marker only if prediction didn't already.
      if (performance.now() - this.lastPredictedHit > 150) {
        this.hud.hit(head === 1);
        this.sfx.hit(head === 1);
      }
    };
    net.onDamage = ([, , ax, az, hpAfter]: DamageMsg) => {
      s.hp = hpAfter;
      this.hud.setHealth(hpAfter, s.maxHp);
      const f = player.feet;
      const attackerYaw = Math.atan2(-(ax - f.x), -(az - f.z));
      let rel = attackerYaw - player.yaw;
      rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      this.hud.damageFrom(-rel); // + = to the right on screen
      this.sfx.land(5);
    };
    net.onDeath = (m: DeathMsg) => this.onDeath(s, m);
    net.onMatch = (m: MatchMsg) => this.onMatch(s, m, nameOf);
    net.onNotice = (text: string) => {
      // Their own stack, apart from the kill toasts (owner, 2026-12-20: a kill used to wipe them, and 0.7 s was too
      // short to read). Your own little bits of feedback: short and small. Everything else: up long enough to read,
      // longer the longer it is.
      const mine = /game is full|watching|nobody else playing/i.test(text);
      const ms = mine ? 2000 : Math.min(7000, Math.max(4000, 2500 + text.length * 50));
      this.hud.notice(text.toUpperCase(), ms, mine);
    };
    net.onTune = (o) => {
      applyTuning(o); // same values as the server → prediction stays exact
      this.onTuning(o);
    };
    net.onSpawn = (m: SpawnMsg) => {
      this.specOff(s); // (first, so your own weapon is back in s.weapon before it's reset)
      player.spawn(m.x, m.y, m.z, m.yaw);
      this.viewmodel.blood.clear();
      s.alive = true;
      s.death = null;
      s.maxHp = m.maxHp;
      s.hp = m.maxHp;
      s.spawnedAt = performance.now();
      s.firedSinceSpawn = false;
      s.weapon.setLoadout(m.loadout, m.mods);
      this.selectSlot(this.wantSlot, true);
      this.hud.setHealth(m.maxHp, m.maxHp);
      this.hud.hideDeathCard();
      remotes.setHighlight(0);
      this.viewmodel.setHidden(false);
    };
    net.deferMs = () => remotes.extraDelayMs; // watching: shots, deaths wait for the bodies drawn
    net.onSpecState = (m) => {
      if (m[1] !== this.specId) return;
      const b = this.specBuf, last = b[b.length - 1], seq = m[17], d = seq - m[0];
      // (a big change: a new player, or inputs the server threw away; start the clock again)
      if (!(Math.abs(d - this.specSeqEnv) < 30)) this.specSeqOff = this.specSeqEnv = d;
      else {
        // The ones processed soonest set the clock; late ones just wait in the buffer (the watcher delay covers them).
        this.specSeqEnv = d > this.specSeqEnv ? d : this.specSeqEnv + (d - this.specSeqEnv) * 0.02;
        // Following it at most a tenth of a tick per state: at worst 10% faster or slower for a moment, never a jump.
        this.specSeqOff += Math.max(-0.1, Math.min(0.1, this.specSeqEnv - this.specSeqOff));
      }
      remotes.noteArrival(seq - this.specSeqOff);
      if (last && seq <= last[17]) {
        if (seq === last[17]) b[b.length - 1] = m; // no input this tick: same place, newer health / ammo
        return;
      }
      b.push(m);
      if (b.length > 60) b.shift();
    };
    net.onSpecHit = ([, , head]) => {
      if (!this.specOwn) return;
      this.hud.hit(head === 1);
      this.sfx.hit(head === 1);
    };
    net.onSpecDmg = ([, , ax, az, hpAfter]) => {
      if (!this.specOwn) return;
      const v = this.specView;
      this.specHp = hpAfter;
      this.hud.setHealth(hpAfter, s.maxHp);
      let rel = Math.atan2(-(ax - v.x), -(az - v.z)) - v.yaw;
      rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      this.hud.damageFrom(-rel);
    };
    net.onSpec = (on) => {
      if (on) {
        // Watching (docs/design/SPECTATOR.md): out of the game at once, no death card; the bodycam takes over.
        s.alive = false;
        s.hp = 0;
        s.death = null;
        this.hud.hideDeathCard();
        this.hud.flashToast('SPECTATING');
      } else this.hud.flashToast('JOINING THE GAME');
      this.onWatching(on);
    };
    let rearmed = false; // (other guns, and the 'mods' that come right behind them aren't here yet)
    net.onLoadout = (ids: LoadoutIds) => {
      // The server swapped our weapons right away (just spawned, not fired yet, or /give).
      const before = [...s.weapon.loadoutIds];
      s.weapon.setLoadout(ids, this.replay ? undefined : this.chosen(ids));
      rearmed = true;
      let slot = this.wantSlot;
      if (performance.now() - this.giveAt < 3000) {
        // /give: the new gun straight into your hands.
        this.giveAt = 0;
        for (let i = 0; i < 2; i++) if (ids[i] !== before[i]) slot = i;
        this.applyCheats(s);
      } else this.hud.flashToast('LOADOUT UPDATED');
      this.selectSlot(slot, true);
    };
    net.onMods = (mods) => {
      const own = this.specOwn?.weapon ?? s.weapon, before = own.st;
      const suppressed = !!before.suppressed[own.slot], rail = before.rail[own.slot] ?? '';
      own.setMods(mods);
      if (own === s.weapon) {
        if (rearmed) this.viewmodel.setParts(this.partsIn(s, this.wantSlot)); // (they came with the guns: nothing was screwed on)
        else this.partsChanged(s, suppressed, rail);
        rearmed = false;
      }
      this.onLoadoutChanged();
    };
    net.onClosed = (code: number) => {
      if (this.s === s) {
        void this.leave();
        if (!net.migrating) this.onDisconnected(code === 1000 ? '' : code === KICKED_CODE ? 'The host removed you from the game.' : code === 4003 ? "Lost the connection to the game and couldn't get back in." : `Disconnected from server (code ${code}).`);
      }
    };
    if (!this.replay) {
      net.tap = (type, m) => this.rec?.message(type, m);
      this.watchConnection(s, net);
    }
    this.hud.setMode('online');
    this.selectSlot(this.wantSlot, true);
    this.hud.setRoom(net.roomName, net.code);
    // The first roster can arrive before these handlers exist: apply it now (names and heads).
    net.onRoster();
    if (net.spectating) net.onSpec(true); // (joined as a spectator: 'spec' came with the welcome)
    if (net.match) this.onMatch(s, net.match, nameOf);
    await this.settle(progress);
  }

  // ---------------------------------------------------------------- loading (docs/design/LOADING.md)

  /** Fetches the match's guns (anyone can carry anything), and gets every one ready for your hands: picking one up then builds nothing. */
  private async loadGuns() {
    await preloadWeaponFiles(Object.keys(WEAPONS).flatMap((id) => modelFilesFor(id)));
    await prepareGuns(Object.values(WEAPONS).filter((w) => w.kind === 'gun').map((w) => visualFor(w.id)));
  }

  /**
   * Downloads a match's files before joining it (main.ts, while the loading tablet is up): the map's baked light,
   * props and sound map, and the guns. Building later is then instant.
   */
  matchJobs(pick: { map: string; time?: string }): Job[] {
    const entry = mapById(pick.map), def = mapAt(entry.def, pick.time);
    return [
      { label: 'Loading the map', weight: 4, run: () => Promise.all([preloadMapAssets(def), preloadAcoustics(entry.id), preloadClub(entry.id, def), preloadWading(def)]) },
      { label: 'Loading the guns', weight: 2, run: () => Promise.all([this.loadGuns(), this.sfx.gunsReady()]) },
      { label: 'Warming up physics', weight: 1, run: () => initPhysics() },
    ];
  }


  /** Waits (with the tablet's bar) for the map just set to be complete, then builds its physics. */
  private async loadWorld(progress: Progress | undefined): Promise<Physics> {
    const jobs: Job[] = [
      { label: 'Building the map', weight: 4, run: () => this.mapReady },
      { label: 'Loading the guns', weight: 2, run: () => Promise.all([this.loadGuns(), this.sfx.gunsReady()]) },
    ];
    await runJobs(jobs, (f, label) => progress?.(f * 0.85, label), 25_000);
    progress?.(0.88, 'Building the world');
    return Physics.create(this.map);
  }

  /** Last step of a start: your gun is in your hands and every shader is compiled (no hitch on the first frames). */
  private async settle(progress?: Progress) {
    progress?.(0.92, 'Almost there');
    await runJobs([{ label: 'Almost there', weight: 1, run: () => this.vmReady }], undefined, 5000);
    await this.compileScene();
    this.drawFrom = 0;
    progress?.(1);
  }

  /** The world isn't drawn before this moment (performance.now). */
  private drawFrom = 0;
  /**
   * A new map is being built behind the loading tablet: until it is complete (or 8 s are over, whatever happened) nothing is drawn.
   * Drawing it half built made the browser build one shader after the other and wait for each; `compileScene` has them built side by side.
   */
  private behindTablet() {
    this.drawFrom = performance.now() + 8000;
  }

  /** Builds every shader and draws everything once now, not on the first frame that needs it (render/Warm.ts). */
  async compileScene() {
    const gl = this.renderer.gl, vm = this.viewmodel;
    try {
      await buildShaders(gl, { scene: this.scene, camera: this.camera }, { scene: vm.scene, camera: vm.camera });
      drawOnce(gl, [this.scene, vm.scene], () => {
        warmWater(gl, this.scene, this.camera);
        gl.render(this.scene, this.camera);
        gl.render(vm.scene, vm.camera);
      });
    } catch (e) {
      console.warn('[load] warm-up failed, shaders are built when first drawn', e);
    }
  }

  /** The menu backdrop is complete (map, its light and sound, the gun) and compiled: the boot loading tablet waits for this. */
  async menuReady(): Promise<void> {
    await Promise.all([this.mapReady, this.vmReady.catch(() => {})]);
    await this.compileScene();
  }

  private losRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  private losDir = new THREE.Vector3();
  private losSession: Session | null = null;
  private losFn: ((from: THREE.Vector3, to: THREE.Vector3) => boolean) | null = null;

  private wadeDt = 0;
  private wadeOne = (id: number, at: THREE.Vector3) => wade(id, at.x, at.y, at.z, this.wadeDt);
  /** The map's club music, if it's a club (setMap). */
  private clubMusic: ClubMusic | null = null;
  /** Practice: your own DJ (online it's the server's: `MatchMsg.music`). */
  private clubDj: ClubDj | null = null;
  /** Which songs have played in practice. */
  private readonly clubHeard: string[] = [];
  private clubStep = 0;

  /**
   * A club's music and light show. The music is part of the map: the menu's music slider leaves it alone (owner), only the
   * master volume counts. Both follow the server's plan and its clock, so everyone hears and sees the same beat. In
   * practice the plan and the clock are your own: song after song, no blackout. (To see one: `blockops.clubBlackout()`.)
   */
  private updateClubNight(s: Session | null, at: THREE.Vector3, dt: number) {
    const music = this.clubMusic;
    if (!music) return;
    let clock = performance.now() / 1000, plan = s?.net?.match?.music;
    if (plan) clock = s!.remotes?.serverSeconds || clock;
    else {
      if (!this.clubDj) (this.clubDj = new ClubDj(this.map.club!.set, Math.random, this.clubHeard)).begin(clock);
      if (clock > this.clubStep) {
        this.clubStep = clock + 1;
        this.clubDj.step(clock, 0, Infinity, Infinity);
      }
      plan = this.clubDj.plan;
    }
    const slow = !!this.replay && this.replay.speed !== 1; // (a song can't be played at another speed)
    music.update(at.x, at.y, at.z, s && !slow ? plan : null, clock, s?.net?.match?.phase === 'results');
    updateClub(music.now(plan, clock), plan.dark, dt);
  }

  /** The sound map for this map (one per map: the same at every time of day). */
  private loadAcoustics(map: MapDef): Promise<void> {
    const entry = MAPS.find((m) => m.def.name === map.name);
    return entry ? this.acoustics.load(entry.id, entry.def) : Promise.resolve();
  }

  /** Is there map geometry between the camera and (x, y, z)? One ray. */
  private soundOccluded(x: number, y: number, z: number): boolean {
    const c = this.camera.position, len = Math.hypot(x - c.x, y - c.y, z - c.z);
    return len >= 0.5 && this.soundFree(c.x, c.y, c.z, x - c.x, y - c.y, z - c.z, len - 0.3) < len - 0.3;
  }

  /** What your feet sound like where you stand. */
  private underfoot(s: Session): StepKind {
    const { x, y, z } = s.player.feet;
    return stepKindOf(s.physics.surfaceBelow(x, y, z, s.player.colliderHandle));
  }

  /** How far sound gets from (x, y, z) in a direction (any length) before the map stops it, `max` at most. */
  private soundFree(x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number): number {
    const s = this.s, len = Math.hypot(dx, dy, dz);
    if (!s || len < 1e-4) return max;
    const r = this.occRay;
    r.origin.x = x; r.origin.y = y; r.origin.z = z;
    r.dir.x = dx / len; r.dir.y = dy / len; r.dir.z = dz / len;
    return s.physics.world.castRay(r, max, true, undefined, NOT_PEOPLE_ONLY, s.player.colliderHandle)?.timeOfImpact ?? max;
  }


  /**
   * How much of the map is between you and a sound: 0 nothing, 1 as good as a building. It takes the better of two ways,
   * so nothing changes at a stroke when a shooter steps past a door frame (owner: "it shouldnt just cut off abruptly at a
   * boundary"):
   *  - straight through: a thin wall (0.4 m) is half of it, 8 m between the first wall and the last is all of it
   *  - round the edge: if stepping aside (or up) at one end, or at both, would clear the view, by how far that is
   * One ray when you can see it, about 30 when you can't (0.03 ms).
   */
  private soundWall(x: number, y: number, z: number): number {
    const c = this.camera.position;
    const dx = x - c.x, dy = y - c.y, dz = z - c.z, len = Math.hypot(dx, dy, dz);
    if (len < 0.5) return 0;
    const near = this.soundFree(c.x, c.y, c.z, dx, dy, dz, len - 0.3);
    if (near >= len - 0.3) return 0;
    const between = len - near - this.soundFree(x, y, z, -dx, -dy, -dz, len);
    let wall = 0.5 + 0.5 * Math.min(1, Math.max(0, between - 0.4) / 8);
    let k = 0;
    for (let end = 0; end < 2; end++) {
      // Step away from one end (along the walls: maps are built square), look at the other
      const ax = end ? c.x : x, ay = end ? c.y : y, az = end ? c.z : z;
      const bx = end ? x : c.x, by = end ? y : c.y, bz = end ? z : c.z;
      for (const [ux, uy, uz] of ASIDE) {
        const room = this.soundFree(ax, ay, az, ux, uy, uz, 6.2) - 0.15;
        this.aside[k++] = room;
        for (const [step, cost] of ROUND_EDGE) {
          if (step > room || cost >= wall) break;
          const px = ax + ux * step, py = ay + uy * step, pz = az + uz * step;
          const ex = bx - px, ey = by - py, ez = bz - pz, far = Math.max(0.01, Math.hypot(ex, ey, ez) - 0.3);
          if (this.soundFree(px, py, pz, ex, ey, ez, far) >= far) wall = cost;
        }
      }
    }
    // Round two corners: away from both ends at once
    if (wall > TWO_EDGES[0][2])
      for (const [step, other, cost] of TWO_EDGES) {
        if (cost >= wall) break;
        for (let i = 0; i < 5 && cost < wall; i++) {
          if (step > this.aside[i]!) continue;
          const a = ASIDE[i]!, px = x + a[0] * step, py = y + a[1] * step, pz = z + a[2] * step;
          for (let j = 0; j < 5; j++) {
            if (other > this.aside[5 + j]!) continue;
            const b = ASIDE[j]!, ex = c.x + b[0] * other - px, ey = c.y + b[1] * other - py, ez = c.z + b[2] * other - pz;
            const far = Math.max(0.01, Math.hypot(ex, ey, ez) - 0.1);
            if (this.soundFree(px, py, pz, ex, ey, ez, far) < far) continue;
            wall = cost;
            break;
          }
        }
      }
    return wall;
  }

  /** Map line-of-sight test for enemy name tags (Rapier ray vs map, ignoring my own capsule). */
  private losFor(s: Session) {
    if (this.losSession !== s || !this.losFn) {
      this.losSession = s;
      this.losFn = (from, to) => {
        const d = this.losDir.copy(to).sub(from);
        const len = d.length();
        if (len < 0.01) return true;
        d.multiplyScalar(1 / len);
        const r = this.losRay;
        r.origin.x = from.x; r.origin.y = from.y; r.origin.z = from.z;
        r.dir.x = d.x; r.dir.y = d.y; r.dir.z = d.z;
        return s.physics.world.castRay(r, len - 0.05, true, undefined, NOT_PEOPLE_ONLY, s.player.colliderHandle) === null;
      };
    }
    return this.losFn;
  }


  /** Start the victory / defeat music from its opening (or stop both: null). Respects the Menu music level. */
  private playResultsMusic(which: 'victory' | 'defeat' | null) {
    for (const [id, mus] of [['victory', this.victoryMusic], ['defeat', this.defeatMusic]] as const) {
      const on = id === which && this.settings.musicVolume > 0;
      if (on) {
        mus.setVolume(this.settings.musicVolume);
        mus.restart();
      }
      mus.setPlaying(on);
    }
  }

  /** True while the results screen is up (everyone frozen). */
  private frozen(s: Session): boolean {
    return s.net?.match?.phase === 'results';
  }

  /** Match phase changes: results card on match end, cleanup when the next match starts. */
  private onMatch(s: Session, m: MatchMsg, nameOf: (id: number) => string) {
    const prev = this.matchPhase;
    this.matchPhase = m.phase;
    this.clubMusic?.expect(m.music);
    const prevWarm = this.matchWarmup;
    this.matchWarmup = m.warmup ?? 0;
    if (m.phase === 'playing' && prev === 'playing' && prevWarm && !m.warmup) {
      // Warmup over, the match proper is on: a clean slate (the server reset the scores and respawned everyone).
      this.killedBy.clear();
      this.killedWho.clear();
      s.kills = [];
      s.lastKiller = 0;
      this.hud.clearFeed();
      this.effects.clear();
      this.teamHeadsKey = '';
      this.hud.banner('ONE TAP', `First to ${m.killLimit} kills`, true);
    }
    if (m.phase === 'results' && prev !== 'results') {
      const myTeam = s.net!.roster.get(s.net!.myId)?.team ?? 0;
      const a = m.awards;
      const awards: { label: string; name: string; value: string }[] = [];
      if (a?.topFragger) awards.push({ label: 'TOP FRAGGER', name: nameOf(a.topFragger), value: `${a.topKills} kill${a.topKills === 1 ? "" : "s"}` });
      if (a?.bestKd) awards.push({ label: 'BEST K/D', name: nameOf(a.bestKd), value: a.kd.toFixed(2) });
      if (a?.headhunter) awards.push({ label: 'HEADHUNTER', name: nameOf(a.headhunter), value: `${a.headshots} headshot${a.headshots === 1 ? "" : "s"}` });
      const net = s.net!;
      const head = (id: number) => headUrl(skinStore.look(id).tex);
      const duel = (map: Map<number, number>) =>
        [...map]
          .map(([id, count]) => {
            const r = net.roster.get(id);
            return { id, count, name: r?.name ?? nameOf(id), head: head(id) };
          })
          .sort((a, b) => b.count - a.count);
      this.startFinale(s, m.winner ?? -1, {
        winner: m.winner ?? -1,
        myTeam,
        myId: net.myId,
        map: this.map.name,
        rows: [...net.roster.values()].filter((r) => !r.spec).map((r) => ({ id: r.id, name: r.name, team: r.team, kills: r.kills, deaths: r.deaths, assists: r.assists, hs: r.hs ?? 0, head: head(r.id), bot: r.bot })),
        awards,
        killedBy: duel(this.killedBy),
        killed: duel(this.killedWho),
        current: mapVariantId(this.mapId, this.map.time ?? 'day'),
        heads: new Map([...net.roster.values()].map((r) => [r.id, head(r.id)])),
      });
      if (m.winner === myTeam) this.sfx.kill();
      // Victory or defeat music while everyone waits for the next match (a draw is a defeat)
      if (!this.replay) this.playResultsMusic(m.winner === myTeam ? 'victory' : 'defeat');
    } else if (m.phase === 'playing' && prev === 'results') {
      this.playResultsMusic(null);
      this.endFinale(s);
      this.hud.hideResults();
      this.onResultsPhase(false);
      this.killedBy.clear();
      this.killedWho.clear();
      s.kills = [];
      s.lastKiller = 0;
      this.effects.clear();
      this.hud.flashToast('NEW MATCH');
    }
  }


  /** Leave the session. `keepResults`: a map-vote move keeps the results tablet up while it reconnects. */
  async leave(keepResults = false) {
    const s = this.s;
    if (!s) return;
    this.stopRecording();
    if (this.replay) {
      this.replay.end();
      this.replay = null;
      this.sfx.hold(false);
      this.lastTime = performance.now();
      this.hud.clearFeed();
    }
    this.forgetTimes();
    this.s = null;
    this.netLost(null);
    this.cheat = noCheats();
    this.hud.setCheats([]);
    this.matchPhase = null;
    this.finale = null;
    this.timeScale = 1;
    this.killedBy.clear();
    this.killedWho.clear();
    this.playResultsMusic(null);
    this.effects.clear();
    if (s.targets) this.scene.remove(s.targets.group);
    if (s.remotes) {
      s.remotes.clear();
      this.scene.remove(s.remotes.group);
    }
    this.specOn = false;
    this.specId = 0;
    this.specSent = -1;
    this.specOwn = null;
    this.specFp = true; // every game starts watching in first person (owner)
    this.specMirror = null; // (bound to that session's physics)
    this.specBuf.length = 0;
    this.specSeqOff = this.specSeqEnv = NaN;
    this.specCur = null;
    this.hud.setSpectate(null);
    if (s.net) await s.net.leave();
    s.physics.dispose();
    // Tuning overrides belong to the session (server or practice): back to the shipped defaults.
    applyTuning({});
    this.onTuning({});
    this.hud.setMode('menu');
    // Leaving from anywhere (incl. the results tablet, where the game isn't paused): no gameplay HUD behind the menu,
    // and no leftover results tabs on the tablet.
    this.paused = true;
    this.hud.show(false);
    if (!keepResults) this.hud.hideResults();
    this.setMap(MENU_MAP); // back to the menu's backdrop
  }

  setPaused(p: boolean) {
    this.paused = p;
    this.hud.show(!p && this.inMatch);
    if (!p) {
      this.sfx.unlock();
      this.lastTime = performance.now();
      if (this.s?.kind === 'practice') this.acc = 0;
    }
  }

  start() {
    const frame = (now: number) => {
      requestAnimationFrame(frame); // (first: an error in one frame must not be the end of the game)
      if (this.replay) this.replay.run(now); // (it asks for the frames it wants: replayFrame)
      else this.frame(now);
    };
    requestAnimationFrame(frame);
    // In a background tab there are no frames, but a club's music plays on: somebody has to put on the next song.
    setInterval(() => { if (document.hidden) this.updateClubNight(this.s, this.camera.position, 0); }, 1000);
  }

  private onResize() {
    const aspect = window.innerWidth / window.innerHeight;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.viewmodel.resize(aspect);
  }

  // ---------------------------------------------------------------- frame

  private frame(now: number) {
    const rp = this.replay;
    const frameDt = rp ? this.replayDt : Math.max(0, Math.min((now - this.lastTime) / 1000, 0.25));
    this.lastTime = now;
    const gl = this.renderer.gl;
    gl.info.reset();
    const s = this.s;
    this.perf.begin(now, s, !!s && !this.paused && !rp, s?.net?.traffic.ms ?? 0);
    if (!rp || this.replayDraw) this.renderer.adapt(rp ? rp.realMs : frameDt * 1000); // (before anything is drawn: a new size empties the picture)

    let [dx, dy] = this.input.consumeMouse();
    const yawWas = s?.player.yaw ?? 0, pitchWas = s?.player.pitch ?? 0;
    if (rp) this.replayBoard(rp.board);
    if (s && !this.paused && !rp) {
      const adsK = this.fovMul(s);
      // In the end-of-match slow motion, looking around is slowed too.
      const k = this.settings.sensitivity * MOUSE_RAD * adsK * this.timeScale;
      s.player.yaw -= dx * k;
      s.player.pitch = THREE.MathUtils.clamp(s.player.pitch - dy * k, -MAX_PITCH, MAX_PITCH);
      if (this.input.consumePressed('F3')) {
        this.setStats(!this.showStats);
        this.settings.showStats = this.showStats;
      }
      const board = s.kind === 'online' && this.input.held('scoreboard');
      this.hud.showScoreboard(board);
      // Live while held, a few times a second (the key check skips the DOM when nothing changed).
      if (board && (this.boardT -= frameDt) <= 0) {
        this.boardT = 0.25;
        const d = this.scoreboard();
        if (d) this.hud.board.update(d);
      } else if (!board) this.boardT = 0;
      if (this.input.tapped('chat')) this.openChat(s);
      // Spectating: the arrow keys watch the next / previous player (owner, 2026-12-23: not clicks, a watcher keeps their
      // mouse). Playing, they may be your keys.
      if (this.specOn) {
        const next = this.input.consumePressed('ArrowRight'), prev = this.input.consumePressed('ArrowLeft');
        if (next || prev) this.specCycle(s, next ? 1 : -1);
      }
      if (this.specOn && this.input.consumePressed('Space')) this.specFp = !this.specFp; // first person / bodycam
      const wheel = this.input.consumeWheel();
      if (!this.frozen(s)) {
        // The weapon keys, the last weapon, and the wheel cycles.
        let want = -1;
        if (this.input.tapped('primary')) want = SLOT.primary;
        if (this.input.tapped('secondary')) want = SLOT.secondary;
        if (this.input.tapped('melee')) want = SLOT.melee;
        if (this.input.tapped('lastWeapon')) want = this.lastSlot;
        if (wheel !== 0) {
          want = (this.wantSlot + Math.sign(wheel) + SLOT_COUNT) % SLOT_COUNT;
        }
        if (want >= 0 && want !== this.wantSlot) this.selectSlot(want);
      }
    }

    // Fixed-step simulation. Online matches keep ticking while the menu is open
    // (the world doesn't pause) — we just send neutral input.
    const simulate = s && (!this.paused || s.kind === 'online');
    if (s && simulate) {
      this.acc += frameDt;
      let steps = 0;
      while (this.acc >= TICK_DT && steps < 8) {
        this.tick(s, TICK_DT);
        this.acc -= TICK_DT;
        steps++;
      }
      if (steps === 8) this.acc = 0; // spiral-of-death guard
    }
    this.perf.mark(PART.sim);
    const alpha = simulate && !rp ? this.acc / TICK_DT : 1; // (a replay's frame is a tick, exactly)
    if (rp && s) {
      // How far the mouse went, for the gun's sway
      const k = this.settings.sensitivity * MOUSE_RAD * this.fovMul(s), turned = yawWas - s.player.yaw;
      dx = Math.abs(turned) < 1 ? turned / k : 0;
      dy = (pitchWas - s.player.pitch) / k;
    }

    if (s) this.updateCamera(s, alpha, frameDt);
    else this.updateMenuCamera(frameDt);
    this.sky.position.copy(this.camera.position);
    pointLights.update(frameDt);
    this.followShadow();
    this.lightViewmodel();

    s?.targets?.render(alpha);
    // End-of-match finale: world effects and other players run slowed (the net sim keeps real time).
    this.updateFinale(frameDt);
    const worldDt = frameDt * this.timeScale;
    s?.remotes?.update(worldDt, this.camera, s ? this.losFor(s) : null);
    // Audio listener follows the camera (other players' shots are positional).
    this.camera.getWorldDirection(this.tmpFwd);
    this.tmpUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const cp = this.camera.position;
    this.sfx.setListener(cp.x, cp.y, cp.z, this.tmpFwd.x, this.tmpFwd.y, this.tmpFwd.z, this.tmpUp.x, this.tmpUp.y, this.tmpUp.z);
    this.updateClubNight(s, cp, frameDt);
    this.wadeDt = worldDt;
    s?.remotes?.forEachFeet(this.wadeOne);
    // (Only you hear yourself wade: nobody's footsteps but your own are heard, on any ground)
    const me = s?.alive ? s.player : null;
    this.sfx.wading(me && me.move.grounded && underWater(me.feet.x, me.feet.y + 0.1, me.feet.z) ? me.horizontalSpeed : 0);
    updateWater(worldDt);
    if (s) {
      const look = this.vmLook();
      if (look) this.viewmodel.setArmsSkin(look.tex, look.slim);
      // Watching in first person: their movement sways the gun (from their state), not yours.
      const sf = this.specOwn ? (this.specCur?.[11] ?? 0) : 0;
      const speed = this.specOwn ? (this.specCur?.[16] ?? 0) : s.player.horizontalSpeed;
      this.viewmodel.update(frameDt, {
        ads: s.weapon.ads,
        speed,
        grounded: this.specOwn ? (sf & SPEC_F.GROUNDED) !== 0 : s.player.move.grounded,
        mouseDX: this.specOwn ? 0 : dx / Math.max(frameDt * 60, 0.25),
        mouseDY: this.specOwn ? 0 : dy / Math.max(frameDt * 60, 0.25),
        sliding: this.specOwn ? (sf & SPEC_F.SLIDING) !== 0 : s.player.move.slideTime > 0,
        sprinting: this.specOwn ? (sf & SPEC_F.SPRINTING) !== 0 && speed > 6 : s.player.move.sprinting && s.player.horizontalSpeed > 6,
        side: this.specOwn ? 0 : s.player.move.vel.x * Math.cos(s.player.yaw) - s.player.move.vel.z * Math.sin(s.player.yaw),
        rise: this.specOwn || s.player.move.grounded ? 0 : s.player.move.vel.y,
        ahead: this.specOwn ? speed : -s.player.move.vel.x * Math.sin(s.player.yaw) - s.player.move.vel.z * Math.cos(s.player.yaw),
      });
    }

    if (s) this.updateRails(s, frameDt);
    else this.rails.clear();
    if (s) {
      this.sightSounds(s);
      this.barrelSmoke(s, frameDt);
    }
    this.effects.eye.copy(this.camera.position);
    this.effects.update(worldDt);
    this.perf.mark(PART.world);
    const drawn = now >= this.drawFrom && (!rp || this.replayDraw);
    if (drawn) {
      prepareWater(gl, this.scene, this.camera); // (what the water mirrors; nothing without any on the screen)
      gl.clear();
      gl.render(this.scene, this.camera);
    }
    this.perf.worldDrawn();
    // (Watching in first person: their gun on screen, but not while they're dead: it goes with their cube burst.)
    if (drawn && s && (s.alive || (this.specOwn && !s.remotes?.isGone(this.specId)))) {
      const cam = this.viewmodel.camera;
      cam.layers.enableAll();
      if (lensActive() && !this.scoped) {
        // World, a sight's housing, copy the frame, then the gun and its lenses, which show that copy (a scope's magnified):
        // the housing is in it, the gun's own sights aren't.
        if (this.viewmodel.hasOptic) {
          gl.clearDepth();
          cam.layers.set(OPTIC_BODY_LAYER);
          gl.render(this.viewmodel.scene, cam);
          cam.layers.set(0);
        }
        captureScene(gl);
        if (!this.viewmodel.hasOptic) gl.clearDepth();
      } else gl.clearDepth();
      gl.render(this.viewmodel.scene, cam);
    }
    this.perf.mark(PART.draw);

    if (s && !this.paused) {
      const p = s.player;
      this.updateWeaponHud(s);
      this.hud.tick(frameDt);
      if (s.death) {
        const left = (s.death.respawnAt - performance.now()) / 1000;
        this.hud.setDeathTimer(left, left / COMBAT.respawnTime);
      }
      if (s.net) this.updateTeamHeads(s);
      // Alive: no killcam card or killer highlight, whatever path got us here (spawn message, match restart, rejoin).
      if (s.alive) {
        this.hud.hideDeathCard();
        s.remotes?.setHighlight(0);
      }
      // Minimap: from the camera (follows the killcam too); whoever just fired.
      const cam = this.camera.position;
      const myTeam = this.viewTeam(s);
      if (s.remotes && s.net && s.remotes.myTeam !== myTeam) {
        // Spectating (owner, 2026-12-18): colours as if you were the watched player.
        s.remotes.myTeam = myTeam;
        s.remotes.onRoster(s.net.roster);
        this.teamHeadsKey = '';
      }
      this.hud.minimap?.update(cam.x, cam.z, this.camera.rotation.y, myTeam, s.remotes ? s.remotes.forEachMarker : null);
      this.hud.setSpread(
        s.weapon.currentSpread({ speed: p.horizontalSpeed, grounded: p.move.grounded, crouched: p.move.crouched, steadyAir: true }),
        this.camera.fov,
        s.weapon.ads > 0.6,
        this.viewmodel.hasOptic,
      );
      const optic = s.weapon.st.optic[s.weapon.slot];
      this.hud.setReticle(optic && this.viewmodel.hasOptic && s.weapon.ads > 0.85 ? this.reticleFor(optic) : null);
      if (s.net) {
        this.hud.setPing(s.net.pingMs, s.net.roster.size);
        const m = s.net.match;
        if (m) {
          const results = m.phase === 'results';
          this.hud.setMatch(this.duel, s.net.remaining, results, m.warmup ?? 0);
          this.hud.setWarmup(this.warmupCard(s));
          if (results) this.hud.setResultsTimer(s.net.remaining);
        }
      }
    }
    this.perf.mark(PART.hud);
    if (this.showStats && s && !this.paused) this.updateStats(s, now);
    this.perf.end(PART.panel);
  }

  // ---------------------------------------------------------------- replays (docs/design/REPLAYS.md)

  /** The match being written down, and the one being watched. Never both. */
  private rec: Recorder | null = null;
  private replay: ReplayPlayer | null = null;
  /** This frame of a replay: seconds it lasts, and whether it's seen. */
  private replayDt = 0;
  private replayDraw = true;
  /** A replay is on (loading or playing). */
  get replaying(): boolean {
    return this.replay !== null;
  }

  /** Watch a replay: an online match like any other, only that server and player are a recording. */
  async startReplay(rp: ReplayPlayer, progress?: Progress) {
    await this.leave();
    this.replay = rp;
    try {
      await this.startOnline(rp.net, progress);
    } catch (e) {
      this.replay = null;
      throw e;
    }
    if (this.replay !== rp) return;
    this.setPaused(false);
    await rp.begin(this);
  }

  replayFrame(now: number, ticks: boolean, draw: boolean) {
    this.replayDt = ticks ? TICK_DT : 0;
    this.replayDraw = draw;
    this.acc = 0;
    this.frame(now);
  }
  hush(on: boolean) {
    this.sfx.hush(on);
  }
  gunComing(): Promise<unknown> | null {
    return this.viewmodel.loading ? this.vmReady.catch(() => {}) : null;
  }
  holdSound(on: boolean) {
    this.sfx.hold(on);
  }

  /**
   * Forget when things happened. A replay's clock runs ahead of the real one (every jump puts it further ahead), so a moment remembered from it is
   * in the future once it's over: players whose "last shot" was in three minutes' time made no sound for three minutes (owner,
   * 2026-12-24). Whatever outlives a session and holds a `performance.now()` belongs in here; `scripts/replay/after.mjs` finds what's missing.
   */
  private forgetTimes() {
    this.respawnAt.clear();
    this.lastPredictedHit = this.giveAt = this.warmHoldAt = 0;
    this.headPass.s = null;
    this.headPass.now = 0;
    this.killcamNums = null;
    this.hud.minimap?.clearPings();
  }

  /** A replay jumped: this is what's true now. Everything that was under way is gone. */
  replayRewind(k: KeyFrame) {
    const s = this.s!, net = s.net!, now = performance.now();
    s.remotes!.rewind();
    this.effects.clear();
    this.hud.clearFeed();
    this.announcer.reset();
    this.finale = null;
    this.timeScale = 1;
    this.matchPhase = null;
    this.shake = this.punch = this.jolt = this.landDip = this.camRoll = this.barrel = this.stepDist = 0;
    this.forgetTimes();
    this.sightsUp = false;
    this.killedBy = new Map(k.killedBy);
    this.killedWho = new Map(k.killedWho);
    this.respawnAt = new Map(k.respawns.map(([id, left]) => [id, now + left]));
    this.teamHeadsKey = '';
    s.alive = k.alive;
    s.maxHp = k.maxHp;
    s.lastKiller = k.lastKiller;
    s.kills = k.kills.map((ago) => ({ t: now - ago }));
    s.death = k.death && { killer: k.death.killer, at: new THREE.Vector3(k.death.x, k.death.y, k.death.z), respawnAt: now + k.death.left, t: now - k.death.ago };
    this.hud.hideDeathCard();
    net.roster = new Map(k.roster.map((r) => [r.id, r]));
    net.pings.clear();
    for (const [id, ms] of k.pings) net.pings.set(id, ms);
    net.match = k.match;
    net.matchAt = now;
    net.onRoster();
    net.onMatch(k.match);
    s.weapon.setLoadout(k.loadout, k.mods);
    this.replayRail = null;
    this.viewmodel.blood.clear();
    this.viewmodel.setHidden(false);
    this.scoped = false;
    this.hud.setScoped(false);
    this.selectSlot(Math.min(this.wantSlot, s.weapon.loadout.length - 1), true);
  }

  /** A replay's tick, before anything else: which gun you asked for, your laser or light, a look at it, your health. */
  private replayRail: boolean | null = null;
  private replayHands(s: Session, rp: ReplayPlayer) {
    const want = rp.own(C.want), hp = rp.own(C.hp), rail = rp.flag(OWN.RAIL_ON);
    if (want !== this.wantSlot && s.weapon.loadout[want]) this.selectSlot(want);
    if (this.replayRail === !rail && s.alive && s.weapon.st.rail[s.weapon.slot]) this.sfx.dry(); // click
    this.replayRail = rail;
    if (rp.flag(OWN.INSPECT)) this.viewmodel.inspect();
    if (s.alive && hp !== s.hp) {
      s.hp = hp;
      this.hud.setHealth(hp, s.maxHp);
    }
  }

  /** Everything that is true right now, for a replay to start from here. */
  private keyFrame(s: Session): KeyFrame {
    const net = s.net!, now = performance.now(), d = s.death;
    return {
      tick: s.remotes!.lastTick, roster: [...net.roster.values()], match: { ...net.match!, remaining: net.remaining }, pings: [...net.pings],
      alive: s.alive, maxHp: s.maxHp, loadout: s.weapon.loadoutIds, mods: { suppressed: s.weapon.st.suppressed, optic: s.weapon.st.optic, rail: s.weapon.st.rail },
      death: d && { killer: d.killer, x: d.at.x, y: d.at.y, z: d.at.z, ago: now - d.t, left: d.respawnAt - now },
      lastKiller: s.lastKiller, kills: s.kills.map((k) => now - k.t),
      respawns: [...this.respawnAt].filter(([, at]) => at > now).map(([id, at]) => [id, at - now]),
      killedBy: [...this.killedBy], killedWho: [...this.killedWho],
    };
  }

  /**
   * After every tick of an online match: write it down, if that's switched on (settings) and it's a real match
   * (not a warmup, or watching). One recording per match, from its start or your joining to the end of its last slow motion.
   */
  private record(s: Session, res: OwnResult, inspect: boolean) {
    const { net } = s, m = net?.match;
    if (!net || !m || this.replay) return;
    const on = this.settings.recordReplays && !m.warmup && !net.spectating && (m.phase === 'playing' || (!!this.rec && !!this.finale));
    const at = this.lastTime - (this.acc - TICK_DT) * 1000; // (when this tick was due, not when it was worked out)
    if (this.rec) {
      if (on) this.rec.tick({ p: s.player, w: s.weapon, res, want: this.wantSlot, inspect, hp: s.hp }, at);
      else this.stopRecording();
    } else if (on && net.roster.has(net.myId)) {
      const meta: ReplayMeta = {
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`, format: REPLAY_FORMAT, mapVersion: mapVersion(this.mapId), game: version, at: Date.now(),
        map: this.mapId, time: this.map.time ?? 'day', name: net.roster.get(net.myId)!.name, myId: net.myId, roomName: net.roomName,
        ticks: 0, chunks: 0, bytes: 0, marks: [], kills: 0, deaths: 0, assists: 0, result: null, opens: 0,
      };
      this.rec = new Recorder(meta, () => this.keyFrame(s), net.skins, replayStore, at);
    }
  }
  private stopRecording() {
    this.rec?.close();
    this.rec = null;
  }

  // ---------------------------------------------------------------- spectating (docs/design/SPECTATOR.md)

  /** Watching instead of playing. (The dead keep the killcam: they're back in 3 s.) */
  private watchingNow(s: Session): boolean {
    return !!s.net?.spectating && !s.alive;
  }

  /** Can player `id` be watched: someone else, playing (not watching too), and alive. */
  private specValid(s: Session, id: number): boolean {
    const net = s.net!;
    const e = net.roster.get(id);
    return !!e && id !== net.myId && !e.spec && !!s.remotes?.positionOf(id) && !s.remotes.isDead(id);
  }

  /** Watch the player nearest the camera (the one we were watching is gone or dead). */
  private specPick(s: Session) {
    let best = 0, bestD = Infinity;
    for (const id of s.net!.roster.keys()) {
      if (!this.specValid(s, id)) continue;
      const d = s.remotes!.positionOf(id)!.distanceToSquared(this.camera.position);
      if (d < bestD) (bestD = d), (best = id);
    }
    this.specId = best;
    this.viewmodel.blood.clear(); // (their blade, not the last one's)
  }

  /** Arrow keys: the next / previous player, in the roster's order. */
  private specCycle(s: Session, dir: number) {
    const ids = this.specIds;
    ids.length = 0;
    for (const id of s.net!.roster.keys()) if (this.specValid(s, id)) ids.push(id);
    if (!ids.length) return;
    const i = ids.indexOf(this.specId);
    this.specId = ids[i < 0 ? 0 : (i + dir + ids.length) % ids.length]!;
    this.viewmodel.blood.clear();
    this.specSnap = true;
  }

  private specOff(s: Session) {
    this.specExitFp(s);
    if (!this.specOn) return;
    s.net?.sendWatch(0, false); // nothing more about them, please
    this.specSent = -1;
    this.specOn = false;
    this.specSnap = true;
    s.remotes?.setWatching(false);
    this.hud.setSpectate(null);
    if (s.remotes) s.remotes.hideTagOf = 0;
  }

  /** The bodycam: behind their right shoulder, looking where they look, pulled in where a wall is in the way. */
  private specCamera(s: Session, dt: number) {
    const net = s.net!, remotes = s.remotes!;
    if (!this.specOn) {
      this.specOn = true;
      this.specSnap = true;
      remotes.setWatching(true); // the jitter buffer (RemotePlayers.WATCH)
      this.specRetry = 0;
      for (const k of ['Space', 'ArrowLeft', 'ArrowRight']) this.input.consumePressed(k); // (from before: they mustn't flip the view or switch)
      this.hud.hideDeathCard();
      remotes.setHighlight(0);
      if (this.scoped) {
        this.scoped = false;
        this.hud.setScoped(false);
      }
    }
    // (Owner, 2026-12-17) When the one you watch dies, the camera stays where they fell and picks them up again when they
    // respawn.
    const e = this.specId ? net.roster.get(this.specId) : undefined;
    const holding = !!e && !e.spec && !this.specValid(s, this.specId);
    if (!holding && !this.specValid(s, this.specId) && (this.specRetry -= dt) <= 0) {
      this.specRetry = 0.25;
      this.specPick(s);
      this.specSnap = true;
    }
    if (this.specId !== this.specSent || this.specFp !== this.specSentFp) {
      if (this.specId !== this.specSent) {
        this.specBuf.length = 0;
        this.specSeqOff = this.specSeqEnv = NaN;
        this.specExitFp(s); // (someone else: their kit, from scratch)
      }
      this.specSent = this.specId;
      this.specSentFp = this.specFp;
      net.sendWatch(this.specId, this.specFp); // in first person: their state, please
    }
    remotes.hideTagOf = this.specId;
    const name = this.specId ? (net.roster.get(this.specId)?.name ?? '') : '';
    const fp = this.specFp && !!this.specId && this.specFirstPerson(s, dt); // (while they're dead: the last view holds)
    this.hud.setSpectate(name, holding ? 'RESPAWNING' : 'ESC TO JOIN THE GAME', true, fp);
    if (fp) return;
    this.specExitFp(s);
    this.setFov(this.fovCurrent + (this.viewFov - this.fovCurrent) * Math.min(1, dt * 3));
    const v = this.specPose;
    if (!this.specId || !remotes.viewOf(this.specId, v)) return; // nobody to watch: the camera stays where it is
    if (this.specSnap) {
      this.specSnap = false;
      this.specYaw = v.yaw;
      this.specPitch = v.pitch;
    } else {
      // A touch of smoothing: their aim arrives 30 times a second.
      const k = Math.min(1, dt * SPEC_CAM.follow);
      let dyaw = v.yaw - this.specYaw;
      dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
      this.specYaw += dyaw * k;
      this.specPitch += (v.pitch - this.specPitch) * k;
    }
    const yaw = this.specYaw, pitch = this.specPitch;
    const px = v.pos.x, py = v.pos.y + (v.crouched ? PLAYER.crouchEye : PLAYER.standEye) + SPEC_CAM.up, pz = v.pos.z;
    const cp = Math.cos(pitch);
    const fx = -Math.sin(yaw) * cp, fy = Math.sin(pitch), fz = -Math.cos(yaw) * cp;
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    let dx = -fx * SPEC_CAM.back + rx * SPEC_CAM.side, dy = -fy * SPEC_CAM.back, dz = -fz * SPEC_CAM.back + rz * SPEC_CAM.side;
    const len = Math.hypot(dx, dy, dz);
    dx /= len; dy /= len; dz /= len;
    // Pulled in where the map is in the way (walls, a low roof), a little short of it.
    const r = this.specRay;
    r.origin.x = px; r.origin.y = py; r.origin.z = pz;
    r.dir.x = dx; r.dir.y = dy; r.dir.z = dz;
    const hit = s.physics.world.castRay(r, len + 0.25, true, undefined, NOT_PEOPLE_ONLY, s.player.colliderHandle);
    const dist = hit ? Math.max(0.15, Math.min(len, hit.timeOfImpact - 0.25)) : len;
    this.camera.position.set(px + dx * dist, py + dy * dist, pz + dz * dist);
    this.camera.rotation.set(pitch, yaw, 0, 'YXZ');
  }

  /**
   * The side the screen is coloured from: yours, or while you watch someone, theirs (owner, 2026-12-18: as if you
   * were them).
   */
  private viewTeam(s: Session): number {
    const net = s.net;
    if (!net) return 0;
    const watched = this.specOn && this.specId ? net.roster.get(this.specId) : undefined;
    return watched && !watched.spec ? watched.team : (net.roster.get(net.myId)?.team ?? 0);
  }

  /** The arms (and HUD head) on screen: yours, or the watched player's in first person. */
  private vmLook(): { tex: THREE.Texture; slim: boolean } | null {
    const s = this.s;
    if (this.specOwn && s?.net) return skinStore.look(this.specId);
    return this.armsLook();
  }

  /**
   * The watched player at render tick `rt` from their 60 Hz states, into specView (position, aim, ADS, punch
   * interpolated); returns the state at or before `rt` for everything else. Null with nothing to show.
   */
  private specSampleAt(rt: number): SpecStateMsg | null {
    const b = this.specBuf;
    if (!b.length || Number.isNaN(this.specSeqOff)) return null;
    // On their clock (seq), not the server's: see specSeqOff.
    const rs = rt + this.specSeqOff;
    let a = b[0]!, c = b[b.length - 1]!, tMax = 1, ahead = false;
    if (rs >= c[17]) {
      // Past the newest (the buffer ran dry): carry on their motion for a moment (3 ticks at most) rather than freeze.
      ahead = true;
      if (b.length > 1) {
        a = b[b.length - 2]!;
        tMax = 1 + 3 / Math.max(1, c[17] - a[17]);
      } else a = c;
    } else
      for (let i = 0; i < b.length - 1; i++) {
        if (b[i]![17] <= rs && b[i + 1]![17] >= rs) {
          a = b[i]!;
          c = b[i + 1]!;
          break;
        }
      }
    let t = c[17] === a[17] ? 0 : (rs - a[17]) / (c[17] - a[17]);
    t = Math.max(0, Math.min(tMax, t));
    if (Math.hypot(c[2] - a[2], c[4] - a[4]) > 5) t = ahead ? 1 : 0; // a respawn / teleport: no slide across the map
    const v = this.specView;
    v.x = a[2] + (c[2] - a[2]) * t;
    v.y = a[3] + (c[3] - a[3]) * t;
    v.z = a[4] + (c[4] - a[4]) * t;
    const dyaw = Math.atan2(Math.sin(c[5] - a[5]), Math.cos(c[5] - a[5]));
    v.yaw = a[5] + dyaw * t;
    v.pitch = a[6] + (c[6] - a[6]) * t;
    const t1 = Math.min(1, t); // (only where they are and look is carried on past the newest)
    v.ads = a[12] + (c[12] - a[12]) * t1;
    v.punchPitch = a[13] + (c[13] - a[13]) * t1;
    v.punchYaw = a[14] + (c[14] - a[14]) * t1;
    return ahead ? c : a;
  }

  /**
   * First person (docs/design/SPECTATOR.md): their eyes, their gun on screen, their ammo and health on the HUD. Their
   * weapon is mirrored into s.weapon (yours waits in specOwn), so the HUD and the viewmodel read it like your own.
   * False when there's nothing from the server yet (the bodycam shows meanwhile).
   */
  private specFirstPerson(s: Session, dt: number): boolean {
    const net = s.net!, remotes = s.remotes!;
    const rt = remotes.renderTick; // (the same clock everyone else is drawn on; 0 before the first snapshot)
    const a = rt === 0 ? null : this.specSampleAt(rt);
    this.specCur = a;
    const e = net.roster.get(this.specId);
    if (!a || !e) return false;
    if (!this.specOwn) {
      this.specOwn = { weapon: s.weapon, wantSlot: this.wantSlot };
      this.specMirror ??= new Weapon(s.physics);
      s.weapon = this.specMirror;
      this.specKitKey = '';
      this.specHp = -1;
      this.viewmodel.setHidden(false);
    }
    remotes.hideBodyOf = this.specId;
    const w = s.weapon, st = w.st, slot = a[8], flags = a[11];
    // Their kit: from the roster, rebuilt when it changes.
    const key = e.mods ? `${e.loadout} ${e.mods.suppressed} ${e.mods.optic} ${e.mods.rail}` : e.loadout.join();
    let reselect = false;
    if (key !== this.specKitKey) {
      this.specKitKey = key;
      w.setLoadout(e.loadout, e.mods);
      reselect = true;
    }
    st.mags[slot] = a[9];
    st.reloading = a[10];
    st.shellReloading = (flags & SPEC_F.SHELL) !== 0;
    st.modes[slot] = FIRE_MODES[a[15]] ?? 'semi';
    const v = this.specView;
    st.ads = v.ads;
    st.punchPitch = v.punchPitch;
    st.punchYaw = v.punchYaw;
    st.slot = slot;
    st.railOn = (flags & SPEC_F.RAIL_ON) !== 0;
    if (slot !== this.specSlot || reselect) {
      this.specSlot = slot;
      this.selectSlot(slot, true); // their gun on screen (with its draw)
    }
    // Knife swings: the same animations as yours.
    const swing = (flags & SPEC_F.SWING) !== 0;
    if (swing && !this.specSwing) this.viewmodel.onSwing((flags & SPEC_F.STAB) !== 0);
    this.specSwing = swing;
    if (a[7] !== this.specHp) {
      this.specHp = a[7];
      this.hud.setHealth(a[7], s.maxHp);
    }
    // The camera: their eyes (crouching eases down like yours), their aim plus the gun's kick.
    this.specCrouch += (((flags & SPEC_F.CROUCHED) !== 0 ? 1 : 0) - this.specCrouch) * Math.min(1, dt * 12);
    const eye = PLAYER.standEye + (PLAYER.crouchEye - PLAYER.standEye) * this.specCrouch;
    const kick = punchRad(st);
    this.camera.position.set(v.x, v.y + eye, v.z);
    this.camera.rotation.set(v.pitch + kick.pitch + this.punch, v.yaw + kick.yaw, this.scoped ? 0 : this.jolt * this.joltSide * JOLT.roll, 'YXZ');
    this.punch = Math.max(0, this.punch - dt * 0.25);
    const sliding = (flags & SPEC_F.SLIDING) !== 0, sprinting = (flags & SPEC_F.SPRINTING) !== 0 && a[16] > 6;
    const scoped = !!this.weaponDef.scope && st.ads > 0.85 && !this.paused;
    if (scoped !== this.scoped) {
      this.scoped = scoped;
      this.viewmodel.setHidden(scoped);
      this.hud.setScoped(scoped);
    }
    const fovTarget = (scoped ? this.settings.fov : this.viewFov) * this.fovMul(s) * (scoped ? 1 : sliding ? 1.06 : sprinting ? 1.04 : 1);
    this.setFov(this.fovCurrent + (fovTarget - this.fovCurrent) * Math.min(1, dt * 16));
    this.joltNow(dt);
    return true;
  }

  /** Back from first person: your own weapon and slot; their body and your health as they were. */
  private specExitFp(s: Session) {
    const own = this.specOwn;
    if (!own) return;
    this.specOwn = null;
    this.specSlot = -1;
    s.weapon = own.weapon;
    this.selectSlot(own.wantSlot, true);
    if (s.remotes) s.remotes.hideBodyOf = 0;
    if (this.scoped) {
      this.scoped = false;
      this.hud.setScoped(false);
    }
    this.specSwing = false;
    this.hud.setHealth(s.hp, s.maxHp);
  }

  /** A shot by the player we watch in first person: from the gun on screen, with its sound up close. */
  private specShot(s: Session, m: ShotMsg) {
    const end = new THREE.Vector3(m[3], m[4], m[5]), id = s.weapon.def.id, quiet = s.weapon.suppressed;
    const muzzle = this.muzzleWorld();
    this.effects.tracer(muzzle, end, true, quiet);
    this.bulletHits(s, this.shotFrom.set(m[0], m[1], m[2]), end, m[6], m[7], m[8], id);
    this.viewmodel.onShot();
    this.ownShot(s);
    this.muzzleLight(muzzle, id, quiet);
    this.sfx.shot(id, quiet);
  }

  /** A shot lights up what's around it for a moment, a big gun more and further (suppressed: barely). */
  private muzzleLight(at: THREE.Vector3, gun: string, quiet: boolean) {
    const k = flashLight(gun);
    pointLights.flash(at.x, at.y, at.z, MUZZLE_COLOR, quiet ? 0.5 : 3.2 * k, quiet ? 4 : 5.5 + 3.5 * k, 0.07);
  }

  /** What one shot of the gun in your hands does to the picture, and the smoke it leaves. */
  private ownShot(s: Session) {
    const { weapon } = s, k = kickOf(weapon.def.id);
    this.punch = Math.min(0.02, this.punch + 0.006);
    this.joltView(k * (weapon.suppressed ? 0.7 : 1) * (1 - weapon.ads * 0.5));
    this.barrel = Math.min(12, this.barrel + 1);
    this.smokeIn = 0.14;
    if (k > 0.5 && weapon.ads < 0.3) this.smokeN = k > 0.8 ? 4 : 2;
  }

  /** A bullet from `from` on the map (`n`: straight out of the wall, all 0 = it hit nothing, or somebody). */
  private bulletHits(s: Session, from: THREE.Vector3, at: THREE.Vector3, nx: number, ny: number, nz: number, gun: string) {
    if (!nx && !ny && !nz) return;
    const l = s.physics.land(from, at, this.hitNormal.set(nx, ny, nz));
    if (l) this.effects.impact(l.at, l.n, l.surface, true, IMPACT[gun] ?? 1, l.color);
  }
  private hitNormal = new THREE.Vector3();
  private shotFrom = new THREE.Vector3();

  private updateCamera(s: Session, alpha: number, frameDt: number) {
    const p = s.player;
    if (this.watchingNow(s)) return this.specCamera(s, frameDt);
    if (this.specOn) this.specOff(s);
    if (!s.alive && s.death) {
      // Killcam: from where you died, turn to look at your killer (live).
      const d = s.death;
      const eyeY = d.at.y + PLAYER.standEye + 0.3;
      this.camera.position.set(d.at.x, eyeY, d.at.z);
      const k = s.remotes?.positionOf(d.killer);
      if (k) {
        const dx = k.x - d.at.x, dz = k.z - d.at.z, dy = k.y + 1.2 - eyeY;
        const yaw = Math.atan2(-dx, -dz);
        const pitch = Math.atan2(dy, Math.hypot(dx, dz));
        let dyaw = yaw - this.killcamYaw;
        dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
        const t = Math.min(1, frameDt * 4);
        this.killcamYaw += dyaw * t;
        this.killcamPitch += (pitch - this.killcamPitch) * t;
      }
      this.camera.rotation.set(this.killcamPitch, this.killcamYaw, 0, 'YXZ');
      this.setFov(this.fovCurrent + (this.viewFov * 0.8 - this.fovCurrent) * Math.min(1, frameDt * 3));
      if (this.scoped) {
        this.scoped = false;
        this.hud.setScoped(false);
      }
      return;
    }
    p.eyePosition(alpha, frameDt, this.tmpEye);
    this.landDip = Math.max(0, this.landDip - frameDt * 0.6);
    this.punch = Math.max(0, this.punch - frameDt * 0.25);
    this.camera.position.copy(this.tmpEye);
    this.camera.position.y -= Math.sin(Math.min(1, this.landDip * 6) * Math.PI) * this.landDip;
    const sliding = p.move.slideTime > 0;
    this.camRoll += ((sliding ? -0.05 : 0) - this.camRoll) * Math.min(1, frameDt * 10);
    // CS view punch (recoil kick) is part of the weapon state: the camera shows it, bullets follow it.
    const kick = punchRad(s.weapon.st);
    this.shake = Math.max(0, this.shake - frameDt * this.shake * 6 - frameDt * 0.01);
    const shX = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;
    const shY = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;
    this.camera.rotation.set(p.pitch + kick.pitch + this.punch + shX, p.yaw + kick.yaw + shY, this.camRoll + this.jolt * this.joltSide * (this.scoped ? 0 : JOLT.roll), 'YXZ');
    const sprinting = p.move.sprinting && p.horizontalSpeed > 6;
    // Sniper scopes: full-screen scope overlay + strong zoom once fully aimed.
    const scoped = !!this.weaponDef.scope && s.weapon.ads > 0.85 && !this.paused;

    if (scoped !== this.scoped) {
      this.scoped = scoped;
      this.viewmodel.setHidden(scoped);
      this.hud.setScoped(scoped);
    }
    const fovTarget = (scoped ? this.settings.fov : this.viewFov) * this.fovMul(s) * (scoped ? 1 : sliding ? 1.06 : sprinting ? 1.04 : 1);
    this.setFov(this.fovCurrent + (fovTarget - this.fovCurrent) * Math.min(1, frameDt * 16));
    this.joltNow(frameDt);
  }

  /** Slow orbit over the map behind the main menu. */
  private updateMenuCamera(frameDt: number) {
    this.menuOrbit += frameDt * 0.05;
    const r = 30;
    this.camera.position.set(Math.sin(this.menuOrbit) * r, 14, Math.cos(this.menuOrbit) * r);
    this.camera.lookAt(0, 1.5, 0);
    this.setFov(70);
  }

  /** A shot, or a blade that landed: `k` 0..1. */
  private joltView(k: number) {
    this.jolt = Math.min(1.2, this.jolt * 0.4 + k);
    this.joltSide = Math.random() < 0.5 ? -1 : 1;
  }
  /** What's left of the jolt this frame: the picture a little wider than it should be (updateCamera has the roll). */
  private joltNow(dt: number) {
    this.jolt = this.jolt < 0.004 ? 0 : this.jolt * Math.exp(-dt * JOLT.gone);
    if (this.jolt && !this.scoped) {
      const f = this.fovCurrent;
      this.setFov(f * (1 + this.jolt * JOLT.wide));
      this.fovCurrent = f;
    }
  }

  /** Smoke off a barrel that's been busy: a puff after every shot of the big ones, a wisp or two after a long burst. */
  private barrelSmoke(s: Session, dt: number) {
    // Your own bullet and the smoke behind it leave from where the muzzle is drawn: the gun has moved since the tick.
    if (this.smokeN || this.effects.ownFresh) {
      this.camera.updateMatrixWorld();
      this.effects.anchor(this.muzzleWorld());
      if (this.smokeN) this.effects.smoke(this.muzzleWorld(), this.smokeN);
      this.smokeN = 0;
    }
    this.barrel = Math.max(0, this.barrel - dt * 4);
    this.smokeIn -= dt;
    if (this.barrel < 5 || this.smokeIn > 0 || !s.alive || s.weapon.ads > 0.3) return;
    this.smokeIn = 0.07;
    this.effects.smoke(this.muzzleWorld(), 1, 0.016);
  }

  /** The gun coming up to your eye, or going back down: heard once each way. */
  private sightSounds(s: Session) {
    const ads = s.weapon.ads, was = this.adsWas;
    this.adsWas = ads;
    if (ads === 0) this.sightsUp = false;
    else if (ads > was && !this.sightsUp) {
      this.sightsUp = true;
      this.sfx.aim(true, s.weapon.def.id);
    } else if (ads < was && this.sightsUp) {
      this.sightsUp = false;
      this.sfx.aim(false, s.weapon.def.id);
    }
  }

  private setFov(fov: number) {
    this.fovCurrent = fov;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  private rails = new Rails();
  /** Everyone's lasers and lights. */
  private updateRails(s: Session, dt: number) {
    const v = (this.railView ??= {} as RailView), st = s.weapon.st, p = s.player;
    v.world = s.physics.world;
    v.self = p.colliderHandle;
    v.camera = this.camera;
    v.viewmodel = this.viewmodel;
    // Yours, or (watching in first person) theirs: their body is hidden then.
    v.held = s.alive || (!!this.specOwn && !s.remotes?.isGone(this.specId));
    v.on = st.railOn;
    v.rail = st.rail[s.weapon.slot] ?? '';
    v.scoped = this.scoped;
    const at = this.railMe;
    at.x = p.feet.x; at.y = p.feet.y; at.z = p.feet.z; at.crouched = p.move.crouched;
    v.me = s.alive ? at : null;
    v.remotes = s.remotes;
    this.rails.update(v, dt);
  }
  private railView: RailView | null = null;
  private railMe = { x: 0, y: 0, z: 0, crouched: false };

  /** Model/scope info of the weapon in hand. */
  get weaponDef(): WeaponVisual {
    const s = this.s;
    return visualFor(s ? s.weapon.loadout[this.wantSlot]!.id : 'longbow');
  }

  /** Field-of-view multiplier for the current aim state (also scales mouse sensitivity). */
  private fovMul(s: Session): number {
    const scope = this.weaponDef.scope;
    if (scope && this.scoped) return scope.zoom;
    const optic = s.weapon.st.optic[this.wantSlot]; // (a sight has a zoom of its own)
    return 1 - s.weapon.ads * (1 - ((optic ? ATTACHMENTS[optic]?.adsFov : s.weapon.gun?.adsFov) ?? 1));
  }

  /** Switch to a loadout slot (0 primary, 1 secondary, 2 melee): viewmodel + HUD; the sim switches via the input. */
  selectSlot(slot: number, silent = false) {
    if (slot !== this.wantSlot) this.lastSlot = this.wantSlot;
    this.wantSlot = slot;
    const s = this.s;
    const id = s ? s.weapon.loadout[slot]!.id : 'longbow';
    this.vmReady = this.viewmodel.setWeapon(visualFor(id), s ? this.partsIn(s, slot) : undefined);
    if (s) this.hud.setLoadout(s.weapon.loadout);
    this.hud.setSlot(slot, !silent);
    if (!silent) this.sfx.aim(true, id); // (the draw has its own sounds)
  }

  /**
   * Heads beside the clock: you (or whoever you're watching) on the left, the others by kills on the right; dead ones greyed.
   * Rebuilt when the line-up or a skin changes, states updated each frame.
   */
  private updateTeamHeads(s: Session) {
    const net = s.net!;
    // Rebuild only when the roster changed (onRoster clears the key) or a skin finished loading.
    if (!this.teamHeadsKey || this.teamHeadsSkins !== skinStore.version) {
      const me = this.specOn && this.specId ? this.specId : net.myId;
      this.teamHeadsKey = 'built';
      this.teamHeadsSkins = skinStore.version;
      this.tapHeads(net, me);
    }
    this.headPass.s = s;
    this.headPass.now = performance.now();
    net.roster.forEach(this.updateHead);
  }

  /** Over the clock: [your kills, the best of the others]. */
  private duel: [number, number] = [0, 0];

  private tapHeads(net: NetSession, me: number) {
    const mine = net.roster.get(me), left: { id: number; url: string; me: boolean }[] = [], right: { id: number; url: string }[] = [];
    const head = (r: RosterEntry) => headUrl(skinStore.look(r.id).tex);
    const others = [...net.roster.values()].filter((r) => r.id !== me && !r.spec).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    if (mine && !mine.spec) left.push({ id: me, url: head(mine), me: true });
    for (const r of others.slice(0, 8)) right.push({ id: r.id, url: head(r) }); // (more don't fit)
    this.duel[0] = mine?.kills ?? 0;
    this.duel[1] = others[0]?.kills ?? 0;
    this.hud.setTeamHeads(`${me}|${skinStore.version}|${right.map((r) => r.id)}`, left, right);
  }


  /** Begin the finale: queue everybody who lost and is alive (nearest first), slow time. */
  private startFinale(s: Session, winner: number, data: ResultsData) {
    const net = s.net!;
    const cam = this.camera.position;
    const queue: { id: number; d: number }[] = [];
    for (const r of net.roster.values()) {
      // (A draw: nobody.)
      if (winner < 0 || r.team === winner || r.spec) continue;
      if (r.id === net.myId) {
        if (s.alive) queue.push({ id: r.id, d: -1 }); // you go first if you lost (it's your screen)
        continue;
      }
      if (s.remotes?.isDead(r.id)) continue;
      const p = s.remotes?.positionOf(r.id);
      if (p) queue.push({ id: r.id, d: p.distanceTo(cam) });
    }
    queue.sort((a, b) => a.d - b.d);
    const t0 = performance.now(), first = 600, gap = 320;
    this.finale = {
      s,
      t: t0,
      queue: queue.map((q, i) => ({ id: q.id, at: t0 + first + i * gap })),
      show: t0 + first + Math.max(0, queue.length - 1) * gap + (queue.length ? 1400 : 900),
      data,
      me: false,
    };
  }

  /** Each frame: ease time down, blow up whoever is due, then bring up the results. */
  private updateFinale(frameDt: number) {
    const f = this.finale;
    if (!f) {
      if (this.timeScale < 1) this.timeScale = Math.min(1, this.timeScale + frameDt * 1.5);
      return;
    }
    const now = performance.now();
    this.timeScale += (FINALE_SLOWMO - this.timeScale) * Math.min(1, frameDt * 3);
    while (f.queue.length && f.queue[0]!.at <= now) this.blowUp(f, f.queue.shift()!.id);
    if (now >= f.show) {
      if (this.replay) return; // (its last picture)
      this.finale = null;
      this.hud.showResults(f.data);
      this.onResultsPhase(true);
    }
  }

  /** One player goes: their skin-coloured cubes, burst harder than a normal death; hidden until the next match. */
  private blowUp(f: NonNullable<typeof this.finale>, id: number) {
    const s = f.s;
    const net = s.net!;
    const at = this.boomPos;
    if (id === net.myId) {
      const p = s.player.feet;
      at.set(p.x, p.y, p.z);
      this.viewmodel.setHidden(true);
      this.shake = Math.max(this.shake, 0.09);
      f.me = true;
    } else {
      const p = s.remotes?.positionOf(id);
      if (!p) return;
      at.copy(p);
      s.remotes!.blown.add(id);
    }
    // Their own death burst (skin-coloured cubes), just harder: more cubes, flung further.
    this.effects.cubeBurst(this.finaleAt.set(at.x, at.y + 0.2, at.z), skinStore.palette(id), FINALE_BURST);
    const d = this.camera.position.distanceTo(at);
    this.sfx.land(Math.max(3, 14 - d * 0.35)); // a heavy thud, quieter the further away
    if (d < 25) this.shake = Math.max(this.shake, 0.02 + 0.05 * (1 - d / 25));
  }

  /** Next match (or leaving): everyone visible again, normal time. */
  private endFinale(s: Session) {
    this.finale = null;
    s.remotes?.blown.clear();
    if (s.alive) this.viewmodel.setHidden(false);
  }

  /**
   * `/` → chat box; online it goes to everyone in the room, in practice it just shows. A line starting with "/" is a
   * command (shared/commands.ts): online the server runs it (games hosted with cheats on), in practice we do.
   */
  private openChat(s: Session) {
    this.announcer ??= new Announcer(this.hud, this.sfx);
    this.input.setTyping(true);
    // (Host-only cheats: only the host gets the command hints.)
    const m = s.net?.match;
    const cheats = !s.net || (!!m?.cheats && (!m.cheatsHost || s.net.isHost));
    this.hud.openChat(
      (text) => {
        if (text.startsWith('/')) {
          if (!s.net) return this.practiceCmd(s, text);
          if (/^\/give\b/i.test(text)) this.giveAt = performance.now();
          return s.net.sendCmd(text);
        }
        if (s.net) s.net.sendChat(text);
        else this.announcer.chat(0, text, new Map(), 0, this.hudHeadTex ? headUrl(this.hudHeadTex) : '');
      },
      () => this.input.setTyping(false),
      cheats ? { placeholder: 'Say something · start with / for commands', suggest: (v) => this.cmdSuggest(s, v) } : {},
    );
  }

  /** Chat-command cheats on you (the server's 'cheat' online; practice keeps its own). */
  private cheat: CheatFlags = noCheats();
  /** When you last sent /give (the gun it puts in your hands is taken out). */
  private giveAt = 0;

  /** Your cheats into the body (flight, speed), and the tags over your health. */
  private applyCheats(s: Session) {
    const c = this.cheat;
    s.player.body.canFly = c.fly;
    s.player.body.speedScale = c.speed;
    const tags: string[] = [];
    if (c.god) tags.push('GOD');
    if (c.fly) tags.push('FLY');
    if (c.speed !== 1) tags.push(`${c.speed}x SPEED`);
    this.hud.setCheats(tags);
  }

  /** A line in the event log from the game (a command's answer). */
  private sysLine(ok: boolean, text: string) {
    this.hud.event(`<span class="ev-sys${ok ? '' : ' bad'}">${escHtml(text)}</span>`, ok ? 9000 : 6000);
    if (!ok) this.sfx.denied();
  }


  /** The list under the chat box: commands matching what's typed, then their argument (players, guns, bot skills). */
  private cmdSuggest(s: Session, value: string): ChatSuggest[] {
    const net = s.net;
    const isHost = !net || net.match?.hostId === net.myId;
    const list = commandsFor(net ? 'online' : 'practice').filter((c) => c.scope === 'self' || isHost);
    const v = value.slice(1);
    const sp = v.indexOf(' ');
    const line = (c: (typeof list)[number]) =>
      `<b>/${c.name}</b>${c.usage ? ` <u>${escHtml(c.usage)}</u>` : ''}<small>${escHtml(c.desc)}</small>${c.scope === 'host' ? '<em>HOST</em>' : ''}`;
    if (sp < 0) {
      const k = v.toLowerCase();
      return list.filter((c) => c.name.startsWith(k)).slice(0, 9).map((c) => ({ html: line(c), insert: `/${c.name}${c.usage ? ' ' : ''}` }));
    }
    const c = list.find((x) => x.name === v.slice(0, sp).toLowerCase());
    if (!c?.arg) return [];
    const arg = v.slice(sp + 1).toLowerCase();
    let opts: { label: string; sub?: string }[];
    if (c.arg === 'gun') opts = CHEAT_GUNS.map((g) => ({ label: g.id, sub: g.name }));
    else if (c.arg === 'bots') opts = BOT_WORDS.map((w) => ({ label: w }));
    else if (c.arg === 'player' && net) opts = [...net.roster.values()].filter((r) => c.name !== 'tp' || r.id !== net.myId).map((r) => ({ label: r.name, sub: r.bot ? 'bot' : undefined }));
    else return [{ html: line(c), insert: value }];
    return opts
      .filter((o) => o.label.toLowerCase().startsWith(arg) || !!o.sub?.toLowerCase().replace(/[^a-z0-9]/g, '').startsWith(arg.replace(/[^a-z0-9]/g, '')))
      .slice(0, 9)
      .map((o) => ({ html: `<b>${escHtml(o.label)}</b>${o.sub ? `<small>${escHtml(o.sub)}</small>` : ''}`, insert: `/${c.name} ${o.label}` }));
  }

  /** Practice: the commands that make sense offline, run right here. */
  private practiceCmd(s: Session, text: string) {
    const cmd = parseCommand(text);
    const def = cmd && findCommand(cmd.name);
    if (!cmd || !def?.practice) return this.sysLine(false, `There's no /${cmd?.name ?? ''} in practice. Try /help`);
    const c = this.cheat;
    const say = (t: string) => this.hud.event(`<span class="ev-cmd">${escHtml(t)}</span>`, 6000);
    switch (def.name) {
      case 'help':
        return this.sysLine(true, `Practice: ${commandsFor('practice').map((x) => `/${x.name}`).join('  ')}`);
      case 'fly':
      case 'creative': // (practice has no damage: nothing but flying to switch on)
        c.fly = !c.fly;
        this.applyCheats(s);
        return say(`/${def.name} ${c.fly ? 'on' : 'off'}`);
      case 'speed': {
        const n = cmd.args[0] ? Number(cmd.args[0]) : 1;
        if (!Number.isFinite(n)) return this.sysLine(false, `Needs a number: /speed ${def.usage}`);
        c.speed = Math.round(Math.max(SPEED_RANGE[0], Math.min(SPEED_RANGE[1], n)) * 100) / 100;
        this.applyCheats(s);
        return say(c.speed === 1 ? '/speed back to normal' : `/speed ${c.speed}x`);
      }
      case 'give': {
        const gun = findGun(cmd.rest);
        if (!gun) return this.sysLine(false, cmd.rest ? `No gun called "${cmd.rest}"` : 'Which gun? /give <gun>');
        const slot = gun.class === 'pistol' ? 1 : 0;
        const ids: LoadoutIds = [...s.weapon.loadoutIds];
        ids[slot] = gun.id;
        s.weapon.setLoadout(ids, this.chosen(ids));
        this.applyCheats(s);
        this.wantSlot = slot;
        this.selectSlot(slot, true);
        this.onLoadoutChanged();
        return say(`/give ${gun.name}`);
      }
      case 'kill': {
        const sp = this.map.spawns[0]!;
        s.player.spawn(...sp.p, THREE.MathUtils.degToRad(sp.yaw));
        return say('/kill');
      }
    }
  }

  /**
   * Bottom HUD each frame (docs/design/HUD.md → Health, Weapon HUD): your head, the slot list and the
   * weapon in hand. Hud only touches the DOM when something changed.
   */
  private updateWeaponHud(s: Session) {
    const w = s.weapon;
    const look = this.vmLook();
    if (look && look.tex !== this.hudHeadTex) {
      this.hudHeadTex = look.tex;
      this.hud.setHead(headUrl(look.tex));
    }
    this.hud.setLoadout(w.loadout);
    this.hud.setAmmo(!!w.gun);
    this.hud.setFireMode(w.gun ? w.mode : '');
  }

  /** Current loadout ids (settings) — what the loadout screen shows as selected. */
  get loadoutIds(): LoadoutIds {
    return this.settings.loadout;
  }

  /** Called by the loadout screen. Saves the choice; applies now if allowed, otherwise on respawn. */
  pickLoadout(ids: LoadoutIds) {
    this.settings.loadout = oneTapLoadout(ids);
    const s = this.s;
    if (!s) return;
    if (s.kind === 'practice') {
      s.weapon.setLoadout(ids, this.chosen(ids));
      this.selectSlot(this.wantSlot, true);
    } else s.net?.sendLoadout(ids);
    this.onLoadoutChanged();
  }

  /** What you've put on a gun. */
  attachmentsFor(gunId: string): AttachmentSet {
    return this.settings.attachments[gunId] ?? NOTHING_ON;
  }
  /** What your choices put on these guns. */
  private chosen(ids: LoadoutIds): WeaponMods {
    return modsFor(makeLoadout(ids), this.settings.attachments);
  }

  /**
   * MODIFY: a part on a gun (null: off). Saved; a sight goes on at once, the rest online when the server says (MatchRoom
   * 'attach': now if you've just spawned, or with your next life).
   */
  pickAttachment(gunId: string, slot: AttSlot, id: string | null) {
    const att: GunAttachments = { ...this.settings.attachments, [gunId]: { ...this.attachmentsFor(gunId), [slot]: id ?? undefined } };
    this.settings.attachments = cleanAttachments(att);
    const s = this.s;
    if (s && !this.replay) {
      const own = this.specOwn?.weapon ?? s.weapon, want = modsFor(own.loadout, this.settings.attachments);
      const suppressed = own.suppressed, rail = own.st.rail[own.slot] ?? '';
      if (s.kind === 'practice') own.setMods(want);
      else own.setMods({ suppressed: own.st.suppressed, optic: want.optic, rail: own.st.rail });
      if (own === s.weapon) this.partsChanged(s, suppressed, rail);
      s.net?.sendAttach(this.settings.attachments);
    }
    this.onLoadoutChanged();
  }

  /** The gun you want in your hands, with what's on it now; heard and said if a part you had to screw on changed. */
  private partsChanged(s: Session, wasSuppressed: boolean, wasRail: string) {
    this.viewmodel.setParts(this.partsIn(s, this.wantSlot));
    const { suppressed } = s.weapon, rail = s.weapon.st.rail[s.weapon.slot] ?? '';
    if (suppressed === wasSuppressed && rail === wasRail) return;
    this.sfx.attach();
    if (suppressed !== wasSuppressed) this.hud.flashToast(`${ATTACHMENTS[SUPPRESSOR]!.name} ${suppressed ? 'on' : 'off'}`.toUpperCase());
    else this.hud.flashToast(`${ATTACHMENTS[rail || wasRail]!.name} ${rail ? 'on' : 'off'}`.toUpperCase());
  }
  private partsIn(s: Session, slot: number): Fitted {
    const { st } = s.weapon;
    return { optic: st.optic[slot] ?? '', rail: st.rail[slot] ?? '', suppressed: !!st.suppressed[slot] };
  }

  /** The reticle you see through a sight. Null: it has none. */
  reticleFor(opticId: string): ReticleChoice | null {
    return ATTACHMENTS[opticId]?.slot === 'optic' ? (this.settings.reticles[opticId] ?? (ATTACHMENTS[opticId]!.kind === 'scope' ? RED_CHEVRON : RED_DOT)) : null;
  }
  /** MODIFY: another shape or colour (only you see it). */
  pickReticle(opticId: string, r: Partial<ReticleChoice>) {
    const cur = this.reticleFor(opticId);
    if (!cur) return;
    this.settings.reticles = { ...this.settings.reticles, [opticId]: { ...cur, ...r } };
    this.onLoadoutChanged();
  }

  /** Health per player here (room setting online, 100 in practice). */
  get roomMaxHp(): number {
    return this.s?.maxHp ?? COMBAT.maxHp;
  }


  /** Loadout screen chip: in hand, waiting for the server, or on next respawn. */
  loadoutState(): 'ready' | 'pending' | 'equipping' {
    const s = this.s;
    if (!s || s.kind === 'practice') return 'ready';
    const mine = this.settings.loadout, own = this.specOwn?.weapon ?? s.weapon;
    if (own.loadoutIds.every((id, i) => id === mine[i]) && sameMods(own.st, this.chosen(mine))) return 'ready';
    const canNow = s.alive && !s.firedSinceSpawn && performance.now() - s.spawnedAt < LOADOUT_GRACE_MS;
    return canNow ? 'equipping' : 'pending';
  }

  /** Hook for main.ts (persist settings, refresh the loadout screen). */
  onLoadoutChanged: () => void = () => {};

  // ---------------------------------------------------------------- tick

  private tick(s: Session, dt: number) {
    const rp = this.replay; // (then you are a recording: your keys, your body and your gun come from it)
    if (rp) this.replayHands(s, rp);
    const inp: Pick<Input, 'tapped' | 'held' | 'fire' | 'ads'> = rp ? NO_HANDS : this.input;
    const p = s.player;
    const active = !this.paused;
    const live = active && s.alive && !this.frozen(s);
    const holdingGun = s.weapon.loadout[this.wantSlot]?.kind === 'gun';
    if (inp.tapped('aimToggle') && live && holdingGun) {
      this.aimToggle = !this.aimToggle;
      this.aimToggleSlot = this.wantSlot;
    }
    if (!live || !holdingGun || this.wantSlot !== this.aimToggleSlot) this.aimToggle = false;
    const aim = inp.ads || this.aimToggle;
    // Show off / ready up (F): ready up in the warmup, and always a look at the knife or the gun you're holding.
    const pressedF = inp.tapped('inspect');
    if (pressedF && live) this.viewmodel.inspect();
    // Warmup: tap F to ready up; the host keeps it held to start the match for everyone.
    const warm = s.net?.match?.phase === 'playing' ? s.net.match.warmup : undefined;
    if (warm === 1 && s.net) {
      const watching = !!s.net.roster.get(s.net.myId)?.spec;
      if (pressedF && active && !watching) {
        s.net.sendWarmupReady();
        this.warmHoldAt = s.net.isHost ? performance.now() : 0;
      }
      if (!inp.held('inspect') || !active) this.warmHoldAt = 0;
      if (this.warmHoldAt && performance.now() - this.warmHoldAt >= WARMUP_HOLD_MS) {
        this.warmHoldAt = 0;
        s.net.sendWarmupStart();
      }
    } else this.warmHoldAt = 0;
    if (inp.tapped('light') && live && s.weapon.st.rail[s.weapon.slot]) {
      this.railOn = !this.railOn;
      this.sfx.dry(); // click
    }
    const wInput: WeaponInput = {
      railOn: this.railOn,
      fire: live && inp.fire,
      alt: live && aim,
      reload: false, // (nothing to reload)
      toggleMode: live && inp.tapped('fireMode'),
      slot: this.specOwn ? this.specOwn.wantSlot : this.wantSlot, // (watching in first person: wantSlot is theirs)
    };
    const move: MoveInput = live
      ? {
          forward: (inp.held('forward') ? 1 : 0) - (inp.held('back') ? 1 : 0),
          right: (inp.held('right') ? 1 : 0) - (inp.held('left') ? 1 : 0),
          jump: inp.held('jump'),
          crouch: inp.held('crouch'),
          // Firing cancels sprint.
          sprint: inp.held('sprint') && !inp.fire,
          ads: aim && holdingGun,
          yaw: p.yaw,
          speedMul: speedMulOf(s.weapon.def, s.weapon.ads),
        }
      : { ...NEUTRAL, yaw: p.yaw, speedMul: speedMulOf(s.weapon.def, s.weapon.ads) };
    const jumpPressed = live && inp.tapped('jump'), seq = ++s.seq;
    move.gravity = ONETAP.gravity; // (the server does the same)
    if (rp) rp.body(p);
    else p.tick(move, jumpPressed, dt);
    if (s.alive) wade(OWN_FEET, p.feet.x, p.feet.y, p.feet.z, dt);
    const wet = underWater(p.feet.x, p.feet.y + 0.1, p.feet.z); // (wading has its own sounds)

    if (s.net && !rp) {
      if (s.pending.length < MAX_PENDING) s.pending.push({ seq, move: { ...move }, jumpPressed });
      s.net.sendInput(
        encodeInput(seq, move, jumpPressed, p.pitch, {
          fire: wInput.fire,
          alt: wInput.alt,
          reload: wInput.reload,
          toggleMode: wInput.toggleMode,
          slot: wInput.slot,
          railOn: wInput.railOn,
          renderTick: s.remotes?.renderTick ?? 0,
        }),
      );
    }

    if (p.move.jumped) this.sfx.jump();
    if (p.move.slid) this.sfx.slide();
    if (p.landed > 0) {
      if (!wet) this.sfx.land(p.landed, this.underfoot(s));
      this.landDip = Math.min(0.12, p.landed * 0.008);
      this.viewmodel.onLand(p.landed);
      this.stepDist = 0; // (the next foot is a whole stride away)
    }
    if (p.move.grounded && !p.move.crouched && p.horizontalSpeed > 3) {
      this.stepDist += p.horizontalSpeed * dt;
      if (this.stepDist > STEP) {
        this.stepDist = 0;
        this.viewmodel.onStep();
        if (!wet) this.sfx.step(this.underfoot(s), p.horizontalSpeed > 5.5);
      }
    }
    // Practice: respawn locally if we fall out. Online: the server does it.
    if (s.kind === 'practice' && p.feet.y < -25) {
      const sp = this.map.spawns[0]!;
      p.spawn(...sp.p, THREE.MathUtils.degToRad(sp.yaw));
    }

    // Weapon: shared deterministic sim (same seed as the server) + local feedback.
    const w = this.specOwn?.weapon ?? s.weapon; // (watching in first person: s.weapon is theirs, mirrored)
    const res = rp ? rp.weapon(w) : w.tick(
      dt,
      wInput,
      {
        eye: p.eyeNow(this.tmpEye),
        yaw: p.yaw,
        pitch: p.pitch,
        speed: p.horizontalSpeed,
        grounded: p.move.grounded || p.move.flying, // flying counts as standing (the server does the same)
        crouched: p.move.crouched,
        sprinting: p.move.sprinting,
        exclude: p.colliderHandle,
        playerId: s.net?.myId ?? 1,
        seq,
        infAmmo: true,
        steadyAir: true,
      },
      (id, _head, dmg) => s.targets?.damage(id, dmg) ?? false,
      s.remotes ? (o, d, maxT, pad) => s.remotes!.hitTest(o, d, maxT, pad) : null,
    );
    if (res.dry) this.sfx.dry(s.weapon.def.id);
    if (res.modeChanged) this.hud.flashToast(s.weapon.mode.toUpperCase());
    if (res.results.length) s.firedSinceSpawn = true;
    if (res.swing) {
      this.viewmodel.onSwing(res.swing === 'stab');
      this.sfx.swing(s.weapon.def.id, res.swing === 'stab');
    }
    for (const shot of res.results) {
      if (!shot.melee) {
        const muzzle = this.muzzleWorld(), id = s.weapon.def.id;
        this.viewmodel.onShot();
        this.sfx.shot(id, s.weapon.suppressed);
        this.ownShot(s);
        this.muzzleLight(muzzle, id, s.weapon.suppressed);
        this.effects.tracer(muzzle, shot.end, true, s.weapon.suppressed);
      }
      if (s.kind === 'practice' && !shot.melee) {
        this.prac.shots++;
        if (shot.targetId !== null) {
          this.prac.hits++;
          if (shot.head) this.prac.heads++;
        }
      }
      // Dummies move and fall over: a hit puff, but no bullet hole stuck in the air.
      if (shot.melee) this.bladeHits(s, shot, res.swing === 'stab');
      else if (shot.normal && shot.targetId !== null) this.effects.impact(shot.end, shot.normal, 0xe8553e, false);
      else if (shot.normal) this.bulletHits(s, shot.origin, shot.end, shot.normal.x, shot.normal.y, shot.normal.z, s.weapon.def.id);
      if (shot.playerId !== null) {
        // Predicted hit on another player: instant feedback, the server confirms damage.
        this.lastPredictedHit = performance.now();
        this.hud.hit(shot.head);
        this.sfx.hit(shot.head);
        this.effects.bodyHit(shot.end, shot.dir, skinStore.palette(shot.playerId), shot.head, IMPACT[s.weapon.def.id] ?? 1);
      }
      if (shot.targetId !== null) {
        this.hud.hit(shot.head);
        this.sfx.hit(shot.head);
        if (shot.killed) {
          this.score++;
          this.hud.setScore(this.score);
          this.sfx.kill();
          this.hud.hit(shot.head, true);
          if (shot.melee) this.viewmodel.onKnifeKill();
          this.hud.flashToast(shot.head ? 'HEADSHOT' : shot.melee ? 'KNIFED' : 'ELIMINATED', shot.head);
        }
      }
    }

    s.targets?.tick(dt);
    s.physics.step();
    this.record(s, res, pressedF && live);
  }

  /**
   * Your blade lands on somebody or something. The server (and the marker) had it the moment you clicked; what you see
   * and hear of it waits for the blade to get there: it sticks for a moment, and the picture jolts.
   */
  private bladeHits(s: Session, shot: ShotResult, stab: boolean) {
    const body = shot.playerId !== null || shot.targetId !== null;
    if (!body && !shot.normal) return;
    const at = this.viewmodel.bladeLands(), n = shot.normal;
    this.sfx.knifeHit(body ? (stab ? 'flesh_deep' : 'flesh') : 'wall', at * 0.75);
    const l = !body && n ? s.physics.land(shot.origin, shot.end, n) : null, mark = l && { ...l, at: l.at.clone(), n: l.n.clone() };
    window.setTimeout(() => {
      if (this.s !== s) return;
      this.joltView(stab ? 0.8 : 0.5);
      if (mark) this.effects.slash(mark.at, mark.n, mark.surface, (stab ? 0 : 0.9) + (Math.random() - 0.5) * 0.8, mark.color);
      else if (shot.targetId !== null) this.effects.impact(shot.end, shot.dir.clone().negate(), 0xe8553e, false);
    }, at * 1000);
  }


  /** Kill feed, cube burst, my death (killcam + card) or my kill (skill pop-ups). */
  private onDeath(s: Session, m: DeathMsg) {
    const net = s.net!;
    const me = net.myId;
    const respawnAt = performance.now() + COMBAT.respawnTime * 1000;
    this.respawnAt.set(m.victim, respawnAt);
    if (m.killer && m.killer !== m.victim) {
      if (m.victim === me) this.killedBy.set(m.killer, (this.killedBy.get(m.killer) ?? 0) + 1);
      else if (m.killer === me) this.killedWho.set(m.victim, (this.killedWho.get(m.victim) ?? 0) + 1);
    }
    this.announcer.onDeath(m, net.roster, me);
    const knifed = isMelee(m.weapon), own = !m.killer || m.killer === m.victim;
    if (knifed && !own) {
      // Their knife goes round the hand once (yours, or whoever's eyes you're watching through: on screen).
      if (m.killer === me || (this.specOwn && m.killer === this.specId)) this.viewmodel.onKnifeKill();
      else s.remotes?.knifeKill(m.killer);
    }
    this.effects.cubeBurst(new THREE.Vector3(m.x, m.y, m.z), skinStore.palette(m.victim), 1, this.shovedBy(s, m, own), m.head);
    if (knifed && !own && m.killer !== me) this.sfx.knifeHit('flesh_deep', 0, m);
    if (m.victim !== me) s.remotes?.markDead(m.victim); // gone with the burst, not 100 ms later when the snapshots get there

    if (m.victim === me) {
      s.alive = false;
      s.hp = 0;
      s.lastKiller = m.killer;
      s.death = { killer: m.killer, at: new THREE.Vector3(m.x, m.y, m.z), respawnAt, t: performance.now() };
      this.killcamYaw = s.player.yaw;
      this.killcamPitch = 0;
      this.hud.setHealth(0, s.maxHp);
      this.announcer.deathCard(m, net.roster, me);
      if (this.killcamNums && this.killcamNums[0] === m.killer) this.announcer.killcamStats(this.killcamNums, s.maxHp);
      this.killcamNums = null;
      s.remotes?.setHighlight(m.killer !== me ? m.killer : 0);
      this.sfx.land(12);
      return;
    }
    if (m.killer === me) {
      const now = performance.now();
      s.kills = s.kills.filter((k) => now - k.t < 4000);
      s.kills.push({ t: now });
      const tags: string[] = [];
      if (knifed) tags.push('KNIFED');
      else if (m.head) tags.push('HEADSHOT');
      if (s.lastKiller === m.victim) {
        tags.push('REVENGE');
        s.lastKiller = 0;
      }
      const f = s.player.feet;
      if (Math.hypot(m.x - f.x, m.z - f.z) > 35) tags.push('LONGSHOT');
      this.hud.flashToast(tags.length ? tags.join(' · ') : 'ELIMINATED', m.head);
      this.sfx.kill();
      if (!own) this.hud.hit(m.head, true);
    } else if (m.assist === me) {
      this.hud.flashToast('ASSIST');
    }
  }

  /** Which way whatever killed them threw them (m/s): along the bullet, harder for the big ones. */
  private shovedBy(s: Session, m: DeathMsg, own: boolean): THREE.Vector3 | undefined {
    const def = WEAPONS[m.weapon];
    if (own || !def) return undefined;
    const from = m.killer === s.net!.myId ? s.player.feet : s.remotes?.positionOf(m.killer);
    if (!from) return undefined;
    const v = this.push.set(m.x - from.x, m.y - from.y, m.z - from.z), d = v.length();
    if (d < 0.05) return undefined;
    const hard = def.kind === 'gun' ? (def.class === 'sniper' ? 7 : 2.6 + 3 * kickOf(def.id)) : 2.5;
    return v.multiplyScalar(hard / d);
  }

  /** Another player's shot: tracer from their gun, impact, distance-attenuated sound. */
  private remoteShot(shooterId: number, m: ShotMsg) {
    const s = this.s;
    if (!s?.remotes) return;
    if (this.specOwn && shooterId === this.specId) return this.specShot(s, m);
    const start = new THREE.Vector3(m[0], m[1], m[2]);
    const end = new THREE.Vector3(m[3], m[4], m[5]);
    const from = s.remotes.positionOf(shooterId);
    if (from) start.set(from.x, from.y + 1.35, from.z).lerp(start, 0.25); // start near their avatar's gun
    s.remotes.onShot(shooterId);
    const gun = s.remotes.weaponOf(shooterId), quiet = s.remotes.suppressedOf(shooterId);
    // Minimap: whoever fires shows up for a moment (owner), unless it's quiet.
    if (!quiet && shooterId !== s.net?.myId) this.hud.minimap?.ping(shooterId);
    this.effects.tracer(start, end, false, quiet);
    this.bulletHits(s, this.shotFrom.set(m[0], m[1], m[2]), end, m[6], m[7], m[8], gun);
    // Positional: panned toward the shooter, quieter and duller with distance.
    const at = from ?? start;
    this.muzzleLight(start, gun, quiet);
    this.sfx.shotAt(at.x, at.y + 1.4, at.z, this.camera.position.distanceTo(at), gun, quiet);
  }

  /**
   * World-space tracer origin that lines up with the viewmodel's barrel tip ON SCREEN.
   * The viewmodel uses its own camera/FOV, so we project its muzzle to NDC and cast that
   * screen point into the world camera, 1.2 m out — bullets visibly leave the barrel.
   */
  private muzzleWorld(): THREE.Vector3 {
    // Scoped: the viewmodel is hidden — bullets leave from just under the scope's centre.
    if (this.scoped) return new THREE.Vector3(0, -0.06, -1.2).applyQuaternion(this.camera.quaternion).add(this.camera.position);
    const ndc = this.viewmodel.muzzleNDC(new THREE.Vector3());
    const p = new THREE.Vector3(ndc.x, ndc.y, 0.5).unproject(this.camera);
    const dir = p.sub(this.camera.position).normalize();
    return this.camera.position.clone().addScaledVector(dir, 1.2);
  }


  private setStats(on: boolean) {
    this.showStats = on;
    this.perf.detail = on;
    this.hud.perf.show(on);
  }

  /** The F3 panel: the frame figures are its own (Perf); the counters around them come from here. */
  private updateStats(s: Session, now: number) {
    const p = this.hud.perf;
    if (!p.update(now, this.perf)) return;
    const gl = this.renderer.gl;
    p.loaded(gl.info.programs?.length ?? 0, gl.info.memory.textures, gl.info.memory.geometries);
    p.set('res', `${gl.domElement.width}×${gl.domElement.height} at ${this.renderer.pixelRatio.toFixed(2)}x, ${this.settings.quality}${this.renderer.plain ? ', less spray' : ''}`);
    p.set('card', (this.gpuName ||= gpuName(gl.getContext() as WebGL2RenderingContext)));
    const f = s.player.feet, m = s.player.move;
    p.set('pos', `${f.x.toFixed(1)} ${f.y.toFixed(1)} ${f.z.toFixed(1)}  ${m.grounded ? 'ground' : 'air'}${m.crouched ? ', crouched' : ''}`);
    const players = (s.remotes?.count ?? 0) + 1;
    p.set('scene', `${players} player${players > 1 ? 's' : ''}, ${this.sfx.playing} sounds`);
    p.online(!!s.net);
    if (!s.net) return;
    const t = s.net.traffic, seen = this.netSeen;
    p.set('ping', `${s.net.pingMs.toFixed(0)} ms, give or take ${s.net.jitterMs.toFixed(0)}`);
    p.set('predict', `${s.pending.length} unconfirmed, off by ${(this.lastErr * 100).toFixed(1)} cm`);
    // Rates: over about a second. (A new game's counters start again from 0.)
    const secs = (now - seen.t) / 1000;
    if (secs < 1 && t.msgs >= seen.msgs) return;
    if (secs < 5 && t.msgs >= seen.msgs) {
      p.set('traffic', `in ${((t.in - seen.in) / 1024 / secs).toFixed(1)}, out ${((t.out - seen.out) / 1024 / secs).toFixed(1)} KB/s, ${((t.msgs - seen.msgs) / secs).toFixed(0)} msg/s`);
      p.set('snaps', `${((t.snaps - seen.snaps) / secs).toFixed(0)}/s, longest wait ${t.snapGap.toFixed(0)} ms`);
    }
    seen.t = now;
    seen.in = t.in;
    seen.out = t.out;
    seen.msgs = t.msgs;
    seen.snaps = t.snaps;
    t.snapGap = 0;
  }
}

