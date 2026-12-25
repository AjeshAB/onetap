import * as THREE from 'three';
import { ATTACHMENTS, railIs } from '@blockops/shared';
import { ATT_VISUALS, attFile, type WeaponVisual } from '../game/WeaponCatalog.ts';
import { scopeLensMaterial, sightGlassMaterial } from './ScopeLens.ts';
import { WEAPON_MATERIAL, loadWeaponModel } from './WeaponModels.ts';

/**
 * The parts on a gun (docs/design/WEAPONS.md, "Attachments"): the Micro Dot, a laser or a light, a suppressor. In your hands,
 * on other players and in the icons. Where they sit is the gun's (WeaponCatalog `mounts`).
 */

/** Drawn before the frame is copied for the lenses, so a sight's glass shows its own housing (Game's frame). */
export const OPTIC_BODY_LAYER = 1;

export interface MountedOptic {
  group: THREE.Group;
  /** Centre of the window (gun space): the eye looks through it when aiming, this far behind it. */
  window: THREE.Vector3;
  eyeRelief: number;
}

/** A sight on `gun`, drawn `k` times as big as life. `seeThrough`: its glass is a lens (only in your own hands). */
export async function mountOptic(id: string, gun: WeaponVisual, k: number, seeThrough: boolean): Promise<MountedOptic | null> {
  const v = ATT_VISUALS[id], mount = gun.mounts?.optic;
  if (!v || !mount) return null;
  const m = await loadWeaponModel(v.file, v.length * k * (gun.opticScale ?? 1), { stripGlass: seeThrough });
  const group = new THREE.Group(), body = new THREE.Mesh(m.geometry, WEAPON_MATERIAL);
  if (seeThrough) body.layers.set(OPTIC_BODY_LAYER);
  group.add(body);
  const glass = m.glassRear ?? m.box;
  if (seeThrough && m.glassGeometry) group.add(new THREE.Mesh(m.glassGeometry, v.zoom ? scopeLensMaterial(v.zoom, glass, true) : sightGlassMaterial(glass)));
  group.position.set(mount[0] * k, mount[1] * k - m.box.min.y, mount[2] * k); // (its bottom at the mount)
  const window = glass.getCenter(new THREE.Vector3());
  window.z = glass.max.z;
  return { group, window: window.add(group.position), eyeRelief: (gun.opticEyeRelief ?? v.eyeRelief) * (v.zoom ? 0.7 : 1) }; // (a scope closer: its glass is what you see by)
}

export interface MountedRail {
  group: THREE.Group;
  /** Where the beam leaves it (gun space). */
  emitter: THREE.Vector3;
}

/**
 * Clamp a laser or a light to the gun. The pack's lasers are made for a rail on top (body above the clamp), its lights for one
 * below, so each is turned to face the gun's side ('right') or to hang under it ('under').
 */
export async function mountRail(id: string, gun: WeaponVisual, k: number): Promise<MountedRail | null> {
  const v = ATT_VISUALS[id], rail = gun.mounts?.rail;
  if (!v || !rail || ATTACHMENTS[id]?.slot !== 'rail') return null;
  const m = await loadWeaponModel(attFile(id, gun), v.length * (rail.scale ?? 1) * k, { native: true });
  const inner = new THREE.Group();
  inner.add(new THREE.Mesh(m.geometry, WEAPON_MATERIAL));
  const laser = railIs(id, 'laser'), right = rail.side === 'right';
  inner.rotation.z = right ? (laser ? -Math.PI / 2 : Math.PI / 2) : laser ? Math.PI : 0;
  inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner), mid = box.getCenter(new THREE.Vector3());
  const [x, y, z] = rail.at, inset = laser ? rail.laserInset : rail.lightInset; // (sunk into the gun, toward the bore)
  const group = new THREE.Group();
  group.add(inner);
  group.position.set(right ? (x - inset) * k - box.min.x : x * k - mid.x, right ? y * k - mid.y : (y + inset) * k - box.max.y, z * k - mid.z);
  return { group, emitter: new THREE.Vector3(mid.x, mid.y, box.min.z - 0.002).add(group.position) };
}

/** What's on the gun in a hand. '' = nothing. */
export interface Fitted {
  optic: string;
  rail: string;
  suppressed: boolean;
}
export const BARE: Readonly<Fitted> = { optic: '', rail: '', suppressed: false };

interface Seat<T> { key: string; at: THREE.Object3D | null; part: T | null }

/**
 * Puts the parts on one gun and keeps them right while guns, parts and loads overtake each other: every place remembers what
 * it was last asked for (`key`), and a model that arrives for anything else is dropped.
 */
export class Fittings {
  private seats = {
    optic: { key: '', at: null, part: null } as Seat<MountedOptic>,
    rail: { key: '', at: null, part: null } as Seat<MountedRail>,
    barrel: { key: '', at: null, part: null } as Seat<{ mesh: THREE.Mesh; length: number }>,
  };
  /** `own`: the gun in your own hands (glass you look through). `changed`: something came on or went off. */
  constructor(private own: boolean, private changed: () => void = () => {}) {}

  get optic() { return this.seats.optic.part; }
  get rail() { return this.seats.rail.part; }
  get suppressor() { return this.seats.barrel.part; }

  /** `gun` at `k` times life size, its muzzle there; the parts go on `body`, a sight on `slide` if the gun has one. */
  put(gun: WeaponVisual | null, k: number, muzzle: THREE.Vector3, want: Readonly<Fitted>, body: THREE.Object3D, slide: THREE.Object3D = body) {
    const sup = gun?.suppressor;
    this.seat(this.seats.optic, gun && want.optic && `${gun.id} ${k} ${want.optic} ${slide.uuid}`, slide, () => mountOptic(want.optic, gun!, k, this.own), (o) => o.group);
    this.seat(this.seats.rail, gun && want.rail && `${gun.id} ${k} ${want.rail} ${body.uuid}`, body, () => mountRail(want.rail, gun!, k), (r) => r.group);
    this.seat(this.seats.barrel, sup && want.suppressed && `${gun!.id} ${k} ${body.uuid} ${muzzle.z}`, body, async () => {
      const at = muzzle.clone(), length = sup!.length * k, mesh = new THREE.Mesh((await loadWeaponModel(sup!.file, length)).geometry, WEAPON_MATERIAL);
      mesh.position.set(at.x, at.y, at.z - length / 2 + 0.007); // (its back end a little over the muzzle)
      return { mesh, length };
    }, (m) => m.mesh);
    if (this.off) {
      this.off = false;
      this.changed();
    }
  }

  /** Something came off: told once all three places are right, never with half of the last gun's parts still on. */
  private off = false;

  private seat<T>(s: Seat<T>, key: string | false | null | undefined, on: THREE.Object3D, load: () => Promise<T | null>, object: (part: T) => THREE.Object3D) {
    const k = key || '';
    if (s.key === k) return;
    s.key = k;
    if (s.at) {
      s.at.removeFromParent();
      s.at = s.part = null;
      this.off = true;
    }
    if (!k) return;
    load().then((part) => {
      if (!part || s.key !== k) return;
      s.part = part;
      on.add((s.at = object(part)));
      this.changed();
    }, (err) => {
      if (s.key === k) s.key = ''; // (asked for again: tried again)
      console.warn('[fittings] model failed to load', k, err);
    });
  }
}
