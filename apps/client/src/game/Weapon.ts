import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import {
  DEFAULT_LOADOUT,
  aimDir,
  makeLoadout,
  bulletDamage,
  meleeDamage,
  createWeaponState,
  currentSpread,
  gunInHand,
  shotRng,
  tickWeapon,
  type GunDef,
  type HitZone,
  type LoadoutIds,
  type MeleeDef,
  type WeaponDef,
  type WeaponInput,
  type WeaponMods,
  type WeaponState,
  NOT_PEOPLE_ONLY,
} from '@blockops/shared';
import type { Physics } from './Physics.ts';

export interface ShotResult {
  origin: THREE.Vector3;
  dir: THREE.Vector3;
  end: THREE.Vector3;
  normal: THREE.Vector3 | null;
  /** Practice dummy hit (offline). */
  targetId: number | null;
  /** Remote player hit (online, predicted — the server confirms damage). */
  playerId: number | null;
  head: boolean;
  killed: boolean;
  melee: boolean;
}

export interface WeaponContext {
  eye: THREE.Vector3;
  yaw: number;
  pitch: number;
  speed: number;
  grounded: boolean;
  crouched: boolean;
  sprinting: boolean;
  exclude: RAPIER.Collider;
  playerId: number;
  seq: number;
  /** The magazine never runs dry (the server does the same). */
  infAmmo?: boolean;
  /** A scoped sniper is steady in the air (the server does the same). */
  steadyAir?: boolean;
}

/** Ray test against remote players (rendered positions) → nearest hit. */
export type RemoteHitTest = (o: THREE.Vector3, d: THREE.Vector3, maxT: number, pad: number) => { id: number; t: number; head: boolean; zone: HitZone } | null;

/**
 * Client weapon: the shared deterministic WeaponState (identical to the server's, CS 1.6 model)
 * plus local presentation — raycasts for instant feedback and practice dummies. Recoil is the
 * state's view punch (the camera adds it; it decays by itself), not a change to the player's aim.
 */
export class Weapon {
  /** Weapons in hand: slot 0 primary, 1 secondary, 2 melee. */
  loadout: WeaponDef[] = makeLoadout(DEFAULT_LOADOUT);
  loadoutIds: LoadoutIds = [...DEFAULT_LOADOUT];
  st: WeaponState = createWeaponState(this.loadout);

  constructor(private readonly physics: Physics) {}

  get def(): WeaponDef {
    return this.loadout[this.st.slot]!;
  }

  /** New weapons (spawn or loadout change): fresh state, same slot — the server does the same. */
  setLoadout(ids: LoadoutIds, mods?: WeaponMods) {
    this.loadoutIds = [...ids];
    this.loadout = makeLoadout(this.loadoutIds);
    this.mods = mods;
    this.reset();
  }
  private mods: WeaponMods | undefined;

  /** Other parts on the guns you have (the rest of their state stays): the server's 'mods', or practice. */
  setMods(m: WeaponMods) {
    this.mods = m;
    const { st } = this;
    st.suppressed = [...m.suppressed];
    st.optic = [...m.optic];
    st.rail = [...m.rail];
  }
  get suppressed(): boolean {
    return !!this.st.suppressed[this.st.slot];
  }

  /** The gun in hand, with the numbers it has with its suppressor on. */
  get gun(): GunDef | null {
    return gunInHand(this.loadout, this.st);
  }
  get ads() {
    return this.st.ads;
  }
  get mag() {
    return this.st.mags[this.st.slot] ?? 0;
  }
  get mode() {
    return this.st.modes[this.st.slot] ?? 'semi';
  }
  get reloading() {
    return this.st.reloading;
  }
  get slot() {
    return this.st.slot;
  }

  reset() {
    const slot = this.st.slot;
    this.st = createWeaponState(this.loadout, this.mods);
    this.st.slot = slot;
    const d = this.loadout[slot];
    if (d?.kind === 'gun') this.st.accuracy = d.accuracy.init;
  }

  currentSpread(ctx: { speed: number; grounded: boolean; crouched: boolean; steadyAir?: boolean }): number {
    const g = this.gun;
    return g ? currentSpread(g, this.st, ctx) : 0;
  }

  tick(
    dt: number,
    inp: WeaponInput,
    ctx: WeaponContext,
    onTargetHit: (targetId: number, head: boolean, damage: number) => boolean,
    remoteHit: RemoteHitTest | null,
  ) {
    const res = tickWeapon(this.loadout, this.st, inp, { speed: ctx.speed, grounded: ctx.grounded, crouched: ctx.crouched, sprinting: ctx.sprinting, infAmmo: ctx.infAmmo, steadyAir: ctx.steadyAir }, dt, (k) => shotRng(ctx.playerId, ctx.seq, k));
    const out = { ...res, results: [] as ShotResult[] };

    for (const s of res.shots) {
      // Same direction the server uses: view + punch at the time of the shot, plus spread.
      const d = aimDir(ctx.yaw + s.aimYaw, ctx.pitch + s.aimPitch, s.spreadX, s.spreadY);
      const g = this.gun!;
      out.results.push(this.trace(ctx, new THREE.Vector3(d.x, d.y, d.z), g.range, 0, (zone, dist) => bulletDamage(g, dist, zone), onTargetHit, remoteHit, false));
    }
    if (res.swing && this.def.kind === 'melee') {
      const knife: MeleeDef = this.def;
      const spec = res.swing === 'stab' ? knife.stab : knife.slash;
      const d = aimDir(ctx.yaw, ctx.pitch);
      // Same as the server: reach to the body surface, the pad only adds sideways forgiveness.
      out.results.push(this.trace(ctx, new THREE.Vector3(d.x, d.y, d.z), spec.range - knife.hitPad, knife.hitPad, (zone) => meleeDamage(spec.damage, zone, knife.armorRatio), onTargetHit, remoteHit, true));
    }
    return out;
  }

  private trace(
    ctx: WeaponContext,
    dir: THREE.Vector3,
    range: number,
    pad: number,
    damageFor: (zone: HitZone, distance: number) => number,
    onTargetHit: (targetId: number, head: boolean, damage: number) => boolean,
    remoteHit: RemoteHitTest | null,
    melee: boolean,
  ): ShotResult {
    const origin = ctx.eye.clone();
    const ray = new RAPIER.Ray(origin, dir);
    const hit = this.physics.world.castRayAndGetNormal(ray, range, true, undefined, NOT_PEOPLE_ONLY, ctx.exclude);
    const r: ShotResult = { origin, dir, end: origin.clone().addScaledVector(dir, range), normal: null, targetId: null, playerId: null, head: false, killed: false, melee };
    let mapT = range;
    if (hit) {
      mapT = hit.timeOfImpact;
      r.end.copy(origin).addScaledVector(dir, mapT);
      r.normal = new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z);
      const tag = this.physics.tags.get(hit.collider.handle);
      if (tag?.kind === 'target') {
        r.targetId = tag.id;
        r.head = tag.part === 'head';
        r.killed = onTargetHit(tag.id, r.head, damageFor(r.head ? 'head' : 'chest', mapT));
      }
    }
    if (melee && r.targetId === null) {
      // Practice dummies: the same forgiving hit volume as players get (a ball swept along the swing).
      const sweep = this.physics.world.castShape(origin, { x: 0, y: 0, z: 0, w: 1 }, dir, new RAPIER.Ball(pad), 0, mapT, false, undefined, NOT_PEOPLE_ONLY, ctx.exclude);
      const tag = sweep ? this.physics.tags.get(sweep.collider.handle) : undefined;
      if (sweep && tag?.kind === 'target') {
        r.targetId = tag.id;
        r.head = tag.part === 'head';
        r.end.copy(origin).addScaledVector(dir, sweep.time_of_impact + pad);
        r.normal = null;
        r.killed = onTargetHit(tag.id, r.head, damageFor(r.head ? 'head' : 'chest', sweep.time_of_impact));
      }
    }
    if (remoteHit && r.targetId === null) {
      const p = remoteHit(origin, dir, mapT, pad);
      if (p) {
        r.playerId = p.id;
        r.head = p.head;
        r.end.copy(origin).addScaledVector(dir, p.t);
        r.normal = null;
      }
    }
    return r;
  }
}
