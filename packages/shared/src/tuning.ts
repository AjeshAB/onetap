import { COMBAT } from './combat.ts';
import { MOVE } from './movement.ts';
import { ALL_WEAPONS, KNIFE, PRIMARIES, SECONDARIES, type GunDef } from './weapons/defs.ts';

/**
 * Dev-only live tuning (F4 panel, TRD-003 FR-17). A whitelist of numeric fields on the shared
 * definition objects, mutated in place on the server and on every client so prediction stays exact.
 * Paths look like `longbow.damage`. Never enabled in production builds/servers.
 */
export interface Tunable {
  path: string;
  group: string;
  label: string;
  min: number;
  max: number;
  step: number;
  /** Shown as a checkbox (0/1). */
  bool?: boolean;
}

/** Roots for paths like `longbow.damage` (weapon ids) and `COMBAT.headMul`. */
const ROOTS: Record<string, object> = { COMBAT, MOVE, KNIFE, ...Object.fromEntries(ALL_WEAPONS.map((w) => [w.id, w])) };

/** Per-gun sliders, shaped by the gun's CS model (accuracy type, shell reload). */
const gun = (def: GunDef): Tunable[] => {
  const id = def.id;
  const group = `${def.name} (${def.cs})`;
  const fixed = def.accuracy.type === 'fixed';
  const term = (k: 'stand' | 'move' | 'air' | 'duck') => (fixed ? `${id}.spread.${k}.0` : `${id}.spread.${k}.1`);
  const t: Tunable[] = [
    { path: `${id}.damage`, group, label: 'Damage per bullet', min: 1, max: 200, step: 1 },
    { path: `${id}.armorRatio`, group, label: 'Armor penetration ratio', min: 0.5, max: 2, step: 0.05 },
    { path: `${id}.rpm`, group, label: 'Fire rate (RPM)', min: 20, max: 1200, step: 1 },
    { path: `${id}.magSize`, group, label: 'Magazine size', min: 1, max: 100, step: 1 },
    { path: `${id}.drawTime`, group, label: 'Draw time (s)', min: 0, max: 2, step: 0.05 },
    { path: `${id}.maxSpeed`, group, label: 'Move speed (CS units, 250 = knife)', min: 100, max: 300, step: 1 },
    { path: term('stand'), group, label: 'Spread standing', min: 0, max: 0.3, step: 0.0005 },
    { path: term('move'), group, label: 'Spread moving', min: 0, max: 0.5, step: 0.001 },
    { path: term('air'), group, label: 'Spread in the air', min: 0, max: 2, step: 0.005 },
    { path: `${id}.adsFov`, group, label: 'Aim zoom (FOV ×)', min: 0.1, max: 1, step: 0.01 },
  ];
  t.push({ path: `${id}.rangeMod`, group, label: 'Range modifier (per 12.5 m)', min: 0.5, max: 1, step: 0.005 });
  if (def.shellReload) t.push({ path: `${id}.shellReload.perShell`, group, label: 'Reload per round (s)', min: 0.1, max: 2, step: 0.05 });
  else t.push({ path: `${id}.reloadTime`, group, label: 'Reload time (s)', min: 0.3, max: 6, step: 0.05 });
  if (def.spread.duck) t.push({ path: term('duck'), group, label: 'Spread crouched', min: 0, max: 0.3, step: 0.0005 });
  if (def.spread.unscoped) t.push({ path: `${id}.spread.unscoped`, group, label: 'Extra spread unscoped', min: 0, max: 0.3, step: 0.005 });
  const a = def.accuracy;
  if (a.type === 'time') {
    t.push(
      { path: `${id}.accuracy.recover`, group, label: 'Tap interval for full accuracy (s)', min: 0.05, max: 1.5, step: 0.005 },
      { path: `${id}.accuracy.rate`, group, label: 'Accuracy loss rate', min: 0, max: 1, step: 0.01 },
    );
  }
  t.push({ path: `${id}.kick.up`, group, label: 'Kick up per shot (°)', min: 0, max: 10, step: 0.1 });
  return t;
};

export const TUNABLES: Tunable[] = [
  { path: 'COMBAT.headMul', group: 'Combat', label: 'Headshot multiplier', min: 1, max: 6, step: 0.05 },
  { path: 'COMBAT.chestMul', group: 'Combat', label: 'Chest multiplier', min: 0.25, max: 3, step: 0.05 },
  { path: 'COMBAT.stomachMul', group: 'Combat', label: 'Stomach multiplier', min: 0.25, max: 3, step: 0.05 },
  { path: 'COMBAT.legsMul', group: 'Combat', label: 'Legs multiplier', min: 0.25, max: 3, step: 0.05 },
  { path: 'COMBAT.armor', group: 'Combat', label: 'Everyone wears kevlar + helmet', min: 0, max: 1, step: 1, bool: true },
  { path: 'COMBAT.armorBase', group: 'Combat', label: 'Armor ratio (CS 0.5)', min: 0.1, max: 1, step: 0.05 },
  { path: 'COMBAT.regenDelay', group: 'Combat', label: 'Regen delay (s)', min: 0, max: 10, step: 0.5 },
  { path: 'COMBAT.regenRate', group: 'Combat', label: 'Regen speed (HP/s)', min: 0, max: 100, step: 5 },
  { path: 'COMBAT.respawnTime', group: 'Combat', label: 'Respawn time (s)', min: 0.5, max: 10, step: 0.5 },
  { path: 'COMBAT.spawnProtection', group: 'Combat', label: 'Spawn protection (s)', min: 0, max: 5, step: 0.25 },
  { path: 'COMBAT.assistDamage', group: 'Combat', label: 'Assist damage needed', min: 5, max: 100, step: 5 },
  ...[...PRIMARIES, ...SECONDARIES].flatMap(gun),
  { path: 'KNIFE.slash.damage', group: 'Knives', label: 'Slash damage', min: 1, max: 150, step: 1 },
  { path: 'KNIFE.slash.interval', group: 'Knives', label: 'Slash interval (s)', min: 0.1, max: 2, step: 0.05 },
  { path: 'KNIFE.slash.range', group: 'Knives', label: 'Slash reach (m)', min: 0.3, max: 4, step: 0.05 },
  { path: 'KNIFE.stab.damage', group: 'Knives', label: 'Stab damage', min: 1, max: 150, step: 1 },
  { path: 'KNIFE.stab.interval', group: 'Knives', label: 'Stab interval (s)', min: 0.1, max: 3, step: 0.05 },
  { path: 'KNIFE.stab.range', group: 'Knives', label: 'Stab reach (m)', min: 0.3, max: 4, step: 0.05 },
  { path: 'KNIFE.hitPad', group: 'Knives', label: 'Hit volume (m around the aim line)', min: 0, max: 1, step: 0.01 },
  { path: 'KNIFE.backstabMul', group: 'Knives', label: 'Backstab multiplier', min: 1, max: 6, step: 0.1 },
  { path: 'KNIFE.armorRatio', group: 'Knives', label: 'Armor penetration ratio', min: 0.5, max: 2, step: 0.05 },
  { path: 'KNIFE.maxSpeed', group: 'Knives', label: 'Move speed (CS units)', min: 100, max: 300, step: 1 },
  { path: 'COMBAT.sprintSpreadMul', group: 'Movement', label: 'Sprint: spread × at full penalty', min: 1, max: 15, step: 0.1 },
  { path: 'COMBAT.sprintPenaltyRise', group: 'Movement', label: 'Sprint: penalty builds up over (s)', min: 0.01, max: 2, step: 0.01 },
  { path: 'COMBAT.sprintPenaltyDecay', group: 'Movement', label: 'Sprint: penalty fades over (s)', min: 0.01, max: 3, step: 0.01 },
  { path: 'MOVE.walkSpeed', group: 'Movement', label: 'Run speed with knife (m/s)', min: 1, max: 15, step: 0.1 },
  { path: 'MOVE.sprintSpeed', group: 'Movement', label: 'Sprint speed with knife (m/s)', min: 1, max: 20, step: 0.1 },
  { path: 'MOVE.crouchSpeed', group: 'Movement', label: 'Crouch speed (m/s)', min: 0.5, max: 10, step: 0.1 },
  { path: 'MOVE.adsSpeedMul', group: 'Movement', label: 'Speed while aiming (×)', min: 0.1, max: 1.5, step: 0.05 },
  { path: 'MOVE.jumpVelocity', group: 'Movement', label: 'Jump strength', min: 2, max: 15, step: 0.1 },
  { path: 'MOVE.gravity', group: 'Movement', label: 'Gravity', min: 5, max: 50, step: 0.5 },
  { path: 'MOVE.groundAccel', group: 'Movement', label: 'Ground acceleration', min: 1, max: 40, step: 0.5 },
  { path: 'MOVE.airAccel', group: 'Movement', label: 'Air control', min: 0, max: 20, step: 0.5 },
  { path: 'MOVE.friction', group: 'Movement', label: 'Friction', min: 0, max: 20, step: 0.5 },
  { path: 'MOVE.maxHorizontalSpeed', group: 'Movement', label: 'Max speed cap (m/s)', min: 5, max: 30, step: 0.5 },
  { path: 'MOVE.slide.boost', group: 'Movement', label: 'Slide boost (×)', min: 1, max: 2, step: 0.05 },
  { path: 'MOVE.slide.duration', group: 'Movement', label: 'Slide duration (s)', min: 0.1, max: 3, step: 0.05 },
  { path: 'MOVE.slide.cooldown', group: 'Movement', label: 'Slide cooldown (s)', min: 0, max: 5, step: 0.1 },
  { path: 'MOVE.slide.minSpeed', group: 'Movement', label: 'Slide min speed (m/s)', min: 0, max: 15, step: 0.1 },
  { path: 'MOVE.slide.maxSpeed', group: 'Movement', label: 'Slide max speed (m/s)', min: 1, max: 25, step: 0.5 },
];

const BY_PATH = new Map(TUNABLES.map((t) => [t.path, t]));

function locate(path: string): { obj: Record<string, unknown>; key: string } | null {
  const parts = path.split('.');
  let obj = ROOTS[parts[0]!] as Record<string, unknown> | undefined;
  for (let i = 1; obj && i < parts.length - 1; i++) obj = obj[parts[i]!] as Record<string, unknown> | undefined;
  const key = parts[parts.length - 1]!;
  return obj && key in obj ? { obj, key } : null;
}

export function getTune(path: string): number {
  const l = locate(path);
  if (!l) return 0;
  const v = l.obj[l.key];
  return typeof v === 'boolean' ? (v ? 1 : 0) : Number(v);
}

function setRaw(path: string, v: number) {
  const l = locate(path);
  if (!l) return;
  l.obj[l.key] = typeof l.obj[l.key] === 'boolean' ? v >= 0.5 : v;
}

/** Original values, captured at import (before any tuning). */
const DEFAULTS = new Map(TUNABLES.map((t) => [t.path, getTune(t.path)]));

export function defaultTune(path: string): number {
  return DEFAULTS.get(path) ?? 0;
}

/** Clamp + whitelist; returns the applied value or null if the path isn't tunable. */
export function sanitizeTune(path: unknown, value: unknown): { path: string; value: number } | null {
  if (typeof path !== 'string') return null;
  const t = BY_PATH.get(path);
  const n = Number(value);
  if (!t || !Number.isFinite(n)) return null;
  let v = Math.min(t.max, Math.max(t.min, n));
  if (t.bool) v = v >= 0.5 ? 1 : 0;
  return { path, value: v };
}

/** Reset everything to defaults, then apply `overrides` (path → value). Same call on server and clients. */
export function applyTuning(overrides: Record<string, number>) {
  for (const [path, v] of DEFAULTS) setRaw(path, v);
  for (const [path, value] of Object.entries(overrides)) {
    const s = sanitizeTune(path, value);
    if (s) setRaw(s.path, s.value);
  }
}
