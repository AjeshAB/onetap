# TRD-002 — Rooms, lobby & networked movement (Milestone 2)

| | |
|---|---|
| Status | Done (pending owner playtest) |
| Milestone | M2 |
| Last updated | 2026-12-11 |

## 1. Summary
Several players connect to our server, see a room list, create or join rooms, and run around
the same map together with responsive (predicted) movement.

## 2. Goals / Non-goals
- **Goals:** Colyseus lobby and rooms, an authoritative server sim, client prediction and reconciliation, remote interpolation,
  simple blocky avatars.
- **Non-goals:** damage over the network (M3), accounts, persistence, matchmaking.

## 3. Requirements
- FR-1 Main menu: nickname, room list (name, map, players/max, ping), "Create room", "Join by code".
- FR-2 Rooms: max 16 players. The host can set the name and max players. A room closes when empty.
- FR-3 The server runs `@blockops/shared` movement + Rapier at 60 Hz and broadcasts snapshots at 30 Hz.
- FR-4 The client sends input commands (seq, buttons, yaw, pitch) each tick. It predicts locally and, on each snapshot,
  rewinds to the acked state and replays unacked inputs.
- FR-5 Remote players are rendered ~100 ms in the past, interpolated between snapshots.
- NFR-1 60 fps on the M4 Air with 16 players.
- NFR-2 Movement stays smooth under 100 ms RTT and 2% packet loss (test with Chrome DevTools throttling).
- NFR-3 Bandwidth ≤ 50 KB/s down per client with 16 players.

## 4. Design (sketch)
- `apps/server`: Colyseus + `@colyseus/ws-transport`. `LobbyRoom` (built-in) plus our `MatchRoom`.
- Move Rapier world setup (map colliders, player capsule, step-up) into `packages/shared/physics/`
  so client and server share it exactly.
- Use our own compact binary snapshots instead of Colyseus schema for player transforms (schema for room metadata only).
- Snapshot: tick, then per player [id u8, pos 3×f32 → quantised i16 cm, yaw/pitch i16, flags u8].

## 5. As built
See ADR-0004 for the model. Key files:
- `packages/shared/src/physics/PlayerBody.ts`: deterministic player physics (client + server)
- `packages/shared/src/protocol.ts`: message formats, input bit-packing
- `apps/server/src/rooms/MatchRoom.ts`: authoritative room (60 Hz tick, 30 Hz snapshots, acks)
- `apps/client/src/net/Net.ts`: Lobby (live room list) and NetSession
- `apps/client/src/net/RemotePlayers.ts` + `render/Avatar.ts`: interpolation and blocky avatars
- `apps/client/src/game/Player.ts`: `reconcile()`

Deviation from the draft: custom msgpack arrays are used instead of a hand-rolled binary format. That's small enough for 16 players.

## 6. Results (scripted two-tab test on localhost)
- [x] Create room → appears live in the other tab's list → join by code → both rosters update
- [x] Sprint + ramp + jump: 20/20 acks with 0.00 cm prediction correction
- [x] The other client renders the avatar at the exact authoritative position. Crouch pose replicates
- [x] Shots relayed (9/9 received). Leaving updates rosters, and empty rooms dispose
- [ ] Real network test (LAN / VPS) with 100+ ms ping, and a 16-player load test

## 7. Open questions
- WebSocket (TCP) is fine for friends. Reconsider WebTransport if packet loss hurts.
- Hosting region: pick the one closest to the group (M4).
