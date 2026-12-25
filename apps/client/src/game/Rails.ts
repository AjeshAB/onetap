import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { ATTACHMENTS, NOT_PEOPLE_ONLY, railIs, rayHitPlayer, type HitboxPose } from '@blockops/shared';
import type { RemotePlayers } from '../net/RemotePlayers.ts';
import { Beams } from '../render/Beams.ts';
import { MAX_LIGHTS, clearFlashlights, setFlashlight } from '../render/ShotLights.ts';
import type { Viewmodel } from '../render/Viewmodel.ts';

/** Your own beam or light starts this far out (m), on the line from your eye through the part. */
const OUT = 0.9;
/** How far a laser goes (m). */
const REACH = 120;

/** Whose view it is this frame. */
export interface RailView {
  world: RAPIER.World;
  /** Your own body, for the rays to leave out. */
  self: RAPIER.Collider;
  camera: THREE.PerspectiveCamera;
  viewmodel: Viewmodel;
  /** The gun on the screen belongs to somebody alive (you, or the one watched in first person). */
  held: boolean;
  /** Its laser or light is switched on. */
  on: boolean;
  /** What's on its rail ('' = nothing). */
  rail: string;
  scoped: boolean;
  /** Where you stand, for the others' beams to end on you. Null: you're dead or watching. */
  me: HitboxPose | null;
  remotes: RemotePlayers | null;
}

/**
 * Everyone's lasers and lights, once a frame. Yours leaves the gun as you see it (Viewmodel.railRay), the others' theirs. Four
 * lights really light the world (ShotLights): yours and the three nearest.
 */
export class Rails {
  readonly beams = new Beams();
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
  private from = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private to = new THREE.Vector3();
  private eye = new THREE.Vector3();
  private way = new THREE.Vector3();
  private out = OUT;
  /** The others' lights that shine, the nearest first. */
  private near = Array.from({ length: MAX_LIGHTS - 1 }, () => ({ d2: 0, from: new THREE.Vector3(), dir: new THREE.Vector3() }));
  private nNear = 0;
  private v: RailView | null = null;

  update(v: RailView, dt: number) {
    this.v = v;
    this.nNear = 0;
    this.beams.begin();
    let lights = 0;
    const light = railIs(v.rail, 'light');
    if (v.held && v.on && v.rail) {
      const out = this.own(v, light, dt);
      if (out && light) setFlashlight(lights++, this.from, this.dir);
      else if (out) {
        // Up close it's as thin on the screen as it is further out, and so is its dot.
        const hit = this.stop(v, this.from, this.dir, 0) < REACH;
        this.beams.laser(this.from, this.to, ATTACHMENTS[v.rail]!.beam!, hit, Math.min(1, this.to.distanceTo(v.camera.position) / OUT), Math.min(1, out / OUT));
      }
    }
    v.remotes?.forEachRail(this.other);
    for (let i = 0; i < this.nNear; i++) setFlashlight(lights++, this.near[i]!.from, this.near[i]!.dir, 0.85);
    clearFlashlights(lights);
    this.beams.end();
  }

  /** Nobody's (the menu). */
  clear() {
    this.beams.begin();
    this.beams.end();
    clearFlashlights();
  }

  /** How far to the first wall (m); `far` if there's none. */
  private wall(v: RailView, from: THREE.Vector3, dir: THREE.Vector3, far: number): number {
    const r = this.ray;
    r.origin.x = from.x; r.origin.y = from.y; r.origin.z = from.z;
    r.dir.x = dir.x; r.dir.y = dir.y; r.dir.z = dir.z;
    return v.world.castRay(r, far, true, undefined, NOT_PEOPLE_ONLY, v.self)?.timeOfImpact ?? far;
  }

  /** How far player `id`'s beam (0: yours) goes, to the first wall or player. `to`: where that is. */
  private stop(v: RailView, from: THREE.Vector3, dir: THREE.Vector3, id: number): number {
    let t = this.wall(v, from, dir, REACH);
    t = v.remotes?.beamStop(from, dir, t, id) ?? t;
    if (id && v.me) t = rayHitPlayer(from, dir, t, v.me)?.t ?? t;
    this.to.copy(from).addScaledVector(dir, t);
    return t;
  }

  /**
   * Your own: from / dir. Out along the line from your eye through the part, OUT m of it but never more than half the way to a
   * wall, or near one it would start behind it. Back: how far out it starts, 0 = nothing to draw.
   */
  private own(v: RailView, light: boolean, dt: number): number {
    const { from, dir } = this;
    let out = OUT;
    if (!v.viewmodel.railRay(v.camera, from, dir)) {
      // Behind a scope: from just under it, straight ahead. A light shines on while the gun is still on its way up.
      if (!v.scoped && (!light || v.viewmodel.hidden)) return 0;
      v.camera.getWorldDirection(dir);
      from.copy(dir).multiplyScalar(0.6).y -= 0.08;
      out = from.length();
    }
    from.normalize();
    out = Math.min(out, this.wall(v, v.camera.position, from, 2 * out) / 2);
    // Past a corner it slides back out instead of jumping (the dot would jump with it).
    if (out > this.out) out = Math.min(out, this.out + (OUT + 0.1 - this.out) * Math.min(1, dt * 12));
    this.out = out = Math.max(0.02, out);
    from.multiplyScalar(out).add(v.camera.position);
    return out;
  }

  private other = (id: number, from: THREE.Vector3, dir: THREE.Vector3, rail: string, at: THREE.Vector3) => {
    const v = this.v!;
    // A gun pushed into a wall: it shines on this side of it, not out of the other.
    const eye = this.eye.set(at.x, from.y, at.z), way = this.way.subVectors(from, eye), l = way.length();
    if (l > 0.01) {
      const wall = this.wall(v, eye, way.multiplyScalar(1 / l), l);
      if (wall < l) from.copy(eye).addScaledVector(way, wall * 0.95);
    }
    const t = this.stop(v, from, dir, id);
    if (railIs(rail, 'laser')) return this.beams.laser(from, this.to, ATTACHMENTS[rail]!.beam!, t < REACH, 1.5);
    this.beams.cone(from, dir, t);
    const d2 = from.distanceToSquared(v.camera.position), { near } = this;
    let i = Math.min(this.nNear, near.length - 1);
    if (this.nNear === near.length && d2 >= near[i]!.d2) return;
    const spot = near[i]!;
    for (; i > 0 && near[i - 1]!.d2 > d2; i--) near[i] = near[i - 1]!;
    near[i] = spot;
    spot.d2 = d2;
    spot.from.copy(from);
    spot.dir.copy(dir);
    this.nNear = Math.min(near.length, this.nNear + 1);
  };
}
