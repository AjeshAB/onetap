import RAPIER from '@dimforge/rapier3d-compat';
import { PLAYER } from '../constants.ts';
import { createMoveState, stepMovement, type MoveInput, type MoveState } from '../movement.ts';
import { Solids } from './Solids.ts';
import { PLAYER_GROUPS } from './world.ts';

/** What maps and the bots' nav count as a step (m): stairs are 0.4 m, nothing meant to be walked up is higher. */
export const STEP_HEIGHT = 0.45;
/**
 * Ledges up to this high (m) never get in a player's way: you walk (or land) straight onto them, at any angle, and
 * walk down them without leaving the ground. Minecraft's step height. (The old capsule got up 0.6 m too, mostly.)
 */
export const MAX_STEP = 0.6;
/**
 * In the air, a ledge up to this far above your feet still counts as reached: a full jump (1.12 m) gets onto the maps'
 * 1.2 and 1.25 m blocks.
 */
const AIR_STEP = 0.15;
/** The feet rest this far above the floor, and the body keeps this far off walls. */
const SKIN = 0.02;
/** How close to a wall the middle of you gets. */
const WALL_R = PLAYER.radius + SKIN;
/** A floor must reach this far under you to carry you. Less than WALL_R: a wall you lean on is not a floor. */
const FLOOR_R = PLAYER.radius;
/** Float rounding between blocks at the same height. */
const LEVEL = 1e-3;
/** Longest move done in one go: shorter than any stair's tread, so each step is met one at a time (/speed). */
const MAX_MOVE = 0.25;
/** Height changes smaller than this aren't steps (slopes, uneven ground): nothing for the camera to smooth. */
const MIN_STEP = 0.06;
/**
 * Flying lands (Minecraft: only by moving down onto a block) when sinking faster than FLY_LAND_VY (m/s) onto a floor
 * under the middle of you, at most FLY_LAND_R from its centre.
 * Owner bug 2026-12-16: grazing a roof / awning rim while flying forward ended flight, and you walked off the edge.
 */
const FLY_LAND_R = 0.15;
const FLY_LAND_VY = 0.5;

type V3 = { x: number; y: number; z: number };

/** Everything needed to reproduce a player's simulation exactly (sent server → owner for reconciliation). */
export interface BodyState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Bit flags: 1 grounded, 2 crouched, 4 sprinting, 8 crouchHeld, 16 wasGrounded, 32 flying */
  f: number;
  slide: number;
  slideCd: number;
  jumpBuf: number;
  coyote: number;
  airCap: number;
  /** Double-tap window for flight (s); omitted = 0. */
  flyTap?: number;
}

export interface TickEvents {
  /** Fall speed on the tick we landed (0 otherwise). */
  landed: number;
  /** Height climbed (+) or dropped (-) in one go this tick by walking over a step (0 otherwise). */
  stepped: number;
}

/**
 * Deterministic player physics shared by client (prediction) and server (authority): shared movement maths + our own
 * collision with the map's boxes (Solids.ts), crouch with ceiling check, stairs (ADR-0002). No three.js / DOM.
 *
 * For walls and floors the body is an upright cylinder: round seen from above, flat underneath. The Rapier capsule is
 * only there for other queries (shots skip it).
 *
 * Positions are kept on BOTH the body (for world.step) and the collider (set directly)
 * so consecutive ticks can run without a world.step in between — needed to replay
 * inputs during client reconciliation.
 */
export class PlayerBody {
  readonly move: MoveState = createMoveState();
  readonly feet: V3 = { x: 0, y: 0, z: 0 };
  private height: number = PLAYER.standHeight;
  private wasGrounded = false;
  private body: RAPIER.RigidBody;
  private col: RAPIER.Collider;
  private readonly solids: Solids;
  private readonly world: RAPIER.World;
  /** Cheats (ALLOW CHEATS rooms): /fly allowed, /speed multiplier. Set by the server and mirrored by the owner. */
  canFly = false;
  speedScale = 1;

  constructor(world: RAPIER.World) {
    this.world = world;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    this.col = world.createCollider(this.capsuleDesc(PLAYER.standHeight), this.body);
    this.solids = new Solids(world);
  }

  get collider(): RAPIER.Collider {
    return this.col;
  }

  get currentHeight(): number {
    return this.height;
  }

  dispose() {
    this.world.removeRigidBody(this.body);
  }

  private capsuleDesc(height: number) {
    const halfCyl = (height - PLAYER.radius * 2) / 2;
    return RAPIER.ColliderDesc.capsule(halfCyl, PLAYER.radius).setCollisionGroups(PLAYER_GROUPS);
  }

  /** Place the body (feet position) and reset motion. Put a little inside a floor, it comes up onto it. */
  teleport(x: number, y: number, z: number) {
    this.solids.gather(x - SKIN, x + SKIN, y, y + MAX_STEP, z - SKIN, z + SKIN);
    this.feet.x = x;
    this.feet.y = Math.max(y, this.solids.floor(x, z, SKIN, y, y + MAX_STEP) + SKIN);
    this.feet.z = z;
    const m = this.move;
    m.vel = { x: 0, y: 0, z: 0 };
    m.grounded = false;
    m.slideTime = 0;
    m.jumpBuffer = 0;
    m.coyote = 0;
    m.flying = false;
    m.flyTap = 0;
    if (m.crouched) {
      m.crouched = false;
      this.setHeight(PLAYER.standHeight);
    }
    this.wasGrounded = false;
    this.sync(true);
  }

  private sync(teleport = false) {
    const c = { x: this.feet.x, y: this.feet.y + this.height / 2, z: this.feet.z };
    if (teleport) this.body.setTranslation(c, true);
    this.body.setNextKinematicTranslation(c);
    this.col.setTranslation(c);
  }

  private setHeight(h: number) {
    if (h === this.height) return;
    this.height = h;
    this.world.removeCollider(this.col, false);
    this.body.setTranslation({ x: this.feet.x, y: this.feet.y + h / 2, z: this.feet.z }, true);
    this.col = this.world.createCollider(this.capsuleDesc(h), this.body);
    this.sync();
  }

  private canStand(): boolean {
    const { x, y, z } = this.feet;
    const lo = y + this.height, hi = y + PLAYER.standHeight + 0.05;
    this.solids.gather(x - WALL_R, x + WALL_R, lo - SKIN, hi, z - WALL_R, z + WALL_R);
    return this.solids.ceiling(x, z, FLOOR_R, lo - LEVEL, hi) === Infinity;
  }

  /** Free height over the middle of you, up to `max` (m above the feet): how high the camera may be here. */
  headroom(max: number): number {
    const { x, y, z } = this.feet, r = 0.2;
    this.solids.gather(x - r, x + r, y, y + max, z - r, z + r);
    return Math.min(max, this.solids.ceiling(x, z, r, y + this.height - 2 * SKIN, y + max) - y);
  }

  /** Advance one fixed tick. `input.yaw` must be set by the caller. */
  tick(input: MoveInput, jumpPressed: boolean, dt: number): TickEvents {
    const ev: TickEvents = { landed: 0, stepped: 0 };
    input.canFly = this.canFly;
    input.speedScale = this.speedScale;
    const m = this.move;

    // Flying: the crouch key sinks instead of crouching (Minecraft), so stand up if there's room.
    const crouch = input.crouch && !m.flying;
    if (crouch && !m.crouched) {
      m.crouched = true;
      this.setHeight(PLAYER.crouchHeight);
    } else if (!crouch && m.crouched && this.canStand()) {
      m.crouched = false;
      this.setHeight(PLAYER.standHeight);
    }

    stepMovement(m, input, dt, jumpPressed);

    const v = m.vel;
    const solids = this.solids;
    const dx = v.x * dt, dy = v.y * dt, dz = v.z * dt;
    const tall = this.height + SKIN;
    let x = this.feet.x, z = this.feet.z;
    /** The floor we're standing on, or the height we've fallen to. */
    let base = this.feet.y - SKIN;
    {
      const reach = WALL_R + 0.05, climb = MAX_STEP * Math.ceil(Math.hypot(dx, dz) / MAX_MOVE + 1) + Math.abs(dy) + 0.05;
      solids.gather(Math.min(x, x + dx) - reach, Math.max(x, x + dx) + reach, base - climb, base + tall + climb, Math.min(z, z + dz) - reach, Math.max(z, z + dz) + reach);
    }

    // Minecraft's order: up / down first, then sideways from the new height.
    let walking = m.grounded && !m.flying; // on the ground, and staying there (stepMovement clears `grounded` on a jump)
    let grounded = walking;
    if (!walking && dy > 0) {
      const roof = solids.ceiling(x, z, FLOOR_R, base + tall - LEVEL, base + tall + dy);
      if (roof === Infinity) base += dy;
      else {
        base = Math.max(base, roof - tall);
        v.y = 0; // bonked head
      }
    } else if (!walking) {
      const y = solids.floor(x, z, FLOOR_R, base + dy, base + LEVEL);
      grounded = y !== -Infinity;
      base = grounded ? y : base + dy;
    }

    let walled = false, fell = false;
    const moves = Math.max(1, Math.ceil(Math.hypot(dx, dz) / MAX_MOVE));
    for (let i = 0; i < moves; i++) {
      // How high a ledge may be here without being a wall. On the ground: a step. In the air: whatever you could walk
      // onto from the floor just under you (running up stairs with a jump never catches on them), else a small reach.
      let up = MAX_STEP;
      if (!grounded) {
        const under = m.flying ? -Infinity : solids.floor(x, z, FLOOR_R, base - MAX_STEP - LEVEL, base + LEVEL);
        up = Math.max(AIR_STEP, under + MAX_STEP - base);
      }
      for (;;) {
        // Ledges up to `up` are left out of the sideways move, so they can't slow it down. Walls are slid along.
        solids.slide(x, z, dx / moves, dz / moves, WALL_R, base + up, base + tall);
        const { x: nx, z: nz, wall } = solids.end;
        const top = up > 0 ? solids.floor(nx, nz, FLOOR_R, base + LEVEL, base + up + LEVEL) : -Infinity;
        const slope = solids.sloped;
        // No room for your head up there: that ledge is a wall after all.
        if (top !== -Infinity && solids.ceiling(nx, nz, FLOOR_R, base + tall - LEVEL, top + tall) !== Infinity) {
          up = Math.max(0, top - base - 2 * LEVEL);
          continue;
        }
        x = nx;
        z = nz;
        walled ||= wall;
        if (top !== -Infinity) {
          if (!slope && top - base > MIN_STEP) ev.stepped += top - base;
          base = top;
          if (v.y <= 0) grounded = true;
        } else if (walking && grounded) {
          // Down a step or a slope: stay on the ground. Off a higher edge: fall.
          const y = solids.floor(x, z, FLOOR_R, base - MAX_STEP - LEVEL, base + LEVEL);
          if (y === -Infinity) {
            walking = grounded = false;
            fell = true;
          } else {
            if (!solids.sloped && base - y > MIN_STEP) ev.stepped += y - base;
            base = y;
          }
        }
        break;
      }
    }
    if (fell) base += dy;

    if (walled) {
      v.x = (x - this.feet.x) / dt;
      v.z = (z - this.feet.z) / dt;
    }
    if (grounded && m.flying) {
      // Sinking onto a floor ends flight (Minecraft); grazing an edge or hovering just over one keeps you flying.
      if (v.y < -FLY_LAND_VY && solids.floor(x, z, FLY_LAND_R, base - LEVEL, base + LEVEL) !== -Infinity) m.flying = false;
      else grounded = false;
    }
    if (grounded && !this.wasGrounded && v.y < -4) ev.landed = -v.y;
    if (grounded && v.y < 0) v.y = 0;
    m.grounded = grounded;
    this.wasGrounded = grounded;

    this.feet.x = x;
    this.feet.y = base + SKIN;
    this.feet.z = z;
    this.sync();
    return ev;
  }

  getState(): BodyState {
    const m = this.move;
    return {
      x: this.feet.x,
      y: this.feet.y,
      z: this.feet.z,
      vx: m.vel.x,
      vy: m.vel.y,
      vz: m.vel.z,
      f: (m.grounded ? 1 : 0) | (m.crouched ? 2 : 0) | (m.sprinting ? 4 : 0) | (m.crouchHeld ? 8 : 0) | (this.wasGrounded ? 16 : 0) | (m.flying ? 32 : 0),
      slide: m.slideTime,
      slideCd: m.slideCooldown,
      jumpBuf: m.jumpBuffer,
      coyote: m.coyote,
      airCap: m.airSpeedCap,
      ...(m.flyTap > 0 ? { flyTap: m.flyTap } : {}),
    };
  }

  setState(s: BodyState) {
    const m = this.move;
    const crouched = (s.f & 2) !== 0;
    this.feet.x = s.x;
    this.feet.y = s.y;
    this.feet.z = s.z;
    m.vel = { x: s.vx, y: s.vy, z: s.vz };
    m.grounded = (s.f & 1) !== 0;
    m.sprinting = (s.f & 4) !== 0;
    m.crouchHeld = (s.f & 8) !== 0;
    this.wasGrounded = (s.f & 16) !== 0;
    m.slideTime = s.slide;
    m.slideCooldown = s.slideCd;
    m.jumpBuffer = s.jumpBuf;
    m.coyote = s.coyote;
    m.airSpeedCap = s.airCap;
    m.flying = (s.f & 32) !== 0;
    m.flyTap = s.flyTap ?? 0;
    if (crouched !== m.crouched) {
      m.crouched = crouched;
      this.setHeight(crouched ? PLAYER.crouchHeight : PLAYER.standHeight);
    }
    this.sync(true);
  }
}
