# The game (living document)

One Tap is the only mode since 2026-12-25 ([ADR-0016](../adr/0016-one-tap-only.md)).

## One Tap (owner, 2026-12-25)

Everyone for themselves with snipers, sidearms and knives. One good shot decides it, nobody reloads, and you jump high. The rules are in
`packages/shared/src/onetap.ts`; why they live there: [ADR-0015](../adr/0015-rules-per-match.md). "Owner" marks what the owner decided; the
rest are calls to judge by playing.

| | |
|---|---|
| Weapons | Longbow or Sparrow, any sidearm, any knife. Nothing to throw (owner) |
| Snipers | Any hit kills (owner) |
| Sidearms | A headshot kills; body shots do their usual damage (owner) |
| Knives | A stab kills from any side; a slash does its usual damage (owner) |
| Room health | Doesn't change what kills in one |
| Ammo | Never runs out, no reloading (owner). Bolts and fire rates stay |
| Win | First to 30 kills (host: 20 / 30 / 40 / 50), or the most after 10 minutes, then the fewest deaths, then a draw |
| Gravity | 11 m/s², half the usual: jumps go 2.3 m up and last 1.3 s (owner: less gravity; the number is a call) |
| In the air | A scoped sniper is as steady as on the ground |
| View | At least 105°, top to bottom (owner: wider; the number is a call). Through a scope it's your own setting |
| Spawns | Out of sight of every living enemy, however far away |
| Warmup | A new room opens with up to 90 s of it: kills don't count, `F` readies up, the host can start |
| Maps | Afterhours and Saffron. A new one needs `ffa` spawns, `oneTapWalls` and a clean `npx tsx scripts/onetap-reach.ts <map>` |

**High jumps reach places nobody was meant to reach.** `oneTapWalls` are invisible walls above the map's edge; the roofs inside are yours.
`scripts/onetap-reach.ts` walks and jumps everywhere a player could and fails if there is a way out, or a place you get into and not out of.

**Bots** play with what the mode has. They hold angles for 15 to 30 seconds, because their usual sniper behaviour does that. Low gravity takes them to ledges their map knows no way down from: there they walk off the nearest
open edge (`BotBrain.wayDown`, checked by `scripts/onetap-spawn-test.ts`).

To judge by playing: the jump, the view, 30 kills, and whether the Sparrow (faster in every way, less exact, less zoom) leaves any reason
to carry the Longbow.

## Around a match

- **Find Match:** the busiest public game, 8 players, filled with bots.
- **Host:** players 2 to 16, time and kill limit, bots, cheats, spectators, and a code to share.
- **After a match:** results with awards, and a vote for the next map.
- **Practice:** the same rules, alone, on straw dummies.
