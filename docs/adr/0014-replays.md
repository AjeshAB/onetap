# ADR-0014: Replays are the server's messages plus your own results

- **Status:** accepted (v1.10.0)
- **Date:** 2026-12-24

## Context

Players should be able to watch their matches again, jump about in them and cut clips ([REPLAYS.md](../design/REPLAYS.md)). At no cost to the server, hardly any to the client, for your own view, on
every map, and an update of the game must not throw old replays away (owner).

Three things could be written down:

1. **Video.** Works for anything, but an encoder runs all match long and 15 minutes are some 900 MB.
2. **Your inputs**, played through the simulation again. Tiny, and the simulation is exact (ADR-0004, ADR-0012). But then a replay is only right with the very same numbers for recoil, speed and damage: the next balance change
   bends every one of them. And there's no starting in the middle.
3. **Results**: what the server sent, and where you were and what your gun did after each tick.

## Decision

**Results.** The recorder keeps the messages a client gets anyway, and 32 numbers a tick about yourself. Playing back, the game runs as in a live match, with a `NetSession` whose room is the tape; in `Game.tick`
your body and your weapon are read instead of worked out. Everything on top (HUD, effects, sounds, killcam) is the live code, so it can't drift away from it.

**Chunks of 20 seconds, each starting with all that is true.** That makes jumping cheap and a cut-off recording useful.

**The clock is swapped, not threaded through.** Some seventy places ask `performance.now()`. While the game works on a replay, and only for that long, `performance.now` and `setTimeout` are the replay's (`clock.ts`). The other way,
passing a clock to all of them, touches every file, and the first new line that forgets it breaks replays without anyone noticing.

**A replay belongs to a version of the map,** worked out from the map's shape. The game's version is only shown.

**A clip is made, not filmed:** tick by tick from the same playback, with a copy of the real HUD painted into each frame.

## Consequences

- Recoil, damage and speed can change freely. What must not change silently is the shape of a recorded message: that is part of a file format now (`REPLAY_FORMAT`, `upgrade()`).
- State that builds up over a match and isn't in `KeyFrame` is wrong after a jump. `scripts/replay/check.mjs` compares a real match with its replay at every tick, and after 40 jumps.
- Swapping two global functions for a moment is a trick. It is kept in one file, is undone in a `finally`, and never outlives a call.
- The replay's clock ends up ahead of the real one, so a moment remembered from it is in the future afterwards. That took gun sounds away in the match after an export (found by the owner on the first day). `Game.forgetTimes` clears what outlives a
  session; `scripts/replay/after.mjs` searches the whole game for what it missed.
- Guns come into the hands a moment later than asked for (their models are promises). Wherever many ticks are played at once, the player waits for them (`gunComing`).
- Only your own first person is exact: other people's health, ammo and recoil never reach your client. The owner wants your view only, so nothing is missing.
- One library more, mediabunny (MPL-2.0), which writes the MP4. It is only downloaded when somebody makes a clip.
