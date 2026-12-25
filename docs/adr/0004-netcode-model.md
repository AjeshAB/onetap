# ADR-0004 — Netcode model: input-driven authoritative sim with prediction

- **Status:** Accepted
- **Date:** 2026-12-11

## Context
M2 needs friends to move around the same map with no perceptible input lag, on a cheap server,
using Colyseus 0.18 (WebSocket/TCP).

## Decision
1. **Shared deterministic physics.** `PlayerBody` (movement math + Rapier character controller +
   step-up) lives in `@blockops/shared` and runs identically in the browser and in Node. Verified:
   the same inputs give bit-identical positions, including restore-and-replay without `world.step()`.
2. **Players don't collide with each other** (collision groups: players only hit the map). Each
   player's simulation is independent, so:
   - the server can consume each client's input commands in order, as they arrive (max 4 per player per tick,
     backlog capped at 30), with no global lock-step;
   - the client can predict its own movement perfectly without knowing where others are.
3. **Client → server:** one compact input command per 60 Hz tick: `[seq, buttons, yaw, pitch]`.
4. **Server → client at 30 Hz:** a broadcast snapshot of everyone (rounded positions, flags),
   plus a per-owner **ack** `[lastSeq, fullBodyState]`. The client rewinds to that state, replays
   unacked inputs, and fades any difference out over ~70 ms (`Player.reconcile`).
5. **Remote players** are rendered 100 ms (6 ticks) behind an estimated server clock and interpolated
   between snapshots. Teleports (more than 5 m) snap instead of sliding.
6. **No Colyseus Schema state.** Custom msgpack messages (`protocol.ts`) keep the hot path small and simple.
   Room listing uses the built-in `LobbyRoom` plus `enableRealtimeListing()`.
7. **Room codes** are 5 characters without 0/O/1/I. We override `roomId` in `onCreate`. Invite link: `?room=CODE`.

## Consequences
- Measured in testing: 0 cm prediction correction over 2 s of sprinting, jumping and stair climbing.
- No body-blocking between players. That's acceptable here; many shooters do the same.
- Hit detection in M3 must use server-side lag compensation: rewind other players' positions to the
  shooter's view time (render tick ≈ server tick − 6).
- Shots are relayed for visuals only in M2. The client is not trusted for damage.

## Addendum (2026-12-24): inputs are limited in real time

An input is a 60th of a second of play, so nobody may have more of them worked through than real time goes by (`apps/server/src/rooms/InputBudget.ts`).
What came late is let in: 0.75 s for as long as it takes, after a gap in the connection up to 3 s while they catch up, and all of it after the server
itself stood still (before, half a second of it was kept and everybody was thrown back). `scripts/input-rate.ts` holds it next to a server that lets
everything in, on eleven kinds of bad connection: nobody loses an input or waits longer because of the limit.
