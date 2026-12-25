/**
 * What can go on a gun (docs/design/WEAPONS.md, "Attachments"; ADR-0017). Each gun lists what fits it (`GunDef.slots`).
 *
 * Optic: only looks and your own aim zoom, so it changes at once. Barrel (suppressor: `GunDef.suppressor` has its numbers) and
 * rail (a laser or a light) count from the next spawn, or at once within 10 s of spawning if you haven't fired (MatchRoom 'attach').
 * A laser makes shots without aiming 20% tighter while it is on, and everyone sees its beam. A light changes no numbers.
 */
export type AttSlot = 'optic' | 'barrel' | 'rail';
export const ATT_SLOTS: readonly AttSlot[] = ['optic', 'barrel', 'rail'];

export interface AttachmentDef {
  id: string;
  name: string;
  slot: AttSlot;
  kind: 'dot' | 'scope' | 'suppressor' | 'laser' | 'light';
  /** Optics: FOV multiplier while aiming (replaces the gun's own adsFov). */
  adsFov?: number;
  /** Optics: how fast the gun comes up, times this. */
  adsSpeedMul?: number;
  /** Lasers: spread without aiming × this (fades out as you aim in), and the beam's colour. */
  hipSpreadMul?: number;
  beam?: number;
}

/** The suppressor's id (each gun has its own model and numbers). */
export const SUPPRESSOR = 'suppressor';

export const ATTACHMENTS: Readonly<Record<string, AttachmentDef>> = {
  'reddot-b': { id: 'reddot-b', name: 'Micro Dot', slot: 'optic', kind: 'dot', adsFov: 0.72 },
  // (the 2x is inside the glass, on your screen only; the view around it zooms like the Micro Dot's)
  'magnified-b': { id: 'magnified-b', name: 'Combat 2×', slot: 'optic', kind: 'scope', adsFov: 0.72, adsSpeedMul: 0.9 },
  [SUPPRESSOR]: { id: SUPPRESSOR, name: 'Suppressor', slot: 'barrel', kind: 'suppressor' },
  'laser-a': { id: 'laser-a', name: 'Red Laser', slot: 'rail', kind: 'laser', hipSpreadMul: 0.8, beam: 0xff3b2f },
  'laser-b': { id: 'laser-b', name: 'Blue Laser', slot: 'rail', kind: 'laser', hipSpreadMul: 0.8, beam: 0x3d8bff },
  'flashlight-a': { id: 'flashlight-a', name: 'Flashlight', slot: 'rail', kind: 'light' },
  'flashlight-b': { id: 'flashlight-b', name: 'Compact Light', slot: 'rail', kind: 'light' },
};

export const SNIPER_SLOTS = { rail: ['laser-a', 'laser-b', 'flashlight-a', 'flashlight-b'] };
/** Sidearms (owner, 2026-12-12: the full-size Flashlight is too big for a pistol). */
export const SIDEARM_SLOTS = { optic: ['reddot-b', 'magnified-b'], rail: ['laser-a', 'laser-b', 'flashlight-b'] };
export const QUIET_SIDEARM_SLOTS = { ...SIDEARM_SLOTS, barrel: [SUPPRESSOR] };

export const railIs = (id: string | undefined, kind: 'light' | 'laser') => !!id && ATTACHMENTS[id]?.kind === kind;

/** Chosen part per place (missing = none / iron sights). */
export type AttachmentSet = Partial<Record<AttSlot, string>>;
/** Everything a player has chosen, by gun id. */
export type GunAttachments = Record<string, AttachmentSet>;

/** What is on the guns in a player's hands, per loadout slot [primary, secondary, melee]; '' = none. */
export interface WeaponMods {
  suppressed: boolean[];
  optic: string[];
  rail: string[];
}

/** What is on somebody's guns, out of a file from anywhere: only parts there are, each in its own place. */
export function cleanMods(raw: unknown): WeaponMods {
  const m = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const at = (list: unknown, i: number): unknown => (Array.isArray(list) ? list[i] : undefined);
  const part = (list: unknown, i: number, slot: AttSlot) => {
    const id = at(list, i);
    return typeof id === 'string' && Object.hasOwn(ATTACHMENTS, id) && ATTACHMENTS[id]!.slot === slot ? id : '';
  };
  return {
    suppressed: [0, 1, 2].map((i) => at(m.suppressed, i) === true),
    optic: [0, 1, 2].map((i) => part(m.optic, i, 'optic')),
    rail: [0, 1, 2].map((i) => part(m.rail, i, 'rail')),
  };
}

export function sameMods(a: WeaponMods, b: WeaponMods): boolean {
  for (let i = 0; i < 3; i++) if (!!a.suppressed[i] !== !!b.suppressed[i] || (a.optic[i] ?? '') !== (b.optic[i] ?? '') || (a.rail[i] ?? '') !== (b.rail[i] ?? '')) return false;
  return true;
}
