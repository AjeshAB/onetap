# ADR-0017: Attachments come back

- **Status:** accepted
- **Date:** 2026-12-25

## Context

[ADR-0016](0016-one-tap-only.md) deleted gun attachments with everything else One Tap didn't use. The owner wants to modify guns again.

## Decision

- **The old code, cut down to these seven guns,** rather than undoing the removal (it would bring the other modes back too) or writing it new
  (every part would have to be fitted to every gun again). What fits where, and what it does: [WEAPONS.md](../design/WEAPONS.md#attachments).
- **The client sends its choices per gun, not per slot,** so a gun picked for the next life can't lend its parts to the one in your hands.
- **The server decides what is on.** The others see what it has applied (`RosterEntry.mods`), not what was asked for.
- **Replays keep format 2.** The parts are new, optional fields: a replay from before has none.
- **Bots carry nothing.** `botParts` (dev server only) gives them random parts, for measuring and testing.

## Consequences

- Rendering is as in [ADR-0006](0006-attachments-rendering.md). The beams and lights of everyone are in `game/Rails.ts`.
- The finished models came over without the scripts that make them: changing one means going to BLOCKOPS (branch `one-tap`).
- The message format changed: client and server have to be updated together.
