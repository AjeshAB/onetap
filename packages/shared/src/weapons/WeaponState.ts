import { effectiveGun, type FireMode, type GunDef, type MeleeDef, type WeaponDef } from './defs.ts';
import { ATTACHMENTS, type WeaponMods } from './attachments.ts';
import { COMBAT } from '../combat.ts';

/**
 * Deterministic weapon simulation, ticked at 60 Hz from the same inputs on the client
 * (prediction, feel) and the server (authority). Randomness comes only from the
 * caller-provided seeded RNG (see rng.ts), so both sides produce identical shots.
 *
 * Model: Counter-Strike 1.6 (owner decision). Per gun: spread = f(movement state, accuracy),
 * accuracy from the time between shots (pistols), and a view "punch"
 * that offsets where bullets go and decays like HL's PM_DropPunchAngle.
 * See docs/design/CS16_REFERENCE.md for the source formulas.
 */

const DEG = Math.PI / 180;

export interface WeaponInput {
  fire: boolean;
  /** RMB: aim down sights (guns) or stab (melee). */
  alt: boolean;
  reload: boolean;
  toggleMode: boolean;
  /** The laser or light is switched on (missing = on). */
  railOn?: boolean;
  /** Desired loadout slot (0 = primary, 1 = secondary, 2 = melee). */
  slot: number;
}

export interface MoveCtx {
  /** Horizontal speed, m/s. */
  speed: number;
  grounded: boolean;
  crouched: boolean;
  /** Sprinting this tick (drives the sprint accuracy penalty). */
  sprinting?: boolean;
  /** One Tap: shots don't use up the magazine. */
  infAmmo?: boolean;
  /** One Tap: a scoped sniper shoots as straight in the air as standing still. */
  steadyAir?: boolean;
}

export interface WeaponState {
  slot: number;
  /** 0..1 sprint accuracy penalty: rises while sprinting, fades after (COMBAT.sprint*). */
  sprintPenalty: number;
  draw: number;
  /** Rounds in the magazine, per loadout slot (melee 0). */
  mags: number[];
  reloading: number;
  cooldown: number;
  /** Fire mode per loadout slot. */
  modes: FireMode[];
  /** Seconds of weapon time (for time-based pistol accuracy). */
  time: number;
  /** CS m_iShotsFired. */
  shots: number;
  /** CS m_flAccuracy. */
  accuracy: number;
  /** Time of the last shot (0 = none since deploy). */
  lastFire: number;
  /** View punch in degrees (pitch: + = up, yaw: + = left). Bullets go where view + punch points. */
  punchPitch: number;
  punchYaw: number;
  /** Reloading one round at a time (Sixer); `reloading` counts down to the next round. */
  shellReloading: boolean;
  /** Burst rounds still to fire, and time until the next one. */
  burstLeft: number;
  burstTimer: number;
  ads: number;
  prevFire: boolean;
  prevAlt: boolean;
  /** What is on each gun, per loadout slot (WeaponMods), and whether the laser / light is on. */
  suppressed: boolean[];
  optic: string[];
  rail: string[];
  railOn: boolean;
}

export interface GunShot {
  /** Spread offsets (tangent, view space). */
  spreadX: number;
  spreadY: number;
  /** Punch at the moment of firing (radians) — add to the view angles for this bullet. */
  aimPitch: number;
  aimYaw: number;
}

export interface WeaponTickResult {
  shots: GunShot[];
  swing: 'slash' | 'stab' | null;
  reloadStarted: boolean;
  reloaded: boolean;
  dry: boolean;
  switched: boolean;
  modeChanged: boolean;
}

const initAccuracy = (def: WeaponDef | undefined) => (def?.kind === 'gun' ? def.accuracy.init : 0);

export function createWeaponState(loadout: WeaponDef[], mods?: WeaponMods): WeaponState {
  return {
    slot: 0,
    sprintPenalty: 0,
    draw: 0,
    mags: loadout.map((d) => (d.kind === 'gun' ? d.magSize : 0)),
    reloading: 0,
    cooldown: 0,
    modes: loadout.map((d) => (d.kind === 'gun' ? d.modes[0]! : 'semi')),
    time: 0,
    shots: 0,
    accuracy: initAccuracy(loadout[0]),
    lastFire: 0,
    punchPitch: 0,
    punchYaw: 0,
    shellReloading: false,
    burstLeft: 0,
    burstTimer: 0,
    ads: 0,
    prevFire: false,
    prevAlt: false,
    suppressed: loadout.map((_, i) => !!mods?.suppressed[i]),
    optic: loadout.map((_, i) => mods?.optic[i] ?? ''),
    rail: loadout.map((_, i) => mods?.rail[i] ?? ''),
    railOn: true,
  };
}

/** Aimed in this far, you look through the scope (the client draws it from here on). */
const SCOPED = 0.85;

/** Current spread (CS vecSpread) for a gun in this state — also drives the crosshair. */
export function currentSpread(def: GunDef, st: WeaponState, ctx: MoveCtx): number {
  const s = def.spread;
  const steady = !!ctx.steadyAir && !ctx.grounded && def.class === 'sniper' && st.ads > SCOPED;
  const sprintMul = steady ? 1 : 1 + (COMBAT.sprintSpreadMul - 1) * st.sprintPenalty;
  const f = def.accuracy.type === 'fixed' ? 1 : 1 - st.accuracy;
  const term = steady
    ? s.stand
    : !ctx.grounded
      ? s.air
      : ctx.speed > s.moveSpeed
        ? s.move
        : s.walk && ctx.speed > (s.walkSpeed ?? 0)
          ? s.walk
          : ctx.crouched && s.duck
            ? s.duck
            : s.stand;
  let spread = term[0] + term[1] * f;
  if (s.unscoped) spread += s.unscoped * (1 - st.ads);
  // A laser: tighter without aiming, less and less as you aim in.
  const laser = st.railOn ? ATTACHMENTS[st.rail[st.slot]!]?.hipSpreadMul : undefined;
  if (laser) spread *= 1 - (1 - laser) * (1 - st.ads);
  return spread * sprintMul * (1 - st.ads * (1 - def.adsSpreadMul));
}

/** HL PM_DropPunchAngle: shrink the punch vector by (10 + len/2) degrees per second. */
function dropPunch(st: WeaponState, dt: number) {
  const len = Math.hypot(st.punchPitch, st.punchYaw);
  if (len <= 0) return;
  const next = Math.max(0, len - (10 + len * 0.5) * dt);
  const k = next / len;
  st.punchPitch *= k;
  st.punchYaw *= k;
}

/**
 * Advance one tick. `rngFor(k)` must return a seeded RNG for the k-th shot this tick
 * (client and server pass shotRng(playerId, inputSeq, k)).
 */
export function tickWeapon(
  loadout: WeaponDef[],
  st: WeaponState,
  inp: WeaponInput,
  ctx: MoveCtx,
  dt: number,
  rngFor: (k: number) => () => number,
): WeaponTickResult {
  const out: WeaponTickResult = { shots: [], swing: null, reloadStarted: false, reloaded: false, dry: false, switched: false, modeChanged: false };
  const firePressed = inp.fire && !st.prevFire;
  const altPressed = inp.alt && !st.prevAlt;
  st.prevFire = inp.fire;
  st.prevAlt = inp.alt;
  st.railOn = inp.railOn ?? true;
  st.time += dt;
  dropPunch(st, dt);
  st.sprintPenalty = ctx.sprinting
    ? Math.min(1, st.sprintPenalty + dt / COMBAT.sprintPenaltyRise)
    : Math.max(0, st.sprintPenalty - dt / COMBAT.sprintPenaltyDecay);

  // Slot switch (CS Deploy: accuracy and shot count start fresh).
  const slot = Math.max(0, Math.min(loadout.length - 1, inp.slot | 0));
  if (slot !== st.slot) {
    st.slot = slot;
    st.draw = loadout[slot]!.drawTime;
    st.reloading = 0;
    st.ads = 0;
    st.cooldown = 0;
    st.shots = 0;
    st.accuracy = initAccuracy(loadout[slot]);
    st.lastFire = 0;
    st.shellReloading = false;
    st.burstLeft = 0;
    out.switched = true;
  }
  const def = loadout[st.slot]!;
  st.draw = Math.max(0, st.draw - dt);
  st.cooldown = Math.max(0, st.cooldown - dt);

  if (def.kind === 'melee') return tickMelee(def, st, inp, altPressed, out);

  // ---- gun ----
  const s = st.slot, g = effectiveGun(def, !!st.suppressed[s]);
  // Bolt snipers drop out of the scope until the next round is chambered (CS AWP/Scout).
  const scopeBlocked = !!g.unscopeOnShot && st.cooldown > 0 && st.lastFire > 0;
  const adsTarget = inp.alt && st.reloading <= 0 && st.draw <= 0 && !scopeBlocked ? 1 : 0;
  st.ads = scopeBlocked ? 0 : st.ads + (adsTarget - st.ads) * Math.min(1, dt * 14 * (ATTACHMENTS[st.optic[st.slot]!]?.adsSpeedMul ?? 1));

  // Trigger released (CS ItemPostFrame): pistols reset the shot count.
  if (!inp.fire) st.shots = 0;

  if (inp.toggleMode && g.modes.length > 1) {
    st.modes[s] = g.modes[(g.modes.indexOf(st.modes[s]!) + 1) % g.modes.length]!;
    out.modeChanged = true;
  }
  const startReload = () => {
    if (st.mags[s]! >= g.magSize) return; // nothing to load
    st.burstLeft = 0;
    if (g.shellReload) {
      st.shellReloading = true;
      st.reloading = g.shellReload.start + g.shellReload.perShell;
    } else st.reloading = g.reloadTime;
    out.reloadStarted = true;
  };

  // Shell reloads: pressing fire with at least one round loaded cancels the reload (owner's Sixer spec).
  if (st.shellReloading && st.reloading > 0 && firePressed && st.mags[s]! > 0) {
    st.shellReloading = false;
    st.reloading = 0;
  }
  if (inp.reload && st.reloading <= 0 && st.mags[s]! < g.magSize) startReload();
  if (st.reloading > 0) {
    st.reloading -= dt;
    if (st.reloading <= 0) {
      if (st.shellReloading) {
        st.mags[s]!++;
        if (st.mags[s]! < g.magSize) st.reloading += g.shellReload!.perShell;
        else {
          st.reloading = 0;
          st.shellReloading = false;
          out.reloaded = true;
        }
      } else {
        st.reloading = 0;
        st.mags[s] = g.magSize;
        out.reloaded = true;
      }
    }
    if (st.reloading > 0) return out;
  }

  // Remaining burst rounds (G-18).
  if (st.burstLeft > 0) {
    st.burstTimer -= dt;
    if (st.burstTimer <= 0) {
      if (st.mags[s]! > 0) fire(g, st, ctx, out, rngFor, g.burst!.spread);
      st.burstLeft = st.mags[s]! > 0 ? st.burstLeft - 1 : 0;
      st.burstTimer += g.burst!.interval;
      if (st.mags[s] === 0) startReload();
    }
    return out;
  }

  if (firePressed && st.cooldown <= 0 && st.draw <= 0) {
    if (st.mags[s]! <= 0) {
      out.dry = true;
      st.cooldown = 0.25;
      startReload();
      return out;
    }
    fire(g, st, ctx, out, rngFor);
    if (st.modes[s] === 'burst' && g.burst) {
      st.burstLeft = g.burst.count - 1;
      st.burstTimer = g.burst.interval;
      st.cooldown = g.burst.cycle;
    }
    if (st.mags[s] === 0) startReload();
  }
  return out;
}

/** One trigger pull: spread from the pre-shot accuracy, accuracy update, the bullet, then the kick. */
function fire(g: GunDef, st: WeaponState, ctx: MoveCtx, out: WeaponTickResult, rngFor: (k: number) => () => number, fixedSpread?: number) {
  const s = st.slot;
  // Spread uses the accuracy from before this shot (CS computes it in PrimaryAttack, then Fire updates it).
  const spread = fixedSpread ?? currentSpread(g, st, ctx);
  if (!ctx.infAmmo) st.mags[s]!--;
  st.cooldown += 60 / g.rpm;
  st.shots++;
  const a = g.accuracy;
  if (a.type === 'time' && st.lastFire !== 0) st.accuracy = Math.min(a.max, Math.max(a.min, st.accuracy - (a.recover - (st.time - st.lastFire)) * a.rate));
  st.lastFire = st.time;
  const aimPitch = st.punchPitch * DEG, aimYaw = st.punchYaw * DEG;
  const rng = rngFor(out.shots.length);
  // FireBullets3: x, y each the sum of two uniforms in [−0.5, 0.5] ("circular gaussian").
  const x = rng() - 0.5 + (rng() - 0.5);
  const y = rng() - 0.5 + (rng() - 0.5);
  out.shots.push({ spreadX: x * spread, spreadY: y * spread, aimPitch, aimYaw });
  st.punchPitch += g.kick.up; // after the bullet (CS order), so it moves the NEXT shot
}

function tickMelee(def: MeleeDef, st: WeaponState, inp: WeaponInput, altPressed: boolean, out: WeaponTickResult): WeaponTickResult {
  st.ads = 0;
  if (st.draw > 0 || st.cooldown > 0) return out;
  if (altPressed) {
    out.swing = 'stab';
    st.cooldown = def.stab.interval;
  } else if (inp.fire) {
    out.swing = 'slash';
    st.cooldown = def.slash.interval;
  }
  return out;
}

/** Degrees → radians for the current punch (camera offset). */
export function punchRad(st: WeaponState): { pitch: number; yaw: number } {
  return { pitch: st.punchPitch * DEG, yaw: st.punchYaw * DEG };
}

/** The gun in hand as it fires, its suppressor counted (null: a knife). */
export function gunInHand(loadout: WeaponDef[], st: WeaponState): GunDef | null {
  const d = loadout[st.slot];
  return d?.kind === 'gun' ? effectiveGun(d, !!st.suppressed[st.slot]) : null;
}

