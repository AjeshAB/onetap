# ADR-0015: A mode's rules belong to the match

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

- **Status:** accepted
- **Date:** 2026-12-25

## Context

One Tap has half the gravity, magazines that never empty, other hits that kill, and walls above two maps. The obvious places to change
those are shared by everything else: `MOVE.gravity` is one number for the whole server process, where a Team Deathmatch room can run
beside a One Tap room, and `weapons/defs.ts` is what every mode shoots with.

## Decision

A mode that plays by other rules has a rule sheet of its own in `packages/shared` (`onetap.ts`). Globals and weapon numbers stay as they are.

- **Gravity** goes through `MoveInput.pull`, per player and per tick. The server and the client both set it to the same frozen object, so
  prediction and replays need nothing else.
- **What kills in one** is a function of the weapon, the zone and the stab (`oneTapKills`), asked where the room deals damage.
- **The map** is `oneTapMap(def)`: the same map with extra invisible blocks. Baked light, replays' map versions and other modes never see them.
- **The mode is in `welcome`** (`WelcomeMsg.onetap`), not only in `match`: the client builds its physics before the first `match` arrives, and a
  world without those walls would disagree with the server's.
- "Everyone for themselves" (`ffa`) is a question of its own, apart from "is this Gun Game".

## Consequences

- Rooms with different rules run side by side (`scripts/onetap-test.ts gravity` checks that).
- Code that needs a mode's gravity, such as a jump calculated for bots, must use the match's and not `MOVE.gravity`.
- The next mode with odd rules copies the pattern. If there are several, the sheets should become one type.
