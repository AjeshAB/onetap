import * as THREE from 'three';
import type { Block, MapDef, Surface } from '@blockops/shared';
import { RAPIER, createMapWorld, initPhysics } from '@blockops/shared';
import { Seen } from './Seen.ts';

/** What a bullet or a blade meets: a wall's surface, or a pane of glass. */
export type HitSurface = Surface | 'glass';
const madeOf = (b: Block): HitSurface => (b.glass ? 'glass' : b.steel ? 'metal' : b.surface);
/** How far in front of a collider the thing you see may stand, and how far behind an invisible one (m, straight out of it). */
const FRONT = 0.2, BEHIND = 0.3;

/** Where a bullet or a blade lands, as you see it. */
export interface Landing {
  at: THREE.Vector3;
  /** Straight out of the face. */
  n: THREE.Vector3;
  surface: HitSurface | undefined;
  /** The block's colour (a model has colours of its own). */
  color: number | undefined;
}

/** Client wrapper around the shared map world + gameplay tags for hitboxes. */
export class Physics {
  readonly world: RAPIER.World;
  /** Collider handle → gameplay tag (e.g. target hitboxes). */
  readonly tags = new Map<number, { kind: 'target'; id: number; part: 'head' | 'body' }>();

  /** Map collider handle → its block's surface (footstep sounds). */
  private surfaces = new Map<number, Surface>();
  /** Thin visual floors laid over the ground (Saffron's paving, the bazaar floor): [x0, x1, z0, z1, top, surface]. */
  private overlays: [number, number, number, number, number, Surface][] = [];
  /** The same handles → the block itself. */
  private blocks = new Map<number, Block>();
  private seen: Seen;
  private landing: Landing = { at: new THREE.Vector3(), n: new THREE.Vector3(), surface: undefined, color: undefined };
  private way = new THREE.Vector3();
  private start = new THREE.Vector3();
  private downRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private hitRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  private isMap = (c: RAPIER.Collider) => this.surfaces.has(c.handle);

  private constructor(map: MapDef) {
    this.world = createMapWorld(map);
    // createMapWorld makes one collider per collidable block, in order, before anything else exists
    const solid = map.blocks.filter((b) => !b.noCollide);
    let i = 0;
    this.world.forEachCollider((c) => {
      const b = solid[i++];
      if (!b) return;
      this.surfaces.set(c.handle, b.hidden ? (b.surface === 'flat' ? 'flat' : 'wood') : b.surface);
      this.blocks.set(c.handle, b);
    });
    this.seen = new Seen(map);
    for (const b of map.blocks)
      if (b.noCollide && !b.r && b.s[1] <= 0.1 && b.s[0] >= 2 && b.s[2] >= 2)
        this.overlays.push([b.p[0] - b.s[0] / 2, b.p[0] + b.s[0] / 2, b.p[2] - b.s[2] / 2, b.p[2] + b.s[2] / 2, b.p[1] + b.s[1] / 2, b.surface]);
  }

  /** Surface of the map just below (x, y, z), e.g. under the player's feet. Undefined if nothing is close. */
  surfaceBelow(x: number, y: number, z: number, exclude?: RAPIER.Collider): Surface | undefined {
    const r = this.downRay;
    r.origin.x = x; r.origin.y = y + 0.15; r.origin.z = z;
    // Map geometry only (not the player, not the dummies' hitboxes)
    const hit = this.world.castRay(r, 0.6, true, undefined, undefined, exclude, undefined, this.isMap);
    if (!hit) return undefined;
    // A thin floor laid over the ground here is what you're actually walking on
    const top = y + 0.15 - hit.timeOfImpact;
    for (const o of this.overlays) if (x >= o[0] && x <= o[1] && z >= o[2] && z <= o[3] && Math.abs(o[4] - top) < 0.12) return o[5];
    return this.surfaces.get(hit.collider.handle);
  }

  /** The map block whose collider stopped a bullet at `at` (`n`: straight out of it). */
  private blockAt(at: THREE.Vector3, n: THREE.Vector3): Block | undefined {
    const r = this.hitRay;
    r.origin.x = at.x + n.x * 0.05; r.origin.y = at.y + n.y * 0.05; r.origin.z = at.z + n.z * 0.05;
    r.dir.x = -n.x; r.dir.y = -n.y; r.dir.z = -n.z;
    const hit = this.world.castRay(r, 0.12, true, undefined, undefined, undefined, undefined, this.isMap);
    return hit ? this.blocks.get(hit.collider.handle) : undefined;
  }

  /**
   * Where a bullet from `from` lands that was stopped at `at` (`n`: straight out of what stopped it): on what you see there
   * (Seen), not on the collider. Null: there's nothing there (the invisible walls round a map). One object, used again.
   */
  land(from: THREE.Vector3, at: THREE.Vector3, n: THREE.Vector3): Landing | null {
    const l = this.landing, b = this.blockAt(at, n), unseen = !!b?.hidden && !b.glass;
    const way = this.way.subVectors(at, from), dist = way.length();
    l.at.copy(at);
    l.n.copy(n);
    l.surface = b && madeOf(b);
    l.color = b && !unseen ? b.color : undefined;
    if (dist < 1e-3) return l;
    way.divideScalar(dist);
    // At a slant it's a longer way through the same few centimetres.
    const slant = 1 / Math.max(0.12, Math.abs(way.dot(n))), front = Math.min(dist, FRONT * slant);
    const s = this.seen;
    if (s.find(this.start.copy(at).addScaledVector(way, -front), way, front + (unseen ? BEHIND * slant : 0.01))) {
      l.at.copy(this.start).addScaledVector(way, s.t);
      l.n.copy(s.n);
      if (s.block) { l.surface = madeOf(s.block); l.color = s.block.color; }
      else { l.surface = unseen ? l.surface : 'wood'; l.color = undefined; }
      return l;
    }
    return unseen ? null : l;
  }

  static async create(map: MapDef): Promise<Physics> {
    await initPhysics();
    return new Physics(map);
  }

  step() {
    this.world.step();
  }

  dispose() {
    this.world.free();
  }
}
