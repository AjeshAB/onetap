# One Tap: design

_2026-12-25. Status: approved by the owner (2026-12-25). "Owner" marks what the owner decided; "Call" marks what was filled in and can be changed._

## Intent

A fast mode of aim duels: one good shot decides it, and nothing interrupts the shooting (this reading of the why was put to the owner, who
didn't correct it). Snipers are the stars, sidearms reward aim, the knife is for whoever gets close.

## Goals

- A mode of its own, **One Tap**, next to Team Deathmatch, Gun Game and Zombies (owner).
- Only snipers, sidearms and knives. No throwables, no reloading, low gravity, a wider view (owner).
- Mouse sensitivity from 0.01 to 10, 0.07° per mouse count × value, the same scale as Valorant (owner).

## Non-goals

- Host switches for gravity, weapons or ammo in other modes (approach C). Teams. Meridian. A Practice version.

## Anti-goals

- Any change to how Team Deathmatch, Gun Game or Zombies play, other than the sensitivity scale.
- Anybody's aim feeling different after the sensitivity change.
- Pistol spam beating sniping.
- Less than 60 fps on the M4 Air because of the wider view.

## Rules

| | |
|---|---|
| Players | Everyone for themselves (owner). 8 by default, bots fill in (call, as in Gun Game) |
| Win | First to **30 kills**, or the most after **10 minutes** (proposed to the owner with the option they picked; to adjust after playing) |
| Tie on time | Fewest deaths, then a draw (call) |
| Host options | Kills 20 / 30 / 40 / 50; the usual time limits (call) |
| Longbow, Sparrow | Any hit kills (owner) |
| Sidearms | A headshot kills; body shots do today's damage (owner) |
| Knife | A stab kills from any side; a slash does today's damage (owner) |
| Room health | Doesn't change what kills in one |
| Ammo | Never runs out, never reloads (owner). Bolt and fire rates stay, so the time between sniper shots is the mode's rhythm (call) |
| Gravity | **11 m/s²**, half of today's 22: jumps reach about 2.4 m instead of 1.2 m and last about 1.3 s instead of 0.65 s. Same jump strength (call) |
| Air shots | A scoped sniper in the air is as accurate as standing still. Unscoped shots keep their penalty. Sidearms keep today's air spread (call) |
| View | **105** in this mode (measured top to bottom; about 133° across at 16:9), or the player's own setting if that's wider. The scoped picture stays as it is today, so distant targets don't shrink in the scope (call) |
| Suicide, falling off | No point lost (call, as in TDM) |
| Warmup | As in TDM: ready up, kills don't count, with the mode's own weapons and gravity (call) |
| Maps | Afterhours ☾ and Saffron ☀ ☾ |

**The two snipers.** With any hit killing, the Sparrow is faster to fire, move with and draw. The Longbow keeps a stronger zoom and a much
tighter shot when standing still (spread 0.001 against 0.007), so it wins at long range. The numbers stay for now; the owner judges it by playing.

## What the player sees

- A **ONE TAP** card in the mode picker, with a blurb and a picture of its own, also in the room list, the map vote and the results.
- The loadout offers Longbow or Sparrow, any sidearm, any knife, and their usual attachments. No grenades, and no empty grenade slots on the HUD.
  The pick is saved apart from the normal loadout, so playing One Tap never changes what you carry in TDM (call). First time: Longbow, your usual
  sidearm and your usual knife.
- The ammo counter shows ∞. The reload key does nothing.
- "One hit kills" / "One headshot kills" marks in the loadout follow this mode's rules.
- The scoreboard and the score at the top: everyone sorted by kills, and how many the leader needs.

## Mouse sensitivity (the whole game)

- One count turns you `0.07° × value`. Today it is about 0.063° (0.0011 rad) × value, from 0.2 to 5.
- Range 0.01 to 10 in steps of 0.01: a slider plus a box to type an exact number, because Valorant players mostly use values below 1 (call).
- Saved values are converted once, × 0.9004, so aim stays the same (today's default of 1.6 becomes 1.44). It must not happen twice, and the stored
  value isn't rounded.
- Aiming down sights keeps today's scaling with zoom. It isn't matched to Valorant's scoped sensitivity.

## Approaches

- **A. A mode with its own rule sheet, reusing Gun Game's free-for-all parts. Picked by the owner.** Clear to balance, and other modes keep their
  rules. Costs a careful separation of "free-for-all" from "Gun Game ladder" in the match code, and a re-test of Gun Game.
- **B. A variant of Gun Game.** Quickest start, but the mode is a ladder, so One Tap would be exceptions all through it.
- **C. Switches for hosts, with One Tap as a preset.** Most flexible, most work, many combinations to balance. A lays most of the groundwork.

## How it is built

- **Rule sheet** in `packages/shared` beside `gungame.ts`: kill and time limits, gravity, view, allowed weapons, what kills. Client, server and bots read
  the same one.
- **Free-for-all apart from the ladder.** `MatchRoom` asks `this.gun` in about 35 places. Those that mean "everyone for themselves" (team numbers,
  spawns, no team switch) get a question of their own; those that mean the ladder keep theirs. The client's `inGunGame` / `match.gun` checks are split the same way. ADR-0011 already allows for
  this.
- **Gravity per match.** `MOVE.gravity` is one number for the whole server process, so it must not be changed. `MoveInput.pull` already carries
  gravity per player and tick; client and server both set it from the rule sheet, so prediction matches.
- **Ammo** uses the existing `infAmmo` path, set on both sides by the mode, not by cheats (awards stay on).
- **What kills** is a mode rule on top of the weapon definitions. The definitions aren't edited.
- **Server decides.** Loadouts, grenades and `/give` are checked against the allowed weapons on the server. `/nades` is off in this mode.
- **Gun Game's maps get their own list.** Today any map with `ffa` spawns hosts Gun Game, so giving Saffron spawns would quietly add it there. Gun Game
  stays on the maps it has now.
- **Saffron's spawns** come from `scripts/ffa-spawns.ts` (a trial run found 16 spots).
- **Bots** use the mode's weapons, never look for a reload, and must land and path properly in low gravity. They don't need to jump for shots.
- **Replays** record One Tap like the other two versus modes, under its own name (call). Read "When something changes" in `docs/design/REPLAYS.md` first.

## Risks

- **Higher jumps reach new places.** Both maps need checking for rooftops, ways out of the map and spots nobody can shoot at. Fixes must
  not change those maps for other modes: invisible blockers only in One Tap, if needed.
- **The wider view draws more.** Measure on the M4 Air against `docs/PERFORMANCE.md` before release. If it misses 60 fps, the view gets narrower.
- **Spawn kills.** One hit kills and Saffron is open. Spawns must be out of sight of living enemies; today's spawn protection stays.

## Done when

- `npm run typecheck` passes.
- A new script like `scripts/gungame-test.ts` plays a whole match with bots and checks: weapons allowed, what kills, no ammo loss, first to 30, time up, ties.
- Gun Game's and TDM's tests still pass, and a TDM room next to a One Tap room keeps normal gravity.
- Client and server agree on movement in low gravity (no corrections while jumping).
- Sensitivity: 0.07° per count at 1.00; an old saved value turns you exactly as far as before; reloading the page doesn't convert again.
- The owner has played it on both maps, and it holds 60 fps on the M4 Air.
- `GAME_MODES.md`, `WEAPONS.md`, the roadmap, `CHANGELOG.md` (Unreleased) and an ADR for per-match rules are up to date.

## Left to the builder

Names, file layout, the exact split of the shared checks, HUD details within the current style, the card's picture (a render from the game), and the order
of work. The sensitivity change can ship by itself, first.
