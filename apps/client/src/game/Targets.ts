import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { TargetDef } from '@blockops/shared';
import type { Physics } from './Physics.ts';
import { CHARACTER, GROUP, SKIN_PX, groups } from '@blockops/shared';
import { Character } from '../render/character/Character.ts';
import { defaultSkinTexture } from '../render/character/DefaultSkins.ts';

/**
 * Training dummies: skinned characters (dummy skin, empty hands) with head and body hitboxes that match the model
 * (docs/design/CHARACTERS.md). Body box = torso + arms (16 × 12 × 4 px), head = 8 px cube on top.
 */
const BODY = { w: 16 * SKIN_PX, h: CHARACTER.shoulders, d: 4 * SKIN_PX };
const HEAD = { s: CHARACTER.headSize };
const MAX_HP = 100;
const DUMMY_GROUPS = groups(GROUP.HITBOX, 0xffff);
const RESPAWN = 2.5;

interface Target {
  def: TargetDef;
  hp: number;
  dead: number; // seconds until respawn, 0 = alive
  t: number;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  fall: number; // 0..1 knock-down animation
  body: RAPIER.RigidBody;
  colliders: RAPIER.Collider[];
  char: Character;
}

export class Targets {
  readonly group = new THREE.Group();
  private list: Target[] = [];
  private v = new THREE.Vector3();
  private last = performance.now();

  constructor(physics: Physics, defs: TargetDef[]) {
    const tex = defaultSkinTexture('dummy');
    defs.forEach((def, id) => {
      const pos = new THREE.Vector3(...def.p);
      const body = physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y, pos.z),
      );
      const yawQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(def.yaw));
      body.setRotation(yawQ, true);
      const bodyCol = physics.world.createCollider(
        // Hitbox group: shots hit dummies, but you walk through them like other players (movement only collides with the map).
        RAPIER.ColliderDesc.cuboid(BODY.w / 2, BODY.h / 2, BODY.d / 2).setTranslation(0, BODY.h / 2, 0).setCollisionGroups(DUMMY_GROUPS),
        body,
      );
      const headCol = physics.world.createCollider(
        RAPIER.ColliderDesc.cuboid(HEAD.s / 2, HEAD.s / 2, HEAD.s / 2).setTranslation(0, BODY.h + HEAD.s / 2, 0).setCollisionGroups(DUMMY_GROUPS),
        body,
      );
      physics.tags.set(bodyCol.handle, { kind: 'target', id, part: 'body' });
      physics.tags.set(headCol.handle, { kind: 'target', id, part: 'head' });
      const char = new Character(tex);
      char.setWeapon(null);
      char.root.rotation.order = 'YXZ';
      this.group.add(char.root);
      this.list.push({ def, hp: MAX_HP, dead: 0, t: id * 1.3, pos, prevPos: pos.clone(), fall: 0, body, colliders: [bodyCol, headCol], char });
    });
  }

  /** Apply damage. Returns true if this hit killed the target. */
  damage(id: number, amount: number): boolean {
    const t = this.list[id];
    if (!t || t.dead > 0) return false;
    t.hp -= amount;
    t.char.flash();
    if (t.hp <= 0) {
      t.dead = RESPAWN;
      for (const c of t.colliders) c.setEnabled(false);
      return true;
    }
    return false;
  }

  tick(dt: number) {
    for (const t of this.list) {
      t.prevPos.copy(t.pos);
      if (t.dead > 0) {
        t.dead -= dt;
        t.fall = Math.min(1, t.fall + dt * 5);
        if (t.dead <= 0) {
          t.dead = 0;
          t.hp = MAX_HP;
          t.fall = 0;
          for (const c of t.colliders) c.setEnabled(true);
        }
        continue;
      }
      const s = t.def.strafe;
      if (s) {
        t.t += dt;
        const yaw = THREE.MathUtils.degToRad(t.def.yaw);
        const off = Math.sin((t.t * s.speed) / s.range) * s.range;
        t.pos.set(t.def.p[0] + Math.cos(yaw) * off, t.def.p[1], t.def.p[2] - Math.sin(yaw) * off);
        t.body.setNextKinematicTranslation(t.pos);
      }
    }
  }

  render(alpha: number) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    for (const t of this.list) {
      this.v.lerpVectors(t.prevPos, t.pos, alpha);
      const speed = dt > 0 ? t.prevPos.distanceTo(t.pos) * 60 : 0;
      t.char.update(dt, this.v, THREE.MathUtils.degToRad(t.def.yaw), 0, speed, false, true, false);
      const fall = t.fall * t.fall;
      t.char.root.rotation.x = -fall * Math.PI * 0.5;
      const sc = t.dead > 0 && t.dead < 0.3 ? t.dead / 0.3 : 1;
      t.char.root.scale.setScalar(Math.max(sc, 0.001));
    }
  }
}
