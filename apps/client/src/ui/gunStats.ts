import { ATTACHMENTS, SUPPRESSOR, bulletDamage, createWeaponState, effectiveGun, shotRng, tickWeapon, type AttachmentSet, type GunDef } from '@blockops/shared';

/** Gun stats for the loadout tablet, computed from the shared defs with what's on the gun. */
export type StatKey = 'damage' | 'rate' | 'accuracy' | 'mobility' | 'range' | 'recoil';

export interface GunStat {
  key: StatKey;
  label: string;
  /** 0..1 bar fill. */
  bar: number;
  /** The value under it, for the % a part changes it by. Is more better? */
  raw: number;
  higher: boolean;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Peak view kick (degrees) over the first 10 rounds, standing, simulated with the real weapon code.
 */
const peakCache = new Map<string, number>();
function peakRecoil(g: GunDef): number {
  const hit = peakCache.get(g.id);
  if (hit !== undefined) return hit;
  const loadout = [g];
  const st = createWeaponState(loadout);
  st.draw = 0;
  const ctx = { speed: 0, grounded: true, crouched: false };
  let shots = 0, peak = 0;
  const want = Math.min(10, g.magSize);
  for (let t = 0; t < 900 && shots < want; t++) {
    const r = tickWeapon(loadout, st, { fire: t % 4 < 2, alt: false, reload: false, toggleMode: false, slot: 0 }, ctx, 1 / 60, (k) => shotRng(1, 7, k + t * 31));
    shots += r.shots.length;
    peak = Math.max(peak, Math.hypot(st.punchPitch, st.punchYaw));
  }
  peakCache.set(g.id, peak);
  return peak;
}

export function gunStats(base: GunDef, att: AttachmentSet = {}): GunStat[] {
  const g = effectiveGun(base, att.barrel === SUPPRESSOR), tighter = (att.rail && ATTACHMENTS[att.rail]?.hipSpreadMul) || 1;
  const a = g.accuracy, st = g.spread.stand;
  // Hip-fire first-shot spread.
  const spread = (a.type === 'fixed' ? st[0] : st[0] + st[1] * (1 - a.init)) * tighter;
  const body = Math.min(100, bulletDamage(g, 10, 'chest')), kick = peakRecoil(base), range = Math.pow(g.rangeMod, 40 / 12.5);
  return [
    { key: 'damage', label: 'Damage', bar: clamp01(body / 100), raw: body, higher: true },
    { key: 'rate', label: 'Fire rate', bar: clamp01(g.rpm / 950), raw: g.rpm, higher: true },
    { key: 'accuracy', label: 'Accuracy', bar: clamp01(1 - spread / 0.045), raw: spread, higher: false },
    { key: 'recoil', label: 'Control', bar: clamp01(1 - kick / 8), raw: kick, higher: false },
    { key: 'mobility', label: 'Mobility', bar: clamp01((g.maxSpeed - 195) / 70), raw: g.maxSpeed, higher: true },
    { key: 'range', label: 'Range', bar: clamp01(range), raw: range, higher: true },
  ];
}

/** How much better (+) or worse (-) a stat got: 0.2 = 20% better. */
export function statDelta(from: GunStat, to: GunStat): number {
  if (from.raw === to.raw || !from.raw) return 0;
  return from.higher ? to.raw / from.raw - 1 : 1 - to.raw / from.raw;
}
