import * as THREE from 'three';
import {
  PLAYER,
  PlayerBody,
  TICK_DT,
  eyeHeight,
  footSpeed,
  type BodyState,
  type MoveInput,
  type MoveState,
  type RAPIER,
} from '@blockops/shared';
import type { Physics } from './Physics.ts';

export interface PendingInput {
  seq: number;
  move: MoveInput;
  jumpPressed: boolean;
}

/**
 * Local player = shared deterministic PlayerBody (same code as the server) +
 * client-only presentation: render interpolation, eye smoothing, landing events,
 * and prediction error smoothing for online play.
 */
export class Player {
  readonly body: PlayerBody;
  readonly feet = new THREE.Vector3();
  readonly prevFeet = new THREE.Vector3();
  /** Visual-only offset that hides small reconciliation corrections; decays to 0. */
  readonly correction = new THREE.Vector3();
  eye: number = PLAYER.standEye;
  prevEye: number = PLAYER.standEye;
  yaw = 0;
  pitch = 0;
  /** Set on the tick the player lands (value = fall speed) for camera dip / sound. */
  landed = 0;

  constructor(physics: Physics) {
    this.body = new PlayerBody(physics.world);
  }

  get move(): MoveState {
    return this.body.move;
  }

  get colliderHandle(): RAPIER.Collider {
    return this.body.collider;
  }

  spawn(x: number, y: number, z: number, yawRad: number) {
    this.body.teleport(x, y, z);
    this.feet.set(x, y, z);
    this.prevFeet.copy(this.feet);
    this.correction.set(0, 0, 0);
    this.yaw = yawRad;
    this.pitch = 0;
  }

  tick(input: MoveInput, jumpPressed: boolean, dt: number) {
    this.prevFeet.copy(this.feet);
    this.prevEye = this.eye;
    input.yaw = this.yaw;
    const ev = this.body.tick(input, jumpPressed, dt);
    this.landed = ev.landed;
    this.eye -= ev.stepped; // the camera glides up and down steps
    this.feet.set(this.body.feet.x, this.body.feet.y, this.body.feet.z);
    const targetEye = eyeHeight(this.move);
    this.eye += (targetEye - this.eye) * Math.min(1, dt * 18);
    // Going down steps it's still high: keep it out of a low roof.
    if (this.eye > targetEye + 0.05) this.eye = Math.min(this.eye, this.body.headroom(targetEye + 1) - 0.1);
  }

  /**
   * Server reconciliation: rewind to the authoritative state for the last acked
   * input, replay the inputs the server hasn't processed yet, and fold the
   * difference into a visual correction that fades out.
   */
  reconcile(state: BodyState, pending: PendingInput[]) {
    const oldX = this.feet.x, oldY = this.feet.y, oldZ = this.feet.z;
    this.body.setState(state);
    for (const p of pending) this.body.tick(p.move, p.jumpPressed, TICK_DT);
    const f = this.body.feet;
    const dx = oldX - f.x, dy = oldY - f.y, dz = oldZ - f.z;
    const err = Math.hypot(dx, dy, dz);
    this.feet.set(f.x, f.y, f.z);
    if (err > 3) {
      // Teleport (respawn) or huge desync: snap.
      this.prevFeet.copy(this.feet);
      this.correction.set(0, 0, 0);
    } else if (err > 1e-4) {
      this.prevFeet.x -= dx;
      this.prevFeet.y -= dy;
      this.prevFeet.z -= dz;
      this.correction.x += dx;
      this.correction.y += dy;
      this.correction.z += dz;
    }
    return err;
  }

  /** Interpolated eye position for rendering (includes fading correction). */
  eyePosition(alpha: number, dt: number, out: THREE.Vector3): THREE.Vector3 {
    this.correction.multiplyScalar(Math.exp(-dt * 14));
    out.lerpVectors(this.prevFeet, this.feet, alpha).add(this.correction);
    out.y += this.prevEye + (this.eye - this.prevEye) * alpha;
    return out;
  }

  /** Current (non-interpolated) eye position — used for hitscan on the sim tick. */
  eyeNow(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.feet.x, this.feet.y + this.eye, this.feet.z);
  }

  get horizontalSpeed(): number {
    return footSpeed(this.move);
  }
}
