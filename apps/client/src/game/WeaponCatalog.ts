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
}

/** Snipers sit further out so the scope isn't clipped by the screen edge / near plane. */
const SNIPER_POSE: WeaponVisual['pose'] = { hip: [0, 0, -0.12], ads: [0, 0, -0.1] };
/** Closer pistol pose (Whisper's): grip sits just off the bottom of the screen. */
const PISTOL_CLOSE: WeaponVisual['pose'] = { hip: [-0.03, 0.03, 0.14], ads: [0, 0, 0.12] };
/** Same, a touch lower so the shorter grips still leave the screen. */
const PISTOL_CLOSE_SMALL: WeaponVisual['pose'] = { hip: [-0.03, 0.022, 0.14], ads: [0, -0.007, 0.12] };

export const CATALOG: WeaponVisual[] = [
  // Snipers
  { id: 'longbow', name: 'Longbow', file: 'sniper-c', length: 1.0, kind: 'sniper', scope: { zoom: 0.25 }, pose: SNIPER_POSE },
  { id: 'sparrow', name: 'Sparrow', file: 'sniper-d', length: 0.95, kind: 'sniper', scope: { zoom: 0.4 }, pose: SNIPER_POSE }, // owner 2026-12-13: back on SniperRifle_1, light grey stock (chunkify-weapons)
  // Pistols. The Hand Cannon is built in code (render/HandCannon.ts).
  { id: 'handcannon', name: 'Hand Cannon', file: 'proc:handcannon', length: 0.275, kind: 'pistol' },
  // G-18 / Service: close pose like the Whisper, ~20% smaller (owner tuning).
  { id: 'g18', name: 'G-18', file: 'pistol-b', length: 0.18, kind: 'pistol', pose: PISTOL_CLOSE_SMALL },
  // Whisper already looked right: keep its previous on-screen size (closer than the other pistols).
  { id: 'whisper', name: 'Whisper', file: 'pistol-d', length: 0.22, kind: 'pistol', pose: PISTOL_CLOSE },
  { id: 'service', name: 'Service', file: 'pistol-a', length: 0.18, kind: 'pistol', pose: PISTOL_CLOSE_SMALL },
  // Revolvers
  { id: 'sixer', name: 'Sixer', file: 'revolver-c', length: 0.28, kind: 'pistol' },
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

/** The model file of a weapon id (preloading, docs/design/LOADING.md). */
export const modelFilesFor = (id: string): string[] => [visualFor(id).file];
