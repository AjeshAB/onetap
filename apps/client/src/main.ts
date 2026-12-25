import './style.css';
import './render/DarkDesat.ts'; // darkness desaturation: patches the shared shader chunk before anything compiles
import { MATCH, MAX_PLAYERS, ONETAP, WEAPONS, initPhysics, mapAt, mapById, roomPlayers, sanitizeName } from '@blockops/shared';
import { ONETAP_ART, PlayTablet, type HostOptions, type PlayHost } from './ui/PlayTablet.ts';
import type { MapPick } from './ui/MapPicker.ts';
import { enhanceSelects } from './ui/Dropdown.ts';
import { MenuMusic } from './audio/MenuMusic.ts';
import { Game } from './game/Game.ts';
import { Lobby, type NetSession } from './net/Net.ts';
import { LoadoutPanel } from './ui/LoadoutPanel.ts';
import { Locker } from './ui/Locker.ts';
import { skinStore } from './net/Skins.ts';
import type * as THREE from 'three';
import { nudgeSensitivity, parseSensitivity, sensToSlider, sliderToSens } from './ui/sensitivity.ts';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from './ui/settings.ts';
import { defaultBinds, isBound, type Binds } from './input/keybinds.ts';
import { readKeyboard, setHintBinds } from './ui/keyHints.ts';
import { KeybindForm } from './ui/KeybindForm.ts';
import { segSlider } from './ui/Segments.ts';
import { UiSfx } from './audio/UiSfx.ts';
import { TabletNav } from './ui/TabletNav.ts';
import { mapVariants } from './ui/MapPicker.ts';
import { runJobs, twoFrames, idle, wait, type Progress } from './assets/Preload.ts';
import { preloadImage } from './assets/Cache.ts';
import { warmHud } from './ui/WarmHud.ts';
import { attachmentIcon, warmPictures, weaponIcon, weaponPreview, weaponSilhouette } from './ui/WeaponIcons.ts';
import { preloadWeaponFiles } from './render/WeaponModels.ts';
import { preloadMapAssets } from './render/MapBuilder.ts';
import { preloadAcoustics } from './audio/Acoustics.ts';
import { preloadClub } from './audio/ClubMusic.ts';
import { preloadSteps, preloadWading } from './audio/Sfx.ts';
import { modelFilesFor } from './game/WeaponCatalog.ts';
import { replayStore } from './replay/store.ts';
import { ReplayPlayer } from './replay/ReplayPlayer.ts';
import { ReplayBar } from './ui/ReplayBar.ts';
import { ReplaysTab } from './ui/ReplaysTab.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** What the loading tablet shows while joining a match (index.html `blockopsLoading.open`). */
interface LoadCard {
  label?: string;
  mode?: string;
  map?: string;
  sub?: string;
  art?: string;
  /** Facts under the name: [icon, text]; icons: day, night, size, players. */
  meta?: [string, string][];
}
/** The loading tablet (plain HTML in index.html): real steps once the game code runs, and again for every match. */
const loading = (window as unknown as {
  blockopsLoading?: { step(v: number, text?: string): void; done(): void; close(): void; open(info?: LoadCard): void; info(info: LoadCard): void };
}).blockopsLoading;
loading?.step(0.82, 'Setting up');

const canvas = $<HTMLCanvasElement>('game');
const settings = loadSettings();
const game = new Game(canvas, settings);
const lobby = new Lobby();
setHintBinds(settings.binds);

// ------------------------------------------------------------------ elements
const menu = $('menu');
const nameInput = $<HTMLInputElement>('player-name');
const serverStatus = $('server-status');
const restartBtn = $<HTMLButtonElement>('restart-match');
const playBtn = $<HTMLButtonElement>('play');
const leaveBtn = $<HTMLButtonElement>('leave');
const copyBtn = $<HTMLButtonElement>('copy-code');

// ------------------------------------------------------------------ settings form
const sens = $<HTMLInputElement>('sens'), sensBox = $<HTMLInputElement>('sens-box');
const fov = $<HTMLInputElement>('fov');
const quality = $<HTMLSelectElement>('quality');
const vol = $<HTMLInputElement>('vol');
const musicVol = $<HTMLInputElement>('music');
const showfps = $<HTMLInputElement>('showfps');
const outs = { fov: $('fov-out'), vol: $('vol-out'), music: $('music-out') };
// Sliders as rows of blocks (owner: segmented bars everywhere); the range inputs stay underneath.
const segSync = [sens, fov, vol, musicVol].map((el) => segSlider(el, 20));
// Graphics: four buttons instead of a dropdown; the hidden select stays the source of truth.
const qualityChoice = $('quality-choice');
const qualityNote = $('quality-note');
const QUALITY_NOTE: Record<Settings['quality'], string> = {
  auto: 'Turns detail down on its own to stay smooth',
  high: 'Everything on: shadows, reflections, the works',
  medium: 'Fewer shadows and effects',
  low: 'For older laptops: smooth over pretty',
};
qualityChoice.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-v]');
  if (!b || quality.value === b.dataset.v) return;
  quality.value = b.dataset.v!;
  quality.dispatchEvent(new Event('input'));
});
$('settings-reset').addEventListener('click', () => {
  const d = DEFAULT_SETTINGS;
  game.settings.sensitivity = d.sensitivity;
  fov.value = String(d.fov);
  quality.value = d.quality;
  vol.value = String(d.volume);
  musicVol.value = String(d.musicVolume);
  showfps.checked = d.showStats;
  onSettingsChange();
});

// The keys (made here, before the tablet: its listeners have to come first).
const setBinds = (binds: Binds) => {
  game.settings.binds = binds;
  setHintBinds(binds);
  onSettingsChange();
};
const keybindForm = new KeybindForm($('keybinds'), () => game.settings.binds, setBinds);
$('keys-reset').addEventListener('click', () => {
  setBinds(defaultBinds());
  keybindForm.clearNote();
});

function syncForm(s: Settings) {
  sens.value = String(sensToSlider(s.sensitivity));
  sensBox.value = s.sensitivity.toFixed(2);
  fov.value = String(s.fov);
  quality.value = s.quality;
  vol.value = String(s.volume);
  musicVol.value = String(s.musicVolume);
  showfps.checked = s.showStats;
  outs.fov.textContent = `${s.fov}°`;
  outs.vol.textContent = `${Math.round(s.volume * 100)}%`;
  outs.music.textContent = s.musicVolume > 0 ? `${Math.round(s.musicVolume * 100)}%` : 'Off';
  for (const sync of segSync) sync();
  for (const b of qualityChoice.querySelectorAll<HTMLElement>('button')) b.classList.toggle('on', b.dataset.v === s.quality);
  qualityNote.textContent = QUALITY_NOTE[s.quality];
  keybindForm.sync();
}
function onSettingsChange() {
  const s: Settings = {
    ...game.settings,
    fov: Number(fov.value),
    quality: quality.value as Settings['quality'],
    volume: Number(vol.value),
    musicVolume: Number(musicVol.value),
    showStats: showfps.checked,
  };
  saveSettings(s);
  syncForm(s);
  game.applySettings(s);
  menuMusic.setVolume(s.musicVolume);
  syncMusic();
}
// Sensitivity isn't read back from the form: the slider and the box round it, and a converted value isn't round.
const setSens = (v: number) => {
  game.settings.sensitivity = v;
  onSettingsChange();
};
sens.addEventListener('input', () => setSens(sliderToSens(Number(sens.value))));
sens.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  setSens(nudgeSensitivity(game.settings.sensitivity, e.key === 'ArrowRight' ? 1 : -1));
});
sensBox.addEventListener('change', () => setSens(sensBox.value === game.settings.sensitivity.toFixed(2) ? game.settings.sensitivity : parseSensitivity(sensBox.value, game.settings.sensitivity)));
sensBox.addEventListener('keydown', (e) => { if (e.key === 'Enter') sensBox.blur(); });
for (const el of [fov, quality, vol, musicVol, showfps]) el.addEventListener('input', onSettingsChange);
syncForm(settings);
void readKeyboard(() => syncForm(game.settings));

// ------------------------------------------------------------------ character (locker + stage)
const locker = new Locker(
  {
    settings: game.settings,
    save: () => saveSettings(game.settings),
    onChange: (choice) => game.session?.sendSkin(choice),
  },
  $('skin-grid'),
  $('stage'),
  $('skin-arms'),
  $('locker-msg'),
  $<HTMLInputElement>('skin-file'),
  menu,
);
// First-person arms wear your look: the locker's choice offline; online what the room has for you (your skin as the
// server echoed it). Recomputed only when something changes (no per-frame allocation).
let armsLook: { tex: THREE.Texture; slim: boolean } | null = null;
let armsKey = [-1, -1, null as unknown];
game.armsLook = () => {
  const net = game.session;
  const id = net ? net.myId : -1;
  if (armsKey[0] !== skinStore.version || armsKey[1] !== id || armsKey[2] !== locker.current) {
    armsKey = [skinStore.version, id, locker.current];
    armsLook = net ? skinStore.look(id) : locker.current;
  }
  return armsLook;
};
const stageLoadoutText = $('stage-loadout-text');
function syncStageWeapon() {
  const [p, sec] = game.settings.loadout;
  locker.stage.setWeapon(p);
  stageLoadoutText.textContent = `${WEAPONS[p]?.name ?? p} · ${WEAPONS[sec]?.name ?? sec}`;
}
syncStageWeapon();
// (The stage renders only while the tablet's CHARACTER tab is showing: see the menu tablet below.)

// Settings / help modals.
const modals = [$('settings-modal'), $('help-modal')];
const openModal = (m: HTMLElement) => {
  // The settings form may be on the tablet's SETTINGS tab: bring it home first.
  if (m === modals[0] && !m.contains(settingsForm)) m.querySelector('.modal-card')!.append(settingsForm);
  for (const x of modals) x.hidden = x !== m;
};
/** The settings form (sliders, graphics, stats): one copy, shown in the Settings window or on the tablet. */
const settingsForm = document.querySelector<HTMLElement>('#settings-modal .settings')!;
void openModal; // the settings / help windows now live on the tablet's tabs
// Custom dropdowns (tablet style) over every menu <select>; the selects stay the source of truth.
enhanceSelects(document.querySelectorAll<HTMLSelectElement>('#menu select:not(#quality)'));
for (const m of modals) {
  m.addEventListener('click', (e) => {
    if (e.target === m || (e.target as HTMLElement).closest('[data-close]')) m.hidden = true;
  });
}

nameInput.value = settings.playerName;
nameInput.addEventListener('input', () => {
  game.settings.playerName = nameInput.value;
  saveSettings(game.settings);
});
const playerName = () => sanitizeName(nameInput.value, `Player${Math.floor(Math.random() * 900 + 100)}`);

// Invite links: ?room=CODE pre-fills the join box on the PLAY tab.
const invite = (new URLSearchParams(location.search).get('room') ?? '').toUpperCase().slice(0, 5);

// ------------------------------------------------------------------ menu music
// The 8-bit theme plays on the main menu (not the pause screen, not in a match). Browsers only allow audio after a
// click or key press, so the first one anywhere unlocks it.
const menuMusic = new MenuMusic(() => game.sfx.musicOut());
menuMusic.setVolume(settings.musicVolume);
function syncMusic() {
  menuMusic.setPlaying(!menu.hidden && !game.inMatch && game.settings.musicVolume > 0);
}
const unlockAudio = () => {
  game.sfx.unlock();
  // resume() is async: try again a moment later if the context wasn't running yet
  syncMusic();
  setTimeout(syncMusic, 150);
};
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);
new MutationObserver(syncMusic).observe(menu, { attributes: true, attributeFilter: ['hidden'] });
setInterval(syncMusic, 1000); // catches match start / leave without hooking every path

// ------------------------------------------------------------------ menu screens
/**
 * Back to the main menu: the tablet, on its PLAY tab (owner, 2026-12-14: everything is on the tablet). In a match the
 * tablet opens on MATCH from the Esc path instead, so this does nothing there.
 */
function showMenu() {
  if (game.inMatch) return;
  menu.hidden = false;
  nameInput.readOnly = false;
  nameInput.title = '';
  syncStageWeapon();
  playTablet.refresh();
  loadoutPanel.openTab(loadoutPanel.open ? loadoutPanel.tab : 'play');
  syncOnline(); // back on the menu: the CONNECTING cover if the server's out of reach
}

function showError(msg: string) {
  // On whichever of PLAY / HOST you're on (joining by code and hosting are on HOST).
  playTablet.setError(msg);
  hostTablet.setError(msg);
  if (msg && loadoutPanel.open && !game.inMatch && loadoutPanel.tab !== 'host') loadoutPanel.showTab('play');
}

let busy = false;
function setBusy(b: boolean) {
  busy = b;
  playTablet.root.classList.toggle('busy', b);
  hostTablet.root.classList.toggle('busy', b);
}

// Watchers aren't pushed into fullscreen (Input.skipFullscreen).
game.input.skipFullscreen = () => !!game.session?.spectating;

/**
 * A spectator keeps their mouse (owner, 2026-12-23: they switch between tabs a lot, and having it swallowed is a pain). No
 * RESUME either: the view is just there. The keys work as they are (Input.keysOnly), Esc brings the tablet up and away.
 */
const watching = () => !!game.session?.spectating;
game.input.keysOnly = () => game.inMatch && watching() && !loadoutPanel.open && !devPanel?.open && !game.inResults;
/** The spectator's view, with nothing over it. */
function watch() {
  menu.hidden = true;
  devPanel?.setOpen(false);
  if (loadoutPanel.open) loadoutPanel.setOpen(false);
  game.setPaused(false);
  if (document.pointerLockElement) document.exitPointerLock();
}
game.onWatching = (on) => {
  if (matchLoading || game.inResults) return; // (lockOrPause, and the end of the results, look for themselves)
  if (on) return watch();
  // Playing: the mouse is on its way (JOIN GAME takes it), or it needs a click of its own.
  window.setTimeout(() => {
    if (!game.inMatch || game.inResults || watching() || game.input.locked || loadoutPanel.open) return;
    game.setPaused(true);
    loadoutPanel.openTab('match');
  }, 500);
};
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape' || !game.input.keysOnly() || game.input.typing) return;
  e.preventDefault();
  e.stopImmediatePropagation(); // (or the tablet's own Esc, next in line, would shut it again)
  saveSettings(game.settings);
  loadoutPanel.openTab('match');
}, true);
// The pointer goes away over the game when it's left alone, as over a film.
let pointerIdle = 0;
window.addEventListener('mousemove', () => {
  document.body.classList.remove('pointer-idle');
  window.clearTimeout(pointerIdle);
  if (watching()) pointerIdle = window.setTimeout(() => document.body.classList.toggle('pointer-idle', game.input.keysOnly()), 2000);
});

const lock = () => {
  game.sfx.unlock();
  if (watching()) return watch();
  void game.input.lock();
};

// Safety net for browsers without Keyboard Lock (and before the first click): Ctrl+W during a match asks
// "Leave site?" instead of closing the tab. Skipped for the dev server's own full reloads.
let devReload = false;
import.meta.hot?.on('vite:beforeFullReload', () => (devReload = true));
window.addEventListener('beforeunload', (e) => {
  if (!game.inMatch || game.replaying || devReload) return;
  e.preventDefault();
  e.returnValue = '';
});

/** DEV-only F4 tuning panel (see bottom of file); null in production builds. */
let devPanel: { open: boolean; setOpen(v: boolean): void } | null = null;

/** Loadout picker (B / death screen). Takes the mouse like the tuning panel; the game keeps running behind it. */
const loadoutPanel = new LoadoutPanel({
  current: () => game.loadoutIds,
  onPick: (ids) => game.pickLoadout(ids),
  attachments: (gun) => game.attachmentsFor(gun),
  pickAttachment: (gun, slot, id) => game.pickAttachment(gun, slot, id),
  reticle: (optic) => game.reticleFor(optic),
  pickReticle: (optic, r) => game.pickReticle(optic, r),
  state: () => game.loadoutState(),
  maxHp: () => game.roomMaxHp,
  enabled: () => !game.replaying,
  isLoadoutKey: (code) => isBound(game.settings.binds, 'loadout', code),
  board: () => (game.inMatch ? game.scoreboard() : null),
  practice: () => (game.inMatch ? game.practiceInfo() : null),
  match: () => {
    if (!game.inMatch) return null;
    const net = game.session;
    return { online: !!net, roomName: net?.roomName ?? '', code: net?.code ?? '', isHost: !!net?.isHost, watching: !!net?.spectating, canWatch: !net?.match?.noWatch,
      // Anyone else playing (bots count)? Alone with no bots there's nobody to watch.
      others: !!net && [...net.roster.values()].some((r) => r.id !== net.myId && !r.spec) };
  },
  needsFullscreen: () => game.input.wantsFullscreen,
  matchAction: (a) => {
    // FULLSCREEN first where the browser can (it then reads RESUME), so resuming is always one click.
    if (a === 'resume') {
      if (game.input.wantsFullscreen) game.input.fullscreen();
      else loadoutPanel.toggle();
    }
    else if (a === 'leave') {
      loadoutPanel.setOpen(false);
      leaveBtn.click();
    } else if (a === 'spec') {
      const was = watching();
      game.session?.toggleSpec();
      loadoutPanel.setOpen(false);
      game.setPaused(false);
      if (was) void game.input.lock(); // (into the game: the mouse is taken now, while it's still this click)
      // Turned down (no free slot, nobody to watch): as it was.
      window.setTimeout(() => {
        if (!game.inMatch || game.inResults || watching() !== was) return;
        if (was) watch();
        else if (!game.input.locked && !loadoutPanel.open) loadoutPanel.openTab('match');
      }, 1500);
    } else if (a === 'restart') {
      game.session?.restartMatch();
      loadoutPanel.toggle();
    } else if (a === 'invite') copyBtn.click();
  },
  settingsForm: () => {
    syncForm(game.settings);
    return settingsForm;
  },
  menu: () => !game.inMatch,
  menuBack: (tab) => {
    const t = tab === 'host' ? hostTablet : playTablet;
    if (t.atHome) return false;
    t.back();
    return true;
  },
  unlock: () => {
    if (game.inMatch) menu.hidden = true;
    if (document.pointerLockElement) document.exitPointerLock();
  },
  relock: () => {
    saveSettings(game.settings);
    if (!game.inMatch) return syncStageWeapon();
    if (game.inResults) return; // the results tablet keeps the mouse
    if (watching()) return watch();
    lock();
    window.setTimeout(() => {
      if (!game.input.locked && !loadoutPanel.open && !devPanel?.open && game.inMatch && !game.inResults) {
        game.setPaused(true);
        loadoutPanel.openTab('match');
      }
    }, 300);
  },
});
// Tablet feel (owner): every control reachable by keyboard (arrows, Enter, Q / E for tabs) and a sound for each action.
const uiSfx = new UiSfx(() => game.sfx.musicOut());
new TabletNav($('loadout'), uiSfx, () => loadoutPanel.open);
game.onLoadoutChanged = () => {
  saveSettings(game.settings);
  syncStageWeapon();
  if (loadoutPanel.open) loadoutPanel.refresh();
  // The server may answer a moment later ("Equipping…" → "In your hands now.").
  window.setTimeout(() => loadoutPanel.open && loadoutPanel.refresh(), 400);
};

game.input.onLockChange = (locked) => {
  if (locked) {
    menu.hidden = true;
    game.setPaused(false);
    devPanel?.setOpen(false);
    if (loadoutPanel.open) loadoutPanel.setOpen(false);
  } else if (devPanel?.open || loadoutPanel.open) {
    // An overlay took the mouse: keep the game running and visible behind it.
  } else if (game.inMatch && game.inResults) {
    // Between matches: the mouse is free for the results tablet (map vote); nothing else opens.
  } else if (game.inMatch && watching()) {
    // A spectator's mouse is their own: the view stays.
  } else if (game.inMatch) {
    // Esc in a match: the tablet on its MATCH tab (resume, invite, leave) + LOADOUT + SETTINGS.
    game.setPaused(true);
    saveSettings(game.settings);
    loadoutPanel.openTab('match');
  } else {
    game.setPaused(true);
    saveSettings(game.settings);
    syncForm(game.settings);
    showMenu();
  }
};

// Results between matches: free the mouse for the results tablet; when the next match starts, the Esc tablet offers
// RESUME (taking the mouse back needs a click).
game.onResultsPhase = (on) => {
  if (on) {
    // The one tablet opens on RESULTS (MAP VOTE next to it; MATCH / LOADOUT / SETTINGS still there).
    loadoutPanel.openTab('results');
    if (document.pointerLockElement) document.exitPointerLock();
  } else if (game.inMatch && watching()) watch();
  else if (!game.input.locked && game.inMatch) {
    game.setPaused(true);
    loadoutPanel.openTab('match');
  }
};

// Map vote moved the room: rejoin the same code on the new map, keeping the host role. The results
// tablet stays up ("MOVING TO …") until we're in, then the Esc tablet offers RESUME (the mouse needs a click).
loadoutPanel.attachResults(game.hud.results);

game.onMigrate = async (m) => {
  const opts = { ...joinOpts(), wasHost: m.wasHost, spectate: m.spec === true };
  await game.leave(true); // keep the results tablet ("MOVING TO …") up while we reconnect
  menu.hidden = true;
  const next = runJobs(game.matchJobs({ map: m.map, time: m.time }), undefined, 20_000);
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, i === 0 ? 900 : 600)); // the old room closes, then the new one opens
    if (i === 0) await next; // the next map's files (usually already warm from the menu)
    try {
      const net = await lobby.join(m.code, opts);
      await game.startOnline(net);
      net.sendSkin(locker.choice());
      history.replaceState(null, '', `?room=${net.code}`);
      game.hud.hideResults();
      if (watching()) return watch();
      game.setPaused(true);
      loadoutPanel.openTab('match');
      return;
    } catch {
      /* not open yet: try again */
    }
  }
  game.hud.hideResults();
  showMenu();
  showError('Could not move to the next map. Try joining the room again.');
};

game.onDisconnected = (reason) => {
  if (document.pointerLockElement) document.exitPointerLock();
  showMenu();
  showError(reason);
};

// ------------------------------------------------------------------ lobby: the PLAY tablet
function renderRooms() {
  const rooms = [...lobby.rooms.values()];
  const players = rooms.reduce((n, r) => n + r.clients, 0);
  $('play-sub').textContent = !lobby.connected ? 'Game server offline' : players ? `${players} playing right now` : 'Pick a map';
  playTablet.refresh();
  hostTablet.refresh();
  loadoutPanel.setTabCount('host', hostTablet.hostedCount());
  syncOnline();
}
lobby.onChange = renderRooms;
/** The tablet's signal icon: connected to the game server (and the browser has a network). */
function syncOnline() {
  loadoutPanel.setOnline(lobby.connected && navigator.onLine);
}
window.addEventListener('online', syncOnline);
window.addEventListener('offline', syncOnline);

let lobbyRetry = 0;
/** Connect to the lobby (the live room list), and keep at it every few seconds while the server can't be reached. */
async function connectLobby() {
  window.clearTimeout(lobbyRetry);
  lobbyRetry = 0;
  try {
    await withTimeout(lobby.connect(), 8000);
    serverStatus.textContent = 'online';
    serverStatus.className = 'status ok';
  } catch {
    serverStatus.textContent = 'offline, retrying…';
    serverStatus.className = 'status bad';
    lobbyRetry = window.setTimeout(connectLobby, 3000);
  }
  renderRooms();
}
// Lost later on (server restarted, network gone): back to trying; and right away when the browser's network returns.
lobby.onLost = () => {
  if (!lobbyRetry) lobbyRetry = window.setTimeout(connectLobby, 2000);
};
window.addEventListener('online', () => {
  if (!lobby.connected) void connectLobby();
});

/** `p`, or a rejection after `ms` (a request to a server that's gone can hang for a long time). */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error('Could not reach the game server (timed out).')), ms);
    p.then((v) => { window.clearTimeout(t); resolve(v); }, (e) => { window.clearTimeout(t); reject(e); });
  });
}

// ------------------------------------------------------------------ loading a match (docs/design/LOADING.md)
const VARIANTS = mapVariants();
/** A match is loading: the background warm-up waits, so the two don't share the connection. */
let matchLoading = false;
interface Where {
  map: string;
  time?: string;
}

/** The loading tablet's card for a match: the map's picture, name and line. */
function loadCard(where: Where | null, practice = false): LoadCard {
  const mode = practice ? 'Practice' : 'One Tap';
  const v = where
    ? (VARIANTS.find((x) => x.map === where.map && x.time === (where.time ?? 'day')) ?? VARIANTS.find((x) => x.map === where.map))
    : undefined;
  if (!v) return { label: 'Joining the game', mode };
  const meta: [string, string][] = [[v.time, v.time === 'night' ? 'Night' : 'Day'], ['size', `${v.size[0]} × ${v.size[1]} m`]];
  if (practice) meta.push(['players', 'Just you']);
  return { label: 'Loading', mode, map: v.name, sub: v.blurb, art: v.art, meta };
}

/** Where a listed room plays (so a join by code still preloads the right map). */
function roomWhere(roomId: string): Where | null {
  const m = lobby.rooms.get(roomId.trim().toUpperCase())?.metadata;
  return m?.mapId ? { map: m.mapId, time: m.time ?? 'day' } : null;
}

/** The bar from `from` to `to` for one stage of loading. */
const bar = (from: number, to: number): Progress => (f, label) => loading?.step(from + f * (to - from), label);

/**
 * Into the game after the loading tablet: grab the mouse. After a long load the browser may refuse (the click that
 * started it is too old), so then the MATCH tablet comes up with RESUME, like after a map vote.
 */
async function lockOrPause() {
  game.sfx.unlock();
  if (watching()) return watch();
  await game.input.lock();
  await wait(250);
  if (game.inMatch && !game.input.locked && !loadoutPanel.open) {
    game.setPaused(true);
    loadoutPanel.openTab('match');
  }
}

/** How long joining a game may take before we give up (ms). */
const JOIN_TIMEOUT = 15000;

async function enterOnline(open: () => Promise<NetSession>, where: Where | null = null) {
  if (busy) return;
  setBusy(true);
  showError('');
  loading?.open(loadCard(where));
  matchLoading = true;
  try {
    // Everything the match needs comes down before we're in the room (where we'd stand still while it loads).
    if (where) await runJobs(game.matchJobs(where), bar(0, 0.55), 30_000);
    loading?.step(0.56, 'Joining the game');
    const join = open();
    let net: NetSession;
    try {
      net = await withTimeout(join, JOIN_TIMEOUT);
      if (!where) loading?.info(loadCard(await withTimeout(net.welcome, JOIN_TIMEOUT)));
    } catch (err) {
      void join.then((n) => n.leave()).catch(() => {}); // it may still get in later: leave it then
      throw err;
    }
    await game.startOnline(net, bar(0.58, 1));
    // The connection died while the match was loading (the watchdog took us out): nothing to go into.
    if (!game.inMatch) throw new Error('Lost the connection to the game server.');
    net.sendSkin(locker.choice());
    history.replaceState(null, '', `?room=${net.code}`);
    loadoutPanel.setOpen(false); // in a game now: the menu tablet goes away (Esc brings it back on MATCH)
    loading?.done();
    void lockOrPause();
  } catch (err) {
    loading?.close();
    showError(friendlyError(err));
  } finally {
    matchLoading = false;
    setBusy(false);
  }
}

function friendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/not found|invalid|no rooms/i.test(msg)) return 'Room not found. Check the code?';
  if (/watching|turned/i.test(msg)) return msg;
  if (/full|locked/i.test(msg)) return 'That room is full.';
  if (/fetch|network|connect|ECONNREFUSED|Failed/i.test(msg)) return 'Could not reach the game server.';
  return msg;
}

const joinOpts = () => ({ playerName: playerName(), loadout: game.settings.loadout, att: game.settings.attachments });
const playHost: PlayHost = {
  rooms: () => [...lobby.rooms.values()],
  connected: () => lobby.connected,
  playerName: () => playerName(),
  findMatch(pick: MapPick | null) {
    if (!lobby.connected) return showError('Could not reach the game server.');
    const fits = (r: (typeof lobby.rooms extends Map<string, infer R> ? R : never)) => {
      const m = r.metadata;
      if (!m || m.hosted || roomPlayers(r).n >= roomPlayers(r).max) return false;
      return !pick || ((m.mapId ?? '') === pick.map && (m.time ?? 'day') === pick.time);
    };
    const room = [...lobby.rooms.values()].filter(fits).sort((a, b) => roomPlayers(b).n - roomPlayers(a).n)[0];
    if (room) return void enterOnline(() => lobby.join(room.roomId, joinOpts()), roomWhere(room.roomId) ?? pick);
    // Nobody to join: start one with the usual rules on that map (any map: a random one), filled with bots (owner: never empty).
    const p = pick ?? VARIANTS[Math.floor(Math.random() * VARIANTS.length)]!;
    void enterOnline(() =>
      lobby.create({
        roomName: 'One Tap', maxPlayers: 8, map: p.map, time: p.time,
        timeLimit: ONETAP.timeLimit, killLimit: ONETAP.killLimit, maxHp: MATCH.defaultHp, bots: 'normal', ...joinOpts(),
      }),
      p,
    );
  },
  host(o: HostOptions) {
    // Testing (dev builds only; the dev server alone honours it).
    const matchSeconds = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get('matchsecs')) || undefined : undefined;
    void enterOnline(() =>
      lobby.create({
        roomName: sanitizeName(o.roomName, `${playerName()}'s game`), maxPlayers: Math.min(MAX_PLAYERS, o.maxPlayers), map: o.pick.map, time: o.pick.time,
        timeLimit: o.timeLimit, killLimit: o.killLimit, maxHp: o.maxHp, bots: o.bots,
        hosted: true, cheats: o.cheats || undefined, spectators: o.spectators === false ? false : undefined, matchSeconds, ...joinOpts(),
      }),
      o.pick,
    );
  },
  join(roomId: string, watch?: boolean) {
    void enterOnline(() => lobby.join(roomId, watch ? { ...joinOpts(), spectate: true } : joinOpts()), roomWhere(roomId));
  },
  practice(pick: MapPick) {
    void startPractice(pick);
  },
  joinCode(code: string) {
    void enterOnline(() => lobby.join(code, joinOpts()), roomWhere(code));
  },
};
// PLAY is matchmaking; HOST (owner, 2026-12-17, like Bodycam) is hosted games, join by code and your own game.
const playTablet = new PlayTablet(playHost);
const hostTablet = new PlayTablet(playHost, invite, 'host');

// ── The tablet is the menu: PLAY, LOADOUT, CHARACTER, SETTINGS, HOW TO PLAY on one device (owner, 2026-12-14).
loadoutPanel.attachView('play', playTablet.root, () => playTablet.refresh());
loadoutPanel.attachView('host', hostTablet.root, () => hostTablet.refresh());
{
  // CHARACTER: you on the pedestal (drag to turn), your name, your guns; the outfits beside you.
  const view = document.createElement('div');
  view.className = 'tab-char';
  const stageCol = document.createElement('div');
  stageCol.className = 'tab-char-stage';
  // (No loadout chip under you here: guns are on the LOADOUT tab, owner.)
  stageCol.append($('stage'), document.querySelector('.nameplate')!, document.querySelector('.stage-hint')!);
  const side = document.createElement('div');
  side.className = 'tab-char-side';
  const lockerCard = $('locker');
  lockerCard.querySelector('h2')?.remove();
  side.append(...lockerCard.childNodes);
  view.append(stageCol, side);
  loadoutPanel.attachView('character', view, () => locker.stage.start(), () => locker.stage.stop());
  $('stage-loadout').addEventListener('click', (e) => {
    e.stopImmediatePropagation();
    loadoutPanel.showTab('loadout');
  }, true);
  // HOW TO PLAY: the help text and the keys.
  const help = document.createElement('div');
  help.className = 'tab-help';
  help.append(document.querySelector('#help-modal .help')!);
  loadoutPanel.attachView('help', help);
}
async function startPractice(pick: MapPick) {
  if (busy) return;
  setBusy(true);
  showError('');
  loading?.open(loadCard(pick, true));
  matchLoading = true;
  try {
    await runJobs(game.matchJobs(pick), bar(0, 0.6), 30_000);
    await game.startPractice(pick.map, pick.time, bar(0.6, 1));
    history.replaceState(null, '', location.pathname);
    loadoutPanel.setOpen(false);
    loading?.done();
    void lockOrPause();
  } catch (err) {
    loading?.close();
    showError(friendlyError(err));
  } finally {
    matchLoading = false;
    setBusy(false);
  }
}

// ------------------------------------------------------------------ replays (docs/design/REPLAYS.md)
let replayBar: ReplayBar | null = null;
/** Watch one, from tick `at`. */
async function watchReplay(id: string, at = 0) {
  if (busy) return;
  setBusy(true);
  showError('');
  matchLoading = true;
  try {
    const meta = (await replayStore.list()).find((m) => m.id === id);
    if (!meta) throw new Error('This replay is gone.');
    if (meta.live || meta.opens > Date.now()) throw new Error('This match is still going on. Its replay opens when it ends.');
    const where: Where = { map: meta.map, time: meta.time };
    loading?.open({ ...loadCard(where), label: 'Loading the replay' });
    const step = bar(0, 0.15);
    const loaded = await replayStore.load(id, (f) => step(f, 'Reading the replay'));
    // (Any gun: what you carried then, not what you carry now)
    await runJobs([...game.matchJobs(where), { label: 'Loading the guns', weight: 1, run: () => preloadWeaponFiles(ALL_GUNS.flatMap((g) => modelFilesFor(g))) }], bar(0.15, 0.6), 30_000);
    const rp = new ReplayPlayer(loaded);
    await game.startReplay(rp, bar(0.6, 1));
    loadoutPanel.setOpen(false);
    menu.hidden = true;
    replayBar = new ReplayBar(game, rp, mapById(meta.map).def.name, new Date(meta.at).toLocaleString('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }), () => void leaveReplay());
    if (at > 0) await rp.seek(at);
    loading?.done();
  } catch (err) {
    console.warn('[replay] could not be opened', err);
    loading?.close();
    await leaveReplay();
    replaysTab.say(err instanceof Error ? err.message : String(err));
  } finally {
    matchLoading = false;
    setBusy(false);
  }
}
async function leaveReplay() {
  replayBar?.close();
  replayBar = null;
  await game.leave();
  showMenu();
  loadoutPanel.showTab('replays');
}
const replaysTab = new ReplaysTab({
  recording: () => game.settings.recordReplays,
  setRecording: (on) => {
    game.settings.recordReplays = on;
    saveSettings(game.settings);
  },
  watch: (id, at) => void watchReplay(id, at === undefined ? 0 : Math.max(0, at)),
  play: () => loadoutPanel.showTab('play'),
});
loadoutPanel.attachView('replays', replaysTab.root, () => replaysTab.show(), () => replaysTab.hide());

playBtn.addEventListener('click', lock);
canvas.addEventListener('click', () => {
  if (game.inMatch && !game.input.locked && !watching() && !game.replaying) lock();
});
leaveBtn.addEventListener('click', async () => {
  await game.leave();
  history.replaceState(null, '', location.pathname);
  showMenu();
});
copyBtn.addEventListener('click', async () => {
  const code = game.session?.code;
  if (!code) return;
  const link = `${location.origin}${location.pathname}?room=${code}`;
  copyBtn.textContent = (await copyText(link)) ? 'COPIED LINK' : code;
  setTimeout(() => (copyBtn.textContent = 'COPY'), 1500);
});

$('open-loadout').addEventListener('click', () => loadoutPanel.toggle());
$('stage-loadout').addEventListener('click', () => loadoutPanel.toggle());
restartBtn.addEventListener('click', () => {
  game.session?.restartMatch();
  lock();
});

/**
 * Clipboard that also works on plain-http LAN addresses (navigator.clipboard needs a secure
 * context, so http://192.168.x.x falls back to the old execCommand path).
 */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;opacity:0;left:0;top:0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

// ------------------------------------------------------------------ dev tuning (F4 / `)
// Only in `npm run dev` builds: the dynamic import is dropped from production bundles.
if (import.meta.env.DEV) {
  void import('./ui/TuningPanel.ts').then(({ TuningPanel }) => {
    const panel = new TuningPanel({
      send: (m) => {
        const net = game.session;
        if (!net) return false;
        net.sendTune(m);
        return true;
      },
      unlock: () => {
        if (game.inMatch) menu.hidden = true;
        if (loadoutPanel.open) loadoutPanel.setOpen(false);
        if (document.pointerLockElement) document.exitPointerLock();
      },
      relock: () => {
        if (!game.inMatch) return;
        lock();
        // Pointer lock can be refused (e.g. closed with Esc): fall back to the pause menu.
        window.setTimeout(() => {
          if (!game.input.locked && !panel.open && !loadoutPanel.open) {
            game.setPaused(true);
            showMenu();
          }
        }, 300);
      },
      online: () => game.session !== null,
    });
    devPanel = panel;
    game.onTuning = (o) => panel.sync(o);
  });
}

// ------------------------------------------------------------------ boot (docs/design/LOADING.md)
const ALL_GUNS = Object.keys(WEAPONS);

/**
 * Tier A, behind the loading tablet: everything the first screens show. The menu backdrop complete (baked light,
 * props, sound, compiled shaders), the fonts, the picture on PLAY and every loadout card's picture.
 */
async function boot() {
  loading?.step(0.84, 'Building the menu');
  showMenu();
  game.start();
  void connectLobby();
  await runJobs(
    [
      { label: 'Building the menu', weight: 3, run: () => game.menuReady() },
      { label: 'Loading the menu', weight: 1, run: () => Promise.all([document.fonts.ready.then(() => warmHud(game.hud)), preloadImage(ONETAP_ART)]) },
      { label: 'Loading the guns', weight: 3, run: () => Promise.all(ALL_GUNS.map(weaponIcon)) },
    ],
    bar(0.84, 0.98),
    15_000,
  );
  // Close the loading tablet once the menu tablet has drawn (same size and place: it just swaps).
  await twoFrames();
  loading?.done();
  void warmUp();
}

/**
 * Tier B, in the background while you're in the menu: everything a match or a tablet page could want, so nothing
 * pops in later. Small and likely things first; nothing heavy runs while you're in a match.
 */
async function warmUp() {
  const busyNow = () => game.inMatch || matchLoading;
  const quiet = async () => {
    while (busyNow()) await wait(1500);
    await idle(500);
  };
  await quiet();
  await Promise.all([initPhysics(), preloadSteps(), ...VARIANTS.flatMap((v) => [preloadImage(v.thumb), preloadImage(v.art)])]);
  // Every gun's models.
  await quiet();
  await preloadWeaponFiles(ALL_GUNS.flatMap((id) => modelFilesFor(id)));
  // The HUD's and kill feed's silhouettes, and your guns on MODIFY.
  const mine = game.settings.loadout.slice(0, 2);
  await warmPictures([...ALL_GUNS.map((id) => () => weaponSilhouette(id)), ...mine.map((id) => () => weaponPreview(id, game.attachmentsFor(id)))], busyNow);
  // Every map (the one you picked last first): its baked light, props and sound.
  let last = '';
  try {
    last = localStorage.getItem('blockops.mapPick') ?? '';
  } catch {
    /* storage blocked */
  }
  const maps = [...VARIANTS].sort((a, b) => Number(b.id === last) - Number(a.id === last));
  for (const v of maps) {
    await quiet();
    await Promise.all([preloadMapAssets(mapAt(mapById(v.map).def, v.time)), preloadAcoustics(v.map), preloadClub(v.map, mapById(v.map).def), preloadWading(mapById(v.map).def)]);
  }
  // The parts on MODIFY, your own guns' first.
  await warmPictures([...new Set([...mine, ...ALL_GUNS])].flatMap((id) => {
    const w = WEAPONS[id];
    return Object.values((w?.kind === 'gun' && w.slots) || {}).flat().map((a) => () => attachmentIcon(a, id));
  }), busyNow);
}

void boot();

// Expose for debugging in the console / automated tests.
(window as unknown as { blockops: Game; blockopsLobby: Lobby }).blockops = game;
(window as unknown as { blockopsLobby: Lobby }).blockopsLobby = lobby;
(window as unknown as { blockopsReplays: unknown }).blockopsReplays = { store: replayStore, watch: watchReplay };
(window as unknown as { blockopsLocker: Locker }).blockopsLocker = locker;
