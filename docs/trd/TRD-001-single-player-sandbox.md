# TRD-001 — Single-player sandbox (Milestone 1)

| | |
|---|---|
| Status | Done (pending M4 Air verification) |
| Milestone | M1 |
| Last updated | 2026-12-11 |

## 1. Summary
A playable single-player FPS in a walled box map. It proves the stack (Three.js + Rapier + Vite),
the movement and gunfeel, and the 60 fps budget before we add networking.

## 2. Goals / Non-goals
- **Goals:** a movement and shooting feel worth iterating on; code structure ready for an authoritative server;
  performance tooling.
- **Non-goals:** networking, player models, health and death, multiple weapons, real assets.

## 3. Requirements
- FR-1 Click-to-play pointer lock with raw mouse input where supported. Esc opens the menu.
- FR-2 WASD movement (5.8 m/s), Shift sprint (8.2 m/s, forward only), jump, crouch, sprint-slide,
  stairs ≤ 0.45 m, slopes ≤ 50°. No bunny-hopping or air-strafe speed gain.
- FR-3 Hitscan rifle: full-auto, 30-round magazine, reload, ADS, spread and bloom, recoil with recovery.
- FR-4 Targets with head and body hitboxes, damage, knock-down, respawn. At least one moving target.
- FR-5 HUD: crosshair (spread-aware), hitmarker (red for headshots), ammo, speed, targets eliminated.
- FR-6 Settings saved in localStorage: sensitivity, FOV, quality, volume, stats overlay.
- NFR-1 60 fps on the M4 Air (see PERFORMANCE.md).
- NFR-2 Movement math is engine-agnostic and lives in `packages/shared`.

## 4. Design
- Fixed 60 Hz sim with an accumulator. Render interpolates `prevFeet → feet`.
- `stepMovement()` (shared) → Rapier `KinematicCharacterController.computeColliderMovement()` →
  `tryStepUp()` if blocked → velocity clipped against obstacles.
- Jump is edge-triggered (holding Space doesn't re-jump). There's a 0.12 s jump buffer and 0.1 s coyote time, and friction
  is applied on the landing tick, so chaining jumps never preserves or builds speed.
- Air control: you can steer, but horizontal speed is clamped to your take-off speed (at least walk speed).
- Sprint: Shift + forward, not crouched, aiming, firing or reloading. Lowers the gun and adds a slight FOV kick.
- Slide: press crouch while sprinting at ≥ 6.5 m/s gives ×1.25 speed (max 10.5) with low friction for 0.7 s.
  Cooldown 1.0 s. A slide-jump keeps its speed for that one jump.
- Weapon: the ray-cast starts at the eye, uses the current view yaw/pitch with a random cone, and excludes the player's own collider.
  Recoil is added to the view pitch, and the "recoil debt" recovers at 0.22 rad/s once the trigger is released.

## 5. Tuning values
- Movement: `packages/shared/src/movement.ts` → `MOVE`
- Player size: `packages/shared/src/constants.ts` → `PLAYER`
- Rifle: `apps/client/src/game/Weapon.ts` → `RIFLE`
- Mouse scale: `apps/client/src/game/Game.ts` → `MOUSE_RAD` (sens 1.0 = 0.0011 rad/count)

## 6. Acceptance criteria
- [x] Walk 5.8 / sprint 8.2 m/s steady, slide to 9.9 m/s, holding Space jumps once, air steering gains no speed,
      stairs 8/8, ramps, running jump onto a 1 m crate (verified with scripted input)
- [x] Shooting damages and kills targets, headshots ×2.2, recoil recovers to the original aim
- [x] 28 draw calls / ~4k tris / ~0.25 ms CPU per frame in the Arena
- [ ] Owner: 60 fps on the M4 Air (Chrome + Safari), 10-minute session

## 7. Open questions / risks
- Rapier's built-in autostep didn't work against our compound static body, so we wrote a manual step-up (ADR-0002).
- Rapier sometimes treats the floor as an obstacle when the move has a downward component. We retry flat
  when every contact is floor-like (ADR-0002 addendum).
- Safari has no `unadjustedMovement`, so aim may feel accelerated. Document Chrome as the recommended browser.
- Movement was simplified after playtesting feedback (ADR-0003). Advanced movement could return later as a room option.

## 8. Results
Verified with scripted input in the dev preview (desktop RX 9070 XT). M4 Air numbers still to come.
