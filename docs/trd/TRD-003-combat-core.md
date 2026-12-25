# TRD-003 — Combat core (Milestone 3)

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

| | |
|---|---|
| Status | **Done 2026-12-12** (closed out; 8-player perf left to the owner's first office game) |
| Milestone | M3 |
| Last updated | 2026-12-12 |
| Design refs | [COMBAT_FEEL](../design/COMBAT_FEEL.md) · [GAME_MODES](../design/GAME_MODES.md) · [WEAPONS](../design/WEAPONS.md) |

## 1. Summary
Turn "running around together" into an actual game: health, server-validated damage, death and respawn,
Team Deathmatch with room settings, and the feedback that makes it feel good. Only the existing rifle
(becoming the **KV-47**) and the **Karambit** are used, so we can nail the loop before adding the arsenal.
Ships with a **live tuning panel (F4)** so the owner can tune the feel personally.

## 2. Goals / Non-goals
- **Goals:** a forgiving, readable combat loop for a casual office crowd; fair hit registration; 15-minute TDM matches.
- **Non-goals:** more weapons, loadout screen, grenades (M4 Arsenal I); attachments; FFA/Zombies; real models.

## 3. Requirements

### Combat
- FR-1 100 HP, regen after 3 s without damage at 25 HP/s.
- FR-2 Server-authoritative hitscan with **lag compensation**: the server keeps ~1 s of player position history
  and rewinds targets to the shooter's view time (≤ 200 ms) before tracing. Head/body hitboxes match the avatar.
- FR-3 Shots are deterministic: the client sends the input tick, and the server recomputes spread and pattern from the shared
  seeded generator. The client predicts the hitmarker, and the server confirms damage via a `hit` message.
- FR-4 KV-47 recoil is a **learnable spray pattern plus small seeded jitter** (replaces the current random spread model).
- FR-5 Karambit: slash (LMB) 40 / stab (RMB) 70, backstab kills. Weapon switching between `1` (rifle) and `3` (knife), `Q` and the wheel.
- FR-6 `V` toggles KV-47 auto ↔ semi.

### Death & respawn
- FR-7 On death: a player-coloured **cube burst** visible to all, the avatar is removed, and the death screen shows the killer's name + weapon.
- FR-8 **Killcam** ~2.5 s: the camera looks from the death spot toward the killer (live).
- FR-9 Respawn after **3 s** at the spawn furthest from enemies. **Spawn protection 2 s**, cancelled when you fire.

### Match / TDM
- FR-10 Room settings at creation: mode (TDM), map, max players, time limit (default 15 min), kill limit
  (default 75 team kills). The match ends at whichever limit comes first. Friendly fire off.
- FR-11 Teams auto-balanced on join, with a team switch in the Esc menu. Team colours on name tags (enemy tags only shown when aimed at).
- FR-12 HUD: team scores + timer (top centre), kill feed (top right), scoreboard on Tab (K/D/A/ping).
- FR-13 End-of-match results (~10 s), then the next match auto-starts with the same settings.

### Feedback
- FR-14 Hitmarker + sound (exists). **Subtle directional red edge-glow** when damaged. Gentle low-HP vignette.
- FR-15 **Skill pop-ups** on kills: ELIMINATED, HEADSHOT, DOUBLE/TRIPLE KILL, LONGSHOT, REVENGE, KNIFED.
- FR-16 Remote gunshots panned in stereo, plus distance attenuation.

### Tooling
- FR-17 **F4 tuning panel** (dev/host only): sliders for health/regen, weapon damage/RPM/pattern scale/spread,
  movement constants, respawn/protection timers. Changes apply live (sent to the server for that room). "Copy JSON"
  exports values to paste back into the shared definitions.

### Non-functional
- NFR-1 60 fps on the M4 Air with 8 players fighting (cube bursts and effects are instanced and capped).
- NFR-2 Server tick stays < 4 ms with 16 players, including lag-compensation traces.

## 4. Design notes
- New shared modules: `weapons/defs.ts` (WeaponDef), `weapons/pattern.ts` (seeded pattern + jitter),
  `combat.ts` (damage, regen, hit zones). Both server and client import them.
- The server keeps per-player transform history (ring buffer, 60 entries per second of history). For hit checks it creates
  temporary hitbox colliders at rewound positions in a dedicated "hitbox" Rapier world (or does ray-vs-AABB math).
- New messages: `fire` (tick, weapon, angles), `hit` (confirm to the shooter), `dmg` (to the victim, with direction),
  `death` (killer, victim, weapon, headshot), `spawn`, `match` (state/scores/timer), `settings`.
- Match state: Colyseus messages (consistent with ADR-0004), broadcast on change plus a 1 Hz timer sync.

## 5. Progress (2026-12-12)
- [x] Step 1: shared combat core (`combat.ts`, `weapons/defs.ts`, `weapons/rng.ts`, `weapons/WeaponState.ts`).
  Learnable AK pattern plus seeded jitter, auto/semi, reload, slot switching, Karambit
- [x] Step 2: server simulates weapons from input bits and does lag-compensated hitscan (64-tick pose history, ≤ 30-tick rewind (raised from 12 after the latency test),
  AABB head/body hitboxes, teammates skipped). `hit` / `dmg` / `death` / `spawn` messages. Predicted client hitmarkers
- [x] Step 3: health + regen, death → cube burst, killcam + death card, 3 s respawn away from enemies, 2 s spawn protection
  (cancelled on fire, shimmer)
- [~] Step 5 (partial): HP readout, directional red edge glow, low-HP vignette, kill feed with headshot ◆, skill pop-ups
  (double/triple kill, headshot, knifed, revenge, longshot, assist), team scoreboard with K/D/A
- [x] Step 6: Karambit slash/stab + backstab, `1`/`3`/`Q`/wheel slots, `V` fire mode. Dev showcase hotbar only on `?dev` practice
- [x] Step 4: TDM match flow: room settings at creation (time/kill limit/players), server match clock + kill limit, results
  screen (winner, awards) for 10 s, auto-restart, team switch (±1 balance), host restart. LAN play on fixed ports.
- [x] Step 5 rest: team scores + timer HUD, team-coloured name tags (teammates always, enemies only while visible: LOS ray),
  other players hold their current weapon, positional audio for remote shots.
- [x] Owner add-on: **Service pistol secondary**; loadout primary / secondary / melee on 1 / 2 / 3, Q = last weapon.
- [x] Owner verified: 60 fps on the MacBook Air M4 and LAN multiplayer (Mac + PC).
- [x] Step 7: F4 tuning panel, **dev only** (owner decision): 66 tunables, server-validated + broadcast, Copy JSON, not in production builds
- Verified (two-tab, localhost): 4 body shots kill (31/31/31/7), headshot kill feed ◆, victim HP 69→38→7→0, killcam frames the killer,
  death card "Alice · with KV-47 · RESPAWNING IN 2", respawn at 3 s with protection. Offline: knife kills a dummy in 3 slashes,
  semi = 1 shot per click, auto ≈ 10 shots/s, reload refills to 30.
- [x] Step D, latency test (2026-12-12): `?lag=150` on both clients (75 ms each way; measured ping ~170 ms incl. hidden-tab
  timer slack). **Prediction:** 0.00 cm max correction while sprinting, jumping and turning for 6 s (~12 inputs in flight).
  **Lag compensation:** Alice tap-firing (KV-47 semi, damage tuned to 1) at Bob strafing A/D every 0.6 s (avg 4.6 m/s) at 13 m:
  with the old 12-tick rewind cap only **6 of 20** predicted hits registered; the needed rewind at 150 ms RTT is ≈ 100 ms
  interpolation + 75 ms snapshot + 75 ms input ≈ 15 ticks plus jitter. Raised `COMBAT.maxRewindTicks` to **30** (500 ms; CS
  uses up to 1 s): **21 of 21** registered, 0 false positives.
- Not verified: performance with 8 players (needs real machines; the owner's first office game is the check).

## 6. Acceptance criteria
- [x] Two players can kill each other; damage only happens when the server agrees; the hitmarker shows instantly
- [x] With 150 ms simulated latency, shots that were on target on the shooter's screen register (21/21 after raising the rewind cap)
- [x] Death → cube burst → killcam → respawn at 3 s → protection drops when firing
- [x] TDM ends on time or kill limit; results screen; next match starts (tested with a short `?matchsecs` clock)
- [x] F4 panel changes damage live, and Copy JSON round-trips
- [ ] Perf checklist passes with 8 players: **owner to check in the first office game** (2-player LAN at 60 fps on the M4 Air is confirmed)

## 7. Decisions (owner, 2026-12-12)
- **Assists:** dealt ≥ 30 damage to the victim within the 5 s before the kill (not the killer).
- **No "custom rules" badge.** The host's F4 tuning applies silently. It's a casual game.
- **Showcase hotbar stays while we test**, but only in a **dev-only practice route** (`?dev`). Normal Practice and
  online matches use the M3 loadout: KV-47 (`1`) + Karambit (`3`). Real loadouts (M4) replace the hotbar everywhere.
- **Teams:** Orange vs Teal (for now).
- **Spray randomness:** a learnable pattern plus small seeded jitter. The seed comes from (player id, shot index) through an
  integer-only PRNG (`Math.imul` hash), which is bit-identical in browsers and Node. If it ever desyncs, drop the jitter.
- **CS 1.6 / CZ feel (2026-12-12, later the same day):** weapons use the real CS 1.6 numbers and logic (see
  `docs/design/CS16_REFERENCE.md`): headshot ×4 (replaces ×2.5), stomach ×1.25, legs ×0.75, range falloff, everyone has kevlar +
  helmet, CS KickBack recoil + spread/accuracy (replaces the learnable spray pattern), weapon-based speed + our sprint.
  Regen, RMB aim and the V fire-mode toggle stay.
