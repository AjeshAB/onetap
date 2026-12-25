import { bulletDamage, createWeaponState, shotRng, tickWeapon, type GunDef } from '@blockops/shared';

/** Gun stats for the loadout tablet, computed from the shared defs. */
export type StatKey = 'damage' | 'rate' | 'accuracy' | 'mobility' | 'range' | 'recoil';

export interface GunStat {
  key: StatKey;
  label: string;
  /** 0..1 bar fill. */
  bar: number;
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

export function gunStats(g: GunDef): GunStat[] {
  const a = g.accuracy, st = g.spread.stand;
  // Hip-fire first-shot spread.
  const firstSpread = a.type === 'fixed' ? st[0] : st[0] + st[1] * (1 - a.init);
  return [
    { key: 'damage', label: 'Damage', bar: clamp01(bulletDamage(g, 10, 'chest') / 100) },
    { key: 'rate', label: 'Fire rate', bar: clamp01(g.rpm / 950) },
    { key: 'accuracy', label: 'Accuracy', bar: clamp01(1 - firstSpread / 0.045) },
    { key: 'recoil', label: 'Control', bar: clamp01(1 - peakRecoil(g) / 8) },
    { key: 'mobility', label: 'Mobility', bar: clamp01((g.maxSpeed - 195) / 70) },
    { key: 'range', label: 'Range', bar: clamp01(Math.pow(g.rangeMod, 40 / 12.5)) },
  ];
}
