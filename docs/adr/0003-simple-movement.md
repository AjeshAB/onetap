# ADR-0003 — Simple movement (no bhop / air-strafe)

- **Status:** Accepted (supersedes the air-strafe movement in the first M1 build)
- **Date:** 2026-12-11

## Context
The first M1 build used Quake/Source air-acceleration, so strafe-jumping and auto-bunny-hopping emerged.
In playtesting, the owner and their friends found that unintuitive. Skilled players fly around, and newcomers can't keep up.
The group wants basic, readable movement.

## Decision
- Walk 5.8 m/s and **sprint** (Shift, forward only) 8.2 m/s. Firing or reloading cancels sprint.
- **Jump** only on press, with a 0.12 s buffer and 0.1 s coyote time for forgiveness. Friction applies on landing.
- **Air control** steers, but speed is clamped to take-off speed, so there's no way to gain speed in the air.
- **Sprint-slide**: crouch while sprinting gives a short boost (max 10.5 m/s) that decays. Cooldown 1 s.
- Crouch moved off Shift to **C / Ctrl**.

## Consequences
- Movement skill no longer dominates, so gunplay and positioning matter more (closer to CS or Valorant).
- All tuning lives in `MOVE` in `packages/shared/src/movement.ts`.
- If the group ever wants it, advanced movement could come back as a room setting.
