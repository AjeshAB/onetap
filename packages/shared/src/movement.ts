import { PLAYER } from './constants.ts';

/**
 * Movement tuning — deliberately simple, "CS/Valorant-lite" movement:
 * walk, sprint (Shift), jump, crouch and a sprint-slide. No bunny-hopping or
 * air-strafe speed gain: in the air you can steer, but never go faster than
 * you were going when you left the ground.
 * Pure math, no engine deps: the same code will run on the authoritative server in M2.
 */
export const MOVE = {
  gravity: 22,
  jumpVelocity: 7.2,
  /** CS: 250 units/s with a knife/pistol (= 6.25 m/s); scaled by the held weapon's speed. */
  walkSpeed: 6.25,
  /** Our addition (CS has no sprint): ~1.35× the run speed. */
  sprintSpeed: 8.45,
  crouchSpeed: 2.2,
  adsSpeedMul: 0.65,
  groundAccel: 10,
  /** Air steering strength (no speed gain, see clamp in stepMovement). */
  airAccel: 3,
  friction: 7,
  stopSpeed: 2.2,
  /** Jump pressed slightly before landing still counts (s). */
  jumpBuffer: 0.12,
  /** Jump still allowed briefly after walking off a ledge (s). */
  coyoteTime: 0.1,
  slide: {
    /** Must be at least this fast (and sprinting) to start a slide. */
    minSpeed: 6.5,
    boost: 1.25,
    maxSpeed: 10.5,
    friction: 1.8,
    duration: 0.7,
    cooldown: 1.0,
  },
  maxHorizontalSpeed: 14,
}; // mutable: dev F4 tuning edits it in place (tuning.ts)

/**
 * Cheat flight (/fly, owner 2026-12-16: "Minecraft creative mode flying, same exact behaviour"). Minecraft's numbers
 * at 20 ticks/s, 1 block = 1 m: double-tap jump within 7 ticks toggles flight; jump rises and crouch sinks
 * (+-0.15 blocks/tick, then x0.6 every tick: 7.5 m/s at most); moving adds 0.05 blocks/tick (sprinting 0.1) and
 * x0.91 every tick (about 10.9 m/s, sprinting about 21.8); no gravity; touching the ground ends flight. Here the same
 * per-second drag and top speeds at our tick rate.
 */
export const FLY = {
  /** Seconds between two jump presses that toggle flight (7 Minecraft ticks). */
  doubleTap: 0.35,
  /** Top speeds (m/s): push per tick / (1 - drag) x 20 ticks; Minecraft scales the move keys by 0.98. */
  speed: ((0.05 * 0.98) / 0.09) * 20,
  sprintSpeed: ((0.1 * 0.98) / 0.09) * 20,
  vertical: (0.15 / 0.4) * 20,
  /** Velocity kept per Minecraft tick (horizontal, vertical). */
  dragH: 0.91,
  dragV: 0.6,
  /** Minecraft ticks per second. */
  mcTicks: 20,
};

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface MoveInput {
  /** -1..1 (W = +1) */
  forward: number;
  /** -1..1 (D = +1) */
  right: number;
  /** Jump key held. A jump only starts on press (see `jumpPressed`). */
  jump: boolean;
  crouch: boolean;
  sprint: boolean;
  ads: boolean;
  /** Radians. 0 = looking towards -Z. */
  yaw: number;
  /**
   * Held-weapon speed multiplier (CS max speed / 250). Not sent over the wire: client and server both
   * derive it from the weapon slot before the movement step, so prediction matches.
   */
  speedMul?: number;
  /** How hard you fall (m/s2). Not sent: both sides set it from the match's rules. Omitted = MOVE.gravity. */
  gravity?: number;
  /** Cheats (set by PlayerBody, not sent): /fly allowed, and the /speed multiplier. */
  canFly?: boolean;
  speedScale?: number;
}

export interface MoveState {
  vel: Vec3;
  grounded: boolean;
  crouched: boolean;
  slideTime: number;
  slideCooldown: number;
  /** True on the tick a jump started (for audio/animation). */
  jumped: boolean;
  /** True on the tick a slide started. */
  slid: boolean;
  sprinting: boolean;
  jumpBuffer: number;
  coyote: number;
  /** Horizontal speed limit while airborne (= speed at take-off, at least walk speed). */
  airSpeedCap: number;
  crouchHeld: boolean;
  /** Flying (/fly, double-tap jump). */
  flying: boolean;
  /** Seconds left to press jump again for a double tap (0 = no first tap). */
  flyTap: number;
}
/** How fast you go over the ground (m/s): what your steps and your aim go by. */
export const footSpeed = (m: MoveState) => Math.hypot(m.vel.x, m.vel.z);

export function createMoveState(): MoveState {
  return {
    vel: { x: 0, y: 0, z: 0 },
    grounded: false,
    crouched: false,
    slideTime: 0,
    slideCooldown: 0,
    jumped: false,
    slid: false,
    sprinting: false,
    jumpBuffer: 0,
    coyote: 0,
    airSpeedCap: 0,
    crouchHeld: false,
    flying: false,
    flyTap: 0,
  };
}

export function eyeHeight(state: MoveState): number {
  return state.crouched ? PLAYER.crouchEye : PLAYER.standEye;
}

function accelerate(vel: Vec3, wx: number, wz: number, wishSpeed: number, accel: number, cap: number, dt: number) {
  const capped = Math.min(wishSpeed, cap);
  const current = vel.x * wx + vel.z * wz;
  const add = capped - current;
  if (add <= 0) return;
  const accelSpeed = Math.min(accel * wishSpeed * dt, add);
  vel.x += accelSpeed * wx;
  vel.z += accelSpeed * wz;
}

function applyFriction(vel: Vec3, friction: number, dt: number) {
  const speed = Math.hypot(vel.x, vel.z);
  if (speed < 0.01) {
    vel.x = 0;
    vel.z = 0;
    return;
  }
  const control = Math.max(speed, MOVE.stopSpeed);
  const drop = control * friction * dt;
  const scale = Math.max(speed - drop, 0) / speed;
  vel.x *= scale;
  vel.z *= scale;
}

/**
 * Advance velocity for one tick. Collision resolution is done by the caller
 * (Rapier character controller), which then writes back `grounded` and clips velocity.
 * Actual crouch state (with ceiling check) is resolved by the caller before this runs.
 */
export function stepMovement(s: MoveState, input: MoveInput, dt: number, jumpPressed: boolean): void {
  s.jumped = false;
  s.slid = false;
  s.slideCooldown = Math.max(0, s.slideCooldown - dt);
  s.jumpBuffer = jumpPressed ? MOVE.jumpBuffer : Math.max(0, s.jumpBuffer - dt);
  s.coyote = s.grounded ? MOVE.coyoteTime : Math.max(0, s.coyote - dt);
  const crouchPressed = input.crouch && !s.crouchHeld;
  s.crouchHeld = input.crouch;
  const scale = input.speedScale ?? 1;

  // Flight: a second jump press within FLY.doubleTap toggles it (Minecraft creative).
  if (!input.canFly) {
    s.flying = false;
    s.flyTap = 0;
  } else if (jumpPressed) {
    if (s.flyTap > 0) {
      s.flying = !s.flying;
      s.flyTap = 0;
      s.jumpBuffer = 0; // the second tap isn't a jump
      s.slideTime = 0;
    } else s.flyTap = FLY.doubleTap;
  } else s.flyTap = Math.max(0, s.flyTap - dt);

  // Wish direction from yaw.
  const sin = Math.sin(input.yaw);
  const cos = Math.cos(input.yaw);
  let wx = -sin * input.forward + cos * input.right;
  let wz = -cos * input.forward - sin * input.right;
  const len = Math.hypot(wx, wz);
  const hasWish = len > 1e-5;
  if (hasWish) {
    wx /= len;
    wz /= len;
  }

  if (s.flying) {
    stepFlying(s, input, dt, hasWish ? wx : 0, hasWish ? wz : 0, scale);
    return;
  }

  // Sprint: Shift + moving forward, not crouched/aiming. Keeps its state through a jump.
  if (s.grounded) s.sprinting = input.sprint && input.forward > 0 && !s.crouched && !input.ads;

  let wishSpeed: number = s.crouched ? MOVE.crouchSpeed : s.sprinting ? MOVE.sprintSpeed : MOVE.walkSpeed;
  if (input.ads) wishSpeed *= MOVE.adsSpeedMul;
  wishSpeed *= input.speedMul ?? 1; // CS: held weapon sets the speed (AK 221/250, knife 250/250)
  wishSpeed *= scale; // /speed
  if (!hasWish) wishSpeed = 0;

  const horizSpeed = Math.hypot(s.vel.x, s.vel.z);
  const canJump = s.jumpBuffer > 0 && (s.grounded || s.coyote > 0) && !s.jumped;

  if (s.grounded) {
    // Slide: press crouch while sprinting fast on the ground.
    if (crouchPressed && s.crouched && s.slideCooldown <= 0 && horizSpeed >= MOVE.slide.minSpeed && input.forward > 0) {
      const target = Math.min(horizSpeed * MOVE.slide.boost, MOVE.slide.maxSpeed * Math.max(1, scale));
      const k = target / horizSpeed;
      s.vel.x *= k;
      s.vel.z *= k;
      s.slideTime = MOVE.slide.duration;
      s.slideCooldown = MOVE.slide.cooldown + MOVE.slide.duration;
      s.slid = true;
    }
    if (!s.crouched) s.slideTime = 0;

    if (s.slideTime > 0) {
      s.slideTime -= dt;
      applyFriction(s.vel, MOVE.slide.friction, dt);
    } else {
      applyFriction(s.vel, MOVE.friction, dt);
      accelerate(s.vel, wx, wz, wishSpeed, MOVE.groundAccel, Infinity, dt);
    }
  } else {
    s.slideTime = 0;
    // Air steering: can redirect, can't gain speed beyond take-off speed.
    accelerate(s.vel, wx, wz, wishSpeed, MOVE.airAccel, Infinity, dt);
    const h = Math.hypot(s.vel.x, s.vel.z);
    if (h > s.airSpeedCap && h > 1e-5) {
      const k = s.airSpeedCap / h;
      s.vel.x *= k;
      s.vel.z *= k;
    }
  }

  if (canJump) {
    s.vel.y = MOVE.jumpVelocity;
    s.grounded = false;
    s.jumped = true;
    s.jumpBuffer = 0;
    s.coyote = 0;
    s.slideTime = 0;
  }

  // Remember how fast we were going when we left the ground.
  if (s.grounded || s.jumped) s.airSpeedCap = Math.max(Math.hypot(s.vel.x, s.vel.z), MOVE.walkSpeed * scale);

  if (!s.grounded) s.vel.y -= (input.gravity ?? MOVE.gravity) * dt;
  else s.vel.y = -2; // keep pressed onto ground / slopes

  const h = Math.hypot(s.vel.x, s.vel.z);
  const maxH = MOVE.maxHorizontalSpeed * Math.max(1, scale);
  if (h > maxH) {
    const k = maxH / h;
    s.vel.x *= k;
    s.vel.z *= k;
  }
}

/**
 * One tick of flight (see FLY): velocity eases towards the wished direction at fly speed with Minecraft's drag per
 * second, jump / crouch move straight up / down, no gravity. Sprint (forward only) doubles the speed.
 */
function stepFlying(s: MoveState, input: MoveInput, dt: number, wx: number, wz: number, scale: number) {
  s.slideTime = 0;
  s.jumpBuffer = 0;
  s.coyote = 0;
  s.sprinting = input.sprint && input.forward > 0;
  const ticks = FLY.mcTicks * dt;
  const kh = Math.pow(FLY.dragH, ticks);
  const kv = Math.pow(FLY.dragV, ticks);
  const top = (s.sprinting ? FLY.sprintSpeed : FLY.speed) * scale;
  s.vel.x = s.vel.x * kh + wx * top * (1 - kh);
  s.vel.z = s.vel.z * kh + wz * top * (1 - kh);
  const up = (input.jump ? 1 : 0) - (input.crouch ? 1 : 0);
  s.vel.y = s.vel.y * kv + up * FLY.vertical * (1 - kv);
  s.airSpeedCap = Math.max(Math.hypot(s.vel.x, s.vel.z), MOVE.walkSpeed * scale);
}
