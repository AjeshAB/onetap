import { WEAPONS } from '@blockops/shared';

/**
 * Visual weapon catalog: which model, how long it is in-game, which class (for viewmodel pose),
 * and whether it has a magnified scope (overlay, ADR-0005). Ids match the shared weapon defs
 * (packages/shared/src/weapons/defs.ts); stats live there.
 */
export type WeaponKind = 'sniper' | 'pistol' | 'knife';

export interface WeaponVisual {
  id: string;
  name: string;
  file: string;
  /** In-game length in metres. */
  length: number;
  kind: WeaponKind;
  /** Magnified scope: FOV multiplier while aiming (overlay, viewmodel hidden). */
  scope?: { zoom: number };
  /** Per-weapon nudges (metres, viewmodel space; −z = further from the eye) on top of the class pose. */
  pose?: { hip?: [number, number, number]; ads?: [number, number, number] };
  /** Its suppressor, length in metres: at true scale for each gun (owner, 2026-12-13: Quaternius' Silencer 2, 25% chubbier). */
  suppressor?: { file: string; length: number };
  /**
   * Where the parts go (gun space, metres): the bottom of the sight; and for a laser or light the clamp point, which side, a size
   * factor (smaller on pistols) and how far it sinks into the gun. Owner: lasers deep (close to the barrel), lights only
   * slightly, so they overlap the gun and read as one model.
   */
  mounts?: {
    optic?: [number, number, number];
    rail: { at: [number, number, number]; side: 'right' | 'under'; scale?: number; laserInset: number; lightInset: number };
  };
  /** Its lasers and lights come in the grey of most guns (attachments/grey/) instead of the Whisper's blue-grey. */
  greyParts?: boolean;
  /** The sight's size on it (smaller on the small pistols, so it doesn't look tacked on: owner), and how far behind it the eye is (m). */
  opticScale?: number;
  opticEyeRelief?: number;
}

/** How a part looks (what it does: @blockops/shared attachments.ts). `length` = its longest side in metres; `zoom`: inside its glass. */
export const ATT_VISUALS: Readonly<Record<string, { file: string; length: number; eyeRelief: number; zoom?: number }>> = {
  'reddot-b': { file: 'proc:microdot', length: 0.044, eyeRelief: 0.16 },
  'magnified-b': { file: 'proc:combat2x', length: 0.103, eyeRelief: 0.16, zoom: 2 },
  'laser-a': { file: 'attachments/laser-a', length: 0.085, eyeRelief: 0 },
  'laser-b': { file: 'attachments/laser-b', length: 0.085, eyeRelief: 0 },
  'flashlight-a': { file: 'attachments/flashlight-a', length: 0.13, eyeRelief: 0 },
  'flashlight-b': { file: 'attachments/flashlight-b', length: 0.11, eyeRelief: 0 },
};
/** The model of a part on this gun. */
export const attFile = (id: string, gun: WeaponVisual) => (gun.greyParts ? ATT_VISUALS[id]!.file.replace('attachments/', 'attachments/grey/') : ATT_VISUALS[id]!.file);
const SILENCER = 'attachments/ugp/silencer-2';

/** Snipers sit further out so the scope isn't clipped by the screen edge / near plane. */
const SNIPER_POSE: WeaponVisual['pose'] = { hip: [0, 0, -0.12], ads: [0, 0, -0.1] };
/** Closer pistol pose (Whisper's): grip sits just off the bottom of the screen. */
const PISTOL_CLOSE: WeaponVisual['pose'] = { hip: [-0.03, 0.03, 0.14], ads: [0, 0, 0.12] };
/** Same, a touch lower so the shorter grips still leave the screen. */
const PISTOL_CLOSE_SMALL: WeaponVisual['pose'] = { hip: [-0.03, 0.022, 0.14], ads: [0, -0.007, 0.12] };

export const CATALOG: WeaponVisual[] = [
  // Snipers
  { id: 'longbow', name: 'Longbow', file: 'sniper-c', length: 1.0, kind: 'sniper', scope: { zoom: 0.25 }, pose: SNIPER_POSE, greyParts: true, mounts: { rail: { at: [0.004, 0.006, -0.13], side: 'right', laserInset: 0.01, lightInset: 0.004 } } },
  { id: 'sparrow', name: 'Sparrow', file: 'sniper-d', length: 0.95, kind: 'sniper', scope: { zoom: 0.4 }, pose: SNIPER_POSE, greyParts: true, mounts: { rail: { at: [0.005, 0.02, -0.13], side: 'right', laserInset: 0.01, lightInset: 0.004 } } }, // owner 2026-12-13: back on SniperRifle_1, light grey stock (chunkify-weapons)
  // Pistols. The Hand Cannon is built in code (render/HandCannon.ts).
  { id: 'handcannon', name: 'Hand Cannon', file: 'proc:handcannon', length: 0.275, kind: 'pistol', greyParts: true, mounts: { optic: [0, 0.081, 0.05], rail: { at: [0, 0.0205, -0.075], side: 'under', scale: 0.7, laserInset: 0.014, lightInset: 0.004 } }, opticEyeRelief: 0.22 },
  // G-18 / Service: close pose like the Whisper, ~20% smaller (owner tuning).
  { id: 'g18', name: 'G-18', file: 'pistol-b', length: 0.18, kind: 'pistol', pose: PISTOL_CLOSE_SMALL, greyParts: true, mounts: { optic: [0, 0.0514, 0.042], rail: { at: [0, 0.027, -0.05], side: 'under', scale: 0.55, laserInset: 0.012, lightInset: 0.004 } }, opticScale: 0.72, opticEyeRelief: 0.165, suppressor: { file: SILENCER, length: 0.164 } },
  // Whisper already looked right: keep its previous on-screen size (closer than the other pistols).
  { id: 'whisper', name: 'Whisper', file: 'pistol-d', length: 0.22, kind: 'pistol', pose: PISTOL_CLOSE, mounts: { optic: [0, 0.0449, 0.066], rail: { at: [0, 0.003, -0.05], side: 'under', scale: 0.62, laserInset: 0.014, lightInset: 0.004 } }, opticScale: 0.72, opticEyeRelief: 0.165, suppressor: { file: SILENCER, length: 0.149 } },
  { id: 'service', name: 'Service', file: 'pistol-a', length: 0.18, kind: 'pistol', pose: PISTOL_CLOSE_SMALL, greyParts: true, mounts: { optic: [0, 0.049, 0.0424], rail: { at: [0, 0.014, -0.05], side: 'under', scale: 0.55, laserInset: 0.012, lightInset: 0.004 } }, opticScale: 0.8, opticEyeRelief: 0.18, suppressor: { file: SILENCER, length: 0.164 } },
  // Revolvers
  { id: 'sixer', name: 'Sixer', file: 'revolver-c', length: 0.28, kind: 'pistol', greyParts: true, mounts: { optic: [0, 0.0572, 0.0355], rail: { at: [0, 0.021, -0.08], side: 'under', scale: 0.7, laserInset: 0.014, lightInset: 0.004 } }, opticEyeRelief: 0.215 },
  // Melee
  // Knives built in code (render/Knives.ts; owner, 2026-12-22), longer than life: first person needs it. How each is
  // held and moves is in render/KnifeMoves.ts.
  { id: 'butterfly', name: 'Butterfly Knife', file: 'proc:butterfly', length: 0.4, kind: 'knife' },
  { id: 'combat', name: 'Combat Knife', file: 'proc:combat', length: 0.4, kind: 'knife' },
  { id: 'tanto', name: 'Tanto', file: 'proc:tanto', length: 0.48, kind: 'knife' },
  { id: 'tomahawk', name: 'Tomahawk', file: 'proc:tomahawk', length: 0.4, kind: 'knife' },
];

/** Visual for a shared weapon def id. */
export function visualFor(id: string): WeaponVisual {
  return CATALOG.find((v) => v.id === id) ?? CATALOG[0]!;
}

/** Every model file a weapon id can show, its parts too (preloading, docs/design/LOADING.md). */
export function modelFilesFor(id: string): string[] {
  const v = visualFor(id), d = WEAPONS[id], slots = d?.kind === 'gun' ? d.slots : undefined;
  return [v.file, ...(v.suppressor ? [v.suppressor.file] : []), ...[...(slots?.optic ?? []), ...(slots?.rail ?? [])].map((a) => attFile(a, v))];
}
