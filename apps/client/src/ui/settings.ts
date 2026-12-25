import { DEFAULT_LOADOUT, SKIN_PRESETS, cleanAttachments, oneTapLoadout, type GunAttachments, type LoadoutIds } from '@blockops/shared';
import { cleanBinds, defaultBinds, type Binds } from '../input/keybinds.ts';
import { cleanReticles, type ReticleChoice } from '../render/Reticles.ts';
import { DEFAULT_SENSITIVITY, SENS_SCALE, migrateSensitivity } from './sensitivity.ts';

export type Quality = 'auto' | 'high' | 'medium' | 'low';

export interface Settings {
  /** 0.07 degrees per mouse count x this (sensitivity.ts). */
  sensitivity: number;
  /** The scale `sensitivity` is on. */
  sensScale: typeof SENS_SCALE;
  fov: number;
  quality: Quality;
  volume: number;
  /** The menu's and the results' music (0 = off), on top of the main volume. Music in a match (the club's) isn't under it. */
  musicVolume: number;
  showStats: boolean;
  playerName: string;
  /** Chosen [primary, secondary, melee] (remembered between matches). */
  loadout: LoadoutIds;
  /** What you've put on each gun, by gun id (docs/design/WEAPONS.md, Attachments). */
  attachments: GunAttachments;
  /** The reticle you chose for a sight, by its id (none: a red dot). */
  reticles: Record<string, ReticleChoice>;
  /** What you wear (docs/design/CHARACTERS.md): one of our skins, or one of your uploads. */
  skin: SkinSetting;
  /** Write down the matches you play, to watch again (docs/design/REPLAYS.md). Off until you ask for it. */
  recordReplays: boolean;
  /** Your uploaded skins (newest first, at most MAX_UPLOADS): canonical 64 × 64 PNG as a data URL. */
  skinUploads: SkinUpload[];
  /** Your keys (input/keybinds.ts). */
  binds: Binds;
}

export type SkinSetting = { kind: 'preset'; id: string } | { kind: 'upload'; index: number };
export interface SkinUpload {
  png: string;
  slim: boolean;
  name: string;
}
export const MAX_UPLOADS = 6;

const KEY = 'blockops.settings.v1';

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: DEFAULT_SENSITIVITY,
  sensScale: SENS_SCALE,
  fov: 90,
  quality: 'auto',
  volume: 0.6,
  musicVolume: 0.5,
  showStats: false,
  playerName: '',
  loadout: [...DEFAULT_LOADOUT],
  attachments: {},
  reticles: {},
  skin: { kind: 'preset', id: SKIN_PRESETS[0] },
  recordReplays: false,
  skinUploads: [],
  binds: defaultBinds(),
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Settings> & { oneTapLoadout?: LoadoutIds };
      const s = { ...DEFAULT_SETTINGS, ...saved, sensitivity: migrateSensitivity(saved), sensScale: SENS_SCALE } as Settings;
      s.loadout = oneTapLoadout(saved.oneTapLoadout ?? s.loadout); // (from when the game had other modes: One Tap's own)
      for (const gone of ['oneTapLoadout', 'nades']) delete (s as unknown as Record<string, unknown>)[gone];
      s.attachments = cleanAttachments(saved.attachments);
      s.reticles = cleanReticles(saved.reticles);
      s.binds = cleanBinds(saved.binds);
      if (!Array.isArray(s.skinUploads)) s.skinUploads = [];
      s.skinUploads = s.skinUploads
        .filter((u) => u && typeof u.png === 'string' && u.png.startsWith('data:image/png;base64,'))
        .map((u) => ({ png: u.png, slim: u.slim === true, name: String(u.name ?? 'Skin').slice(0, 32) }))
        .slice(0, MAX_UPLOADS);
      const k = s.skin as SkinSetting | undefined;
      const ok =
        (k?.kind === 'preset' && (SKIN_PRESETS as readonly string[]).includes(k.id)) ||
        (k?.kind === 'upload' && Number.isInteger(k.index) && k.index >= 0 && k.index < s.skinUploads.length);
      if (!ok) s.skin = { ...DEFAULT_SETTINGS.skin };
      return s;
    }
  } catch {
    /* storage unavailable — use defaults */
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}
