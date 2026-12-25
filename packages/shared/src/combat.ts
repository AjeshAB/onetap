import { PLAYER } from './constants.ts';
import type { Vec3 } from './movement.ts';
import type { GunDef } from './weapons/defs.ts';
import { CHARACTER } from './character/skin.ts';

/** Combat tuning (docs/design/COMBAT_FEEL.md). Live-tunable via the F4 panel (dev). */
export const COMBAT = {
  /** Hit-zone multipliers. CS head is ×4; ours is 2.5 (owner balance pass: blocky heads are easy to hit). Arms count as chest. */
  headMul: 2.5,
  chestMul: 1,
  stomachMul: 1.25,
  legsMul: 0.75,
  /** Everyone is treated as wearing kevlar + helmet (owner decision: like a normal CS round). Legs aren't covered. */
  armor: true,
  /** CS ARMOR_RATIO: with armor, health damage = damage × armorBase × weapon armor ratio (≤ 1). */
  armorBase: 0.5,
  /** Default health (practice). Online rooms use the host's setting (MATCH.hpOptions). */
  maxHp: 100,
  regenDelay: 3,
  /** Multi-kills (double, triple…): each kill within this many seconds of the last (docs/design/HUD.md). */
  multiKillWindow: 4,
  regenRate: 25,
  respawnTime: 3,
  spawnProtection: 2,
  assistDamage: 30,
  assistWindow: 5,
  /** Lag compensation never rewinds further than this (ticks @ 60 Hz). */
  maxRewindTicks: 30,
  /**
   * Sprint accuracy penalty (owner: firing from a sprint should be all over the place). Builds up over
   * `sprintPenaltyRise` s of sprinting and fades over `sprintPenaltyDecay` s after you stop (firing stops the sprint);
   * at full penalty spread is × `sprintSpreadMul`.
   */
  sprintSpreadMul: 5,
  sprintPenaltyRise: 0.25,
  sprintPenaltyDecay: 0.45,
};

/** What the host can pick when creating a room (kill limits: ONETAP), and what every match goes by. */
export const MATCH = {
  timeLimits: [5, 10, 15, 20, 30] as const,
  /** Seconds the results screen stays up before the next match starts. */
  resultsTime: 20, // owner: time to read the results tablet and vote on the next map
  /** Health per player, chosen by the host at room creation. What kills in one hit (oneTapKills) ignores it. */
  hpOptions: [50, 75, 100, 150, 200] as const,
  defaultHp: 100,
};

/** Eye position for a player's feet + crouch state (matches eyeHeight()). */
export function eyeOf(x: number, y: number, z: number, crouched: boolean): Vec3 {
  return { x, y: y + (crouched ? PLAYER.crouchEye : PLAYER.standEye), z };
}

/** View direction from yaw/pitch plus a small spread offset in view space (Euler 'YXZ', yaw 0 = −Z). */
export function aimDir(yaw: number, pitch: number, spreadX = 0, spreadY = 0): Vec3 {
  let x = spreadX, y = spreadY, z = -1;
  const l = Math.hypot(x, y, z);
  x /= l; y /= l; z /= l;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const y1 = y * cp - z * sp;
  const z1 = y * sp + z * cp;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  return { x: x * cy + z1 * sy, y: y1, z: -x * sy + z1 * cy };
}

export type HitZone = 'head' | 'chest' | 'stomach' | 'legs';

/** CS range step: damage × rangeMod per 500 units (= 12.5 m at 0.025 m/unit). */
export const CS_RANGE_STEP = 12.5;

function zoneMul(zone: HitZone, overrides?: Partial<Record<HitZone, number>>): number {
  const o = overrides?.[zone];
  if (o !== undefined) return o;
  return zone === 'head' ? COMBAT.headMul : zone === 'stomach' ? COMBAT.stomachMul : zone === 'legs' ? COMBAT.legsMul : COMBAT.chestMul;
}

/** Armor reduction (CS TakeDamage with kevlar + helmet; legs unarmored). */
function armorFactor(zone: HitZone, weaponArmorRatio: number): number {
  return COMBAT.armor && zone !== 'legs' ? Math.min(1, COMBAT.armorBase * weaponArmorRatio) : 1;
}

/** Damage that always kills (ground rules: AWP anywhere, Scout/Sixer headshots), whatever the room's health. */
export const ONE_HIT_KILL = 1e6;

/**
 * Health damage of one bullet: CS range falloff (integer, like FireBullets3) × hit zone × armor.
 */
export function bulletDamage(gun: GunDef, distance: number, zone: HitZone): number {
  if (gun.oneHit === 'any' || (gun.oneHit === 'head' && zone === 'head')) return ONE_HIT_KILL;
  const base = Math.floor(gun.damage * Math.pow(gun.rangeMod, distance / CS_RANGE_STEP));
  return base * zoneMul(zone, gun.zones) * armorFactor(zone, gun.armorRatio);
}

/** Health damage of a melee hit (no range falloff). */
export function meleeDamage(base: number, zone: HitZone, armorRatio: number): number {
  return base * zoneMul(zone) * armorFactor(zone, armorRatio);
}

/**
 * Player hitboxes, axis-aligned (rotation-invariant), matching the skinned character (docs/design/CHARACTERS.md):
 * body column feet→shoulders (split into legs / stomach / chest by height), head cube on top.
 * The column is 0.6 m square, wider than the 0.45 × 0.225 m body on purpose (arms, and so a side-on player isn't
 * harder to hit). Crouched: the deep-crouch pose's heights (CHARACTER.crouch*).
 */
const BODY_HALF = 0.3;
const HEAD_HALF = CHARACTER.headSize / 2;
const STAND_SHOULDER = CHARACTER.shoulders;

export interface HitboxPose {
  x: number;
  y: number;
  z: number;
  crouched: boolean;
}

function rayBox(o: Vec3, d: Vec3, min: [number, number, number], max: [number, number, number], maxT: number): number | null {
  let t0 = 0, t1 = maxT;
  const od = [o.x, o.y, o.z], dd = [d.x, d.y, d.z];
  for (let i = 0; i < 3; i++) {
    const inv = 1 / dd[i]!;
    let a = (min[i]! - od[i]!) * inv;
    let b = (max[i]! - od[i]!) * inv;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  return t0;
}

/** Ray vs one player's hitboxes. Returns distance, zone, and whether the head was hit (nearest box wins). */
export function rayHitPlayer(o: Vec3, d: Vec3, maxT: number, p: HitboxPose, pad = 0): { t: number; head: boolean; zone: HitZone } | null {
  const shoulder = p.y + (p.crouched ? CHARACTER.crouchShoulders : STAND_SHOULDER);
  const bh = BODY_HALF + pad, hh = HEAD_HALF + pad;
  const body = rayBox(o, d, [p.x - bh, p.y, p.z - bh], [p.x + bh, shoulder, p.z + bh], maxT);
  const head = rayBox(o, d, [p.x - hh, shoulder, p.z - hh], [p.x + hh, shoulder + hh * 2, p.z + hh], maxT);
  if (head !== null && (body === null || head <= body)) return { t: head, head: true, zone: 'head' };
  if (body !== null) {
    // Zone by the height where the ray entered: legs below the hips, stomach just above, chest up to the shoulders.
    const hy = o.y + d.y * body - p.y;
    const hips = p.crouched ? CHARACTER.crouchHips : CHARACTER.hips;
    const zone: HitZone = hy < hips ? 'legs' : hy < hips + (CHARACTER.stomachTop - CHARACTER.hips) ? 'stomach' : 'chest';
    return { t: body, head: false, zone };
  }
  return null;
}
