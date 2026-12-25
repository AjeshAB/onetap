/**
 * Weapon definitions shared by client (prediction, feel) and server (authority).
 *
 * Owner decision (2026-12-12): **feel like Counter-Strike 1.6 / Condition Zero.** Numbers are taken
 * from the CS 1.6 game code (ReGameDLL_CS reverse-engineered source; see docs/design/CS16_REFERENCE.md):
 * damage, armor ratio, range modifier, cycle time, magazine, reload, max speed, the spread formulas,
 * the time-based accuracy and the view punch. Tunable live with F4 (dev).
 *
 * **Balance pass (owner, 2026-12-12):** blocky heads are big and easy to hit, so headshots are 2.5× (not CS's 4×) except
 * the ground rules, which hold whatever the room's health is: **AWP (Longbow) kills in one hit anywhere, Scout (Sparrow)
 * and the Sixer revolver kill with one headshot.** Weak-vs-armor guns (pistols) get a higher armor ratio.
 *
 * Units: CS uses inches-ish "units"; we map 1 unit = 0.025 m (72-unit player = 1.8 m), so
 * 500 units (range-modifier step) = 12.5 m, 140 u/s = 3.5 m/s, 250 u/s = 6.25 m/s.
 */

import { ATT_SLOTS, QUIET_SIDEARM_SLOTS, SIDEARM_SLOTS, SNIPER_SLOTS, SUPPRESSOR, type AttSlot, type AttachmentSet, type GunAttachments, type WeaponMods } from './attachments.ts';

export type FireMode = 'semi' | 'burst';
/** Fire modes by index (compact wire form: first-person spectating). */
export const FIRE_MODES: readonly FireMode[] = ['semi', 'burst'];
export type GunClass = 'sniper' | 'pistol';

/** Spread term `a + b·f`; f = 1 − accuracy ('time'), or 1 ('fixed'). CS vecSpread (tangent per axis). */
export type SpreadTerm = [number, number];
/** Pistols: acc −= (recover − time since last shot) · rate, clamped [min, max]; spread uses 1 − acc. */
export interface TimeAccuracy {
  type: 'time';
  init: number;
  recover: number;
  rate: number;
  min: number;
  max: number;
}
/** Bolt snipers: spread doesn't depend on accuracy (terms are [value, 0]). */
export interface FixedAccuracy {
  type: 'fixed';
  init: number;
}

export interface GunDef {
  kind: 'gun';
  class: GunClass;
  id: string;
  name: string;
  /** The CS weapon this is based on (shown in the loadout screen). */
  cs: string;
  /** CS base damage per bullet. */
  damage: number;
  /** vs kevlar/helmet: health damage = damage × 0.5 × ratio (≤ 1). Raised above CS for weak guns (balance). */
  armorRatio: number;
  /** Damage × rangeMod^(distance / 12.5 m). */
  rangeMod: number;
  /** 60 / CS cycle time. */
  rpm: number;
  magSize: number;
  /** Magazine reload time (s). Ignored when `shellReload` is set. */
  reloadTime: number;
  /** One round at a time (Sixer): first round after `start` + `perShell`, then every `perShell`. Firing cancels. */
  shellReload?: { start: number; perShell: number };
  /** Max bullet distance (m). */
  range: number;
  modes: FireMode[];
  /** Burst mode (G-18): `count` rounds, `interval` apart, then `cycle` before the next burst. */
  burst?: { count: number; interval: number; cycle: number; spread: number };
  drawTime: number;
  /** CS max speed (units/s; 250 = knife/pistol) → movement multiplier maxSpeed / 250. */
  maxSpeed: number;
  /** Max speed while scoped (snipers). */
  zoomSpeed?: number;
  accuracy: TimeAccuracy | FixedAccuracy;
  /**
   * CS spread branches, checked air → moving (speed > moveSpeed m/s) → walking (speed > walkSpeed) → duck → stand.
   * `unscoped` is added when not aiming (snipers).
   */
  spread: { air: SpreadTerm; move: SpreadTerm; moveSpeed: number; walk?: SpreadTerm; walkSpeed?: number; duck?: SpreadTerm; stand: SpreadTerm; unscoped?: number };
  /** View kick (CS punch): degrees up per shot. */
  kick: { up: number };
  /** Bolt-action: drops out of the scope after each shot until the next round is chambered (CS AWP/Scout). */
  unscopeOnShot?: boolean;
  /** Ground rules: 'any' = any hit kills (AWP), 'head' = a headshot kills (Scout, Sixer). Ignores the room's health. */
  oneHit?: 'any' | 'head';
  /** Our addition (CS has no ADS): FOV multiplier while aiming and a spread multiplier. */
  adsFov: number;
  adsSpreadMul: number;
  /** Per-gun hit-zone multipliers overriding COMBAT. */
  zones?: Partial<Record<'head' | 'chest' | 'stomach' | 'legs', number>>;
  /** What fits it (attachments.ts). */
  slots?: Partial<Record<AttSlot, readonly string[]>>;
  /** With the suppressor on (owner, 2026-12-12: less damage). Range and spread left out = the gun's own. */
  suppressor?: { damage: number; rangeMod?: number; spread?: GunDef['spread'] };
}

export interface MeleeDef {
  kind: 'melee';
  id: string;
  name: string;
  cs: string;
  slash: { damage: number; interval: number; range: number };
  stab: { damage: number; interval: number; range: number };
  /**
   * Hit volume: a swing hits anything within this distance of the aim line (a swept ball, CS's hull trace), so the
   * knife only has to be roughly on target.
   */
  hitPad: number;
  /** Stab from behind (facing dot > 0.8) multiplies damage (CS: ×3). */
  backstabMul: number;
  armorRatio: number;
  drawTime: number;
  maxSpeed: number;
}

export type WeaponDef = GunDef | MeleeDef;

// ------------------------------------------------------------------ snipers
/** CS AWP (wpn_awp.cpp). Ground rule: one hit kills anywhere. */
export const LONGBOW: GunDef = {
  kind: 'gun', class: 'sniper', id: 'longbow', name: 'Longbow', cs: 'AWP',
  damage: 115, armorRatio: 1.95, rangeMod: 0.99, rpm: 60 / 1.45, magSize: 10, reloadTime: 2.5, range: 250,
  modes: ['semi'], drawTime: 0.8, maxSpeed: 210, zoomSpeed: 150,
  accuracy: { type: 'fixed', init: 1 },
  spread: { air: [0.85, 0], move: [0.25, 0], moveSpeed: 3.5, walk: [0.1, 0], walkSpeed: 0.25, duck: [0, 0], stand: [0.001, 0], unscoped: 0.08 },
  kick: { up: 2 }, unscopeOnShot: true, oneHit: 'any', adsFov: 0.25, adsSpreadMul: 1,
  slots: SNIPER_SLOTS,
};
/** CS Scout (wpn_scout.cpp). Ground rule: one headshot kills. */
export const SPARROW: GunDef = {
  kind: 'gun', class: 'sniper', id: 'sparrow', name: 'Sparrow', cs: 'Scout',
  damage: 75, armorRatio: 1.7, rangeMod: 0.98, rpm: 60 / 1.25, magSize: 10, reloadTime: 2.0, range: 250,
  modes: ['semi'], drawTime: 0.6, maxSpeed: 260, zoomSpeed: 220,
  accuracy: { type: 'fixed', init: 1 },
  spread: { air: [0.2, 0], move: [0.075, 0], moveSpeed: 4.25, duck: [0, 0], stand: [0.007, 0], unscoped: 0.025 },
  kick: { up: 2 }, unscopeOnShot: true, oneHit: 'head', adsFov: 0.4, adsSpreadMul: 1,
  slots: SNIPER_SLOTS,
};

// ------------------------------------------------------------------ pistols
/** CS P228 (wpn_p228.cpp). Default secondary. Balance: armor ratio 1.25 → 1.5. */
export const SERVICE: GunDef = {
  kind: 'gun', class: 'pistol', id: 'service', name: 'Service', cs: 'P228',
  damage: 32, armorRatio: 1.5, rangeMod: 0.8, rpm: 400, magSize: 13, reloadTime: 2.7, range: 100,
  modes: ['semi'], drawTime: 0.3, maxSpeed: 250,
  accuracy: { type: 'time', init: 0.9, recover: 0.325, rate: 0.3, min: 0.6, max: 0.9 },
  spread: { air: [0, 1.5], move: [0, 0.255], moveSpeed: 0.05, duck: [0, 0.075], stand: [0, 0.15] },
  kick: { up: 2 }, adsFov: 0.8, adsSpreadMul: 0.85,
  slots: QUIET_SIDEARM_SLOTS, suppressor: { damage: 28 },
};
/** CS USP, unsilenced (wpn_usp.cpp). Balance: armor ratio 1 → 1.4. */
export const WHISPER: GunDef = {
  kind: 'gun', class: 'pistol', id: 'whisper', name: 'Whisper', cs: 'USP .45',
  damage: 34, armorRatio: 1.4, rangeMod: 0.79, rpm: 400, magSize: 12, reloadTime: 2.7, range: 100,
  modes: ['semi'], drawTime: 0.3, maxSpeed: 250,
  accuracy: { type: 'time', init: 0.92, recover: 0.3, rate: 0.275, min: 0.6, max: 0.92 },
  spread: { air: [0, 1.2], move: [0, 0.225], moveSpeed: 0.05, duck: [0, 0.08], stand: [0, 0.1] },
  kick: { up: 2 }, adsFov: 0.8, adsSpreadMul: 0.85,
  // (owner: suppressed is also more accurate)
  slots: QUIET_SIDEARM_SLOTS, suppressor: { damage: 30, spread: { air: [0, 1.1], move: [0, 0.2], moveSpeed: 0.05, duck: [0, 0.065], stand: [0, 0.08] } },
};
/** CS Glock-18 (wpn_glock18.cpp), semi or 3-round burst. Balance: armor ratio 1.05 → 1.8. */
export const G18: GunDef = {
  kind: 'gun', class: 'pistol', id: 'g18', name: 'G-18', cs: 'Glock-18',
  damage: 25, armorRatio: 1.8, rangeMod: 0.75, rpm: 400, magSize: 20, reloadTime: 2.2, range: 100,
  modes: ['semi', 'burst'], burst: { count: 3, interval: 0.1, cycle: 0.5, spread: 0.05 }, drawTime: 0.3, maxSpeed: 250,
  accuracy: { type: 'time', init: 0.9, recover: 0.325, rate: 0.275, min: 0.6, max: 0.9 },
  spread: { air: [0, 1.0], move: [0, 0.165], moveSpeed: 0.05, duck: [0, 0.075], stand: [0, 0.1] },
  kick: { up: 0 }, adsFov: 0.8, adsSpreadMul: 0.85,
  slots: QUIET_SIDEARM_SLOTS, suppressor: { damage: 22 },
};
/** CS Desert Eagle (wpn_deagle.cpp). */
export const HANDCANNON: GunDef = {
  kind: 'gun', class: 'pistol', id: 'handcannon', name: 'Hand Cannon', cs: 'Desert Eagle',
  damage: 54, armorRatio: 1.5, rangeMod: 0.81, rpm: 60 / 0.225, magSize: 7, reloadTime: 2.2, range: 100,
  modes: ['semi'], drawTime: 0.4, maxSpeed: 250,
  accuracy: { type: 'time', init: 0.9, recover: 0.4, rate: 0.35, min: 0.55, max: 0.9 },
  spread: { air: [0, 1.5], move: [0, 0.25], moveSpeed: 0.05, duck: [0, 0.115], stand: [0, 0.13] },
  kick: { up: 2 }, adsFov: 0.8, adsSpreadMul: 0.85,
  slots: SIDEARM_SLOTS,
};
/**
 * Sixer — our revolver (no CS equivalent; owner spec 2026-12-12): slower than the Deagle and harder hitting,
 * one headshot kills (like the Scout), loads one round at a time and firing cancels the reload.
 */
export const SIXER: GunDef = {
  kind: 'gun', class: 'pistol', id: 'sixer', name: 'Sixer', cs: '— (revolver)',
  damage: 80, armorRatio: 1.5, rangeMod: 0.86, rpm: 60 / 0.65, magSize: 6, reloadTime: 3, shellReload: { start: 0.35, perShell: 0.45 }, range: 120,
  modes: ['semi'], drawTime: 0.45, maxSpeed: 240,
  accuracy: { type: 'time', init: 0.92, recover: 0.7, rate: 0.35, min: 0.5, max: 0.92 },
  spread: { air: [0, 1.6], move: [0, 0.3], moveSpeed: 0.05, duck: [0, 0.09], stand: [0, 0.11] },
  kick: { up: 4 }, oneHit: 'head', adsFov: 0.78, adsSpreadMul: 0.85,
  slots: SIDEARM_SLOTS,
};

// ------------------------------------------------------------------ melee
/**
 * CS knife (wpn_knife.cpp): backstab ×3. Balance: slash 15 → 40 (owner: 3 slashes).
 * Reach (owner, 2026-12-13: "I need to be inside the enemy"): measured from the eye, so CS's 48 / 32 units
 * (1.2 / 0.8 m) only reached ~0.9 / 0.5 m past the front of a body; now 1.9 / 1.5 m with a 0.35 m hit volume.
 * One set of numbers for every knife: which one you carry is only how it looks and moves (F4 tunes them all at once).
 */
export const KNIFE = {
  slash: { damage: 40, interval: 0.4, range: 1.9 },
  stab: { damage: 65, interval: 1.1, range: 1.5 },
  hitPad: 0.35,
  backstabMul: 3, armorRatio: 1.7, drawTime: 0.3, maxSpeed: 250,
};
const knife = (id: string, name: string, cs: string): MeleeDef => ({
  kind: 'melee', id, name, cs, slash: KNIFE.slash, stab: KNIFE.stab, drawTime: KNIFE.drawTime,
  get hitPad() { return KNIFE.hitPad; },
  get backstabMul() { return KNIFE.backstabMul; },
  get armorRatio() { return KNIFE.armorRatio; },
  get maxSpeed() { return KNIFE.maxSpeed; },
});
/** Owner, 2026-12-22: these four instead of the karambit, the butterfly by default. */
export const BUTTERFLY = knife('butterfly', 'Butterfly', 'Balisong');
export const MELEES: MeleeDef[] = [BUTTERFLY, knife('combat', 'Combat Knife', 'Fixed blade'), knife('tanto', 'Tanto', 'Short sword'), knife('tomahawk', 'Tomahawk', 'Hand axe')];

// ------------------------------------------------------------------ loadouts
export const PRIMARIES: GunDef[] = [LONGBOW, SPARROW];
export const SECONDARIES: GunDef[] = [SERVICE, WHISPER, G18, HANDCANNON, SIXER];
export const ALL_WEAPONS: WeaponDef[] = [...PRIMARIES, ...SECONDARIES, ...MELEES];
/** Every weapon by id. */
export const WEAPONS: Record<string, WeaponDef> = Object.fromEntries(ALL_WEAPONS.map((w) => [w.id, w]));

const suppressedGuns = new WeakMap<GunDef, GunDef>();
/** The gun as it fires with its suppressor on: the gun itself otherwise. Reads its numbers live, so F4 tuning counts. */
export function effectiveGun(def: GunDef, suppressed: boolean): GunDef {
  if (!suppressed || !def.suppressor) return def;
  let g = suppressedGuns.get(def);
  if (!g) {
    g = Object.create(def, {
      damage: { get: () => def.suppressor!.damage, enumerable: true },
      rangeMod: { get: () => def.suppressor!.rangeMod ?? def.rangeMod, enumerable: true },
      spread: { get: () => def.suppressor!.spread ?? def.spread, enumerable: true },
    }) as GunDef;
    suppressedGuns.set(def, g);
  }
  return g;
}

/** Saved or sent choices, whatever they are: only guns that exist, with parts that fit them. */
export function cleanAttachments(raw: unknown): GunAttachments {
  const out: GunAttachments = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const g of [...PRIMARIES, ...SECONDARIES]) {
    const want = Object.hasOwn(raw, g.id) ? (raw as Record<string, unknown>)[g.id] : null;
    if (!want || typeof want !== 'object') continue;
    const set: AttachmentSet = {};
    for (const slot of ATT_SLOTS) {
      const id = (want as Record<string, unknown>)[slot];
      if (typeof id === 'string' && g.slots?.[slot]?.includes(id)) set[slot] = id;
    }
    if (Object.keys(set).length) out[g.id] = set;
  }
  return out;
}

/** What those choices put on this loadout (`att`: from cleanAttachments). */
export function modsFor(loadout: WeaponDef[], att: GunAttachments): WeaponMods {
  return {
    suppressed: loadout.map((d) => att[d.id]?.barrel === SUPPRESSOR),
    optic: loadout.map((d) => att[d.id]?.optic ?? ''),
    rail: loadout.map((d) => att[d.id]?.rail ?? ''),
  };
}

/** A player's loadout ids: [primary, secondary, melee]. */
export type LoadoutIds = [string, string, string];
export const DEFAULT_LOADOUT: LoadoutIds = [LONGBOW.id, SERVICE.id, BUTTERFLY.id];
export const isMelee = (id: string) => WEAPONS[id]?.kind === 'melee';

export function isValidLoadout(ids: unknown): ids is LoadoutIds {
  return (
    Array.isArray(ids) &&
    ids.length === 3 &&
    PRIMARIES.some((g) => g.id === ids[0]) &&
    SECONDARIES.some((g) => g.id === ids[1]) &&
    MELEES.some((m) => m.id === ids[2])
  );
}

/** Slot 0 = primary, 1 = secondary, 2 = melee (keys 1–3). */
export function makeLoadout(ids: LoadoutIds): WeaponDef[] {
  return [WEAPONS[ids[0]] ?? LONGBOW, WEAPONS[ids[1]] ?? SERVICE, WEAPONS[ids[2]] ?? BUTTERFLY];
}

export const SLOT = { primary: 0, secondary: 1, melee: 2 } as const;
export const SLOT_COUNT = 3;

/** Movement multiplier for the weapon in hand (CS: speed comes from the weapon; 250 u/s = ×1). Scoped snipers are slower. */
export const speedMulOf = (def: WeaponDef | undefined, ads = 0) => {
  if (!def) return 1;
  const speed = def.kind === 'gun' && def.zoomSpeed && ads > 0.5 ? def.zoomSpeed : def.maxSpeed;
  return speed / 250;
};
