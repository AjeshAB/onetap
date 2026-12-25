import RAPIER from '@dimforge/rapier3d-compat';
import type { Block, MapDef } from '../map.ts';

export { RAPIER };

let ready: Promise<void> | null = null;
/** Initialise the Rapier WASM module once (safe to call many times). */
export function initPhysics(): Promise<void> {
  ready ??= RAPIER.init().then(() => undefined);
  return ready;
}

/**
 * Collision groups: (membership << 16) | filter.
 * Players only collide with the map (never with each other), so each player's
 * movement is independent: the server can simulate inputs as they arrive and the
 * client can predict without knowing where everyone else is.
 */
export const GROUP = {
  MAP: 0x0001,
  PLAYER: 0x0002,
  HITBOX: 0x0004,
  /** Invisible walls (`peopleOnly` blocks). They stop players walking; bullets go through. */
  PEOPLE: 0x0008,
} as const;
export const groups = (membership: number, filter: number) => (membership << 16) | filter;
export const MAP_GROUPS = groups(GROUP.MAP, 0xffff);
export const PLAYER_GROUPS = groups(GROUP.PLAYER, GROUP.MAP);
/** Query filter for line-of-sight, bullets and nav: only hits the map (not the walls for people only). */
export const STATIC_FILTER = groups(GROUP.PLAYER, GROUP.MAP);
/** The player's own body when moving: the map and the walls for people only. */
export const PLAYER_BODY_FILTER = groups(GROUP.PLAYER, GROUP.MAP | GROUP.PEOPLE);
/** Colliders of walls for people only: only player bodies bump into them. */
export const PEOPLE_GROUPS = groups(GROUP.PEOPLE, GROUP.PLAYER);
/** For otherwise unfiltered queries (client shots, camera): everything except the walls for people only. */
export const NOT_PEOPLE_ONLY = groups(0xffff, 0xffff & ~GROUP.PEOPLE);

/** Quaternion from Euler angles in degrees, XYZ order (matches three.js). */
export function eulerDegToQuat(r: [number, number, number]): { x: number; y: number; z: number; w: number } {
  const d = Math.PI / 360; // half-angle in radians per degree
  const c1 = Math.cos(r[0] * d), c2 = Math.cos(r[1] * d), c3 = Math.cos(r[2] * d);
  const s1 = Math.sin(r[0] * d), s2 = Math.sin(r[1] * d), s3 = Math.sin(r[2] * d);
  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 + s1 * s2 * c3,
    w: c1 * c2 * c3 - s1 * s2 * s3,
  };
}

export function blockQuat(b: Block) {
  return b.r ? eulerDegToQuat(b.r) : { x: 0, y: 0, z: 0, w: 1 };
}

/** Create a Rapier world containing the map's static colliders. Call `initPhysics()` first. */
export function createMapWorld(map: MapDef): RAPIER.World {
  // Gravity is applied by our own movement code, not by Rapier.
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  for (const b of map.blocks) {
    if (b.noCollide) continue;
    const desc = RAPIER.ColliderDesc.cuboid(b.s[0] / 2, b.s[1] / 2, b.s[2] / 2)
      .setTranslation(b.p[0], b.p[1], b.p[2])
      .setRotation(blockQuat(b))
      .setFriction(0)
      .setCollisionGroups(b.peopleOnly ? PEOPLE_GROUPS : MAP_GROUPS);
    world.createCollider(desc, body);
  }
  world.step(); // build the query structures
  return world;
}
