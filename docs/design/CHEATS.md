# Chat commands (cheats)

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

Owner decisions, 2026-12-16.

- **HOST A GAME → Cheats: Off / Host only / Everyone** (owner, 2026-12-18; was Off / Allowed). Off by default.
  Matchmade rooms never have it. The room list and the Tab scoreboard tag such rooms **CHEATS**, or **HOST CHEATS**.
- **Host only**: nobody but the host may use any command ("Only the host can use commands in this game"); everyone
  still sees in the event log what the host used. If the host leaves, the next host gets them.
- **A chat line starting with `/` is a command.** The chat box lists the matching commands as you type: Tab fills
  one in, Up / Down picks one (with no list, they bring back earlier lines).
- **The server runs them** (`apps/server/src/rooms/Cheats.ts`; the table is `packages/shared/src/commands.ts`).
- **Everyone sees when someone uses one** ("Name /fly on" in the event log).
- **Who can use them (Everyone).** Commands on yourself: anyone in the room. Match, bot and Zombies commands: host only.
- **No awards** at the end of a match in a cheats room.
- **The old dev-only "Infinite" health option is gone.** `/god` replaces it.
- **Practice (offline)** runs `/help /creative /fly /ammo /nades /speed /give /kill` locally. It has no switch.

## Phase 1 commands

| Command | Who | Mode | What it does |
|---|---|---|---|
| `/help` | anyone | all | Lists the commands |
| `/creative` | anyone | all | `/god` and `/fly` on; if they already are, both off (practice: no god) |
| `/god` | anyone | online | Take no damage |
| `/fly` | anyone | all | Flight on / off (below) |
| `/speed <0.5-3>` | anyone | all | Movement speed multiplier (no number: back to 1) |
| `/give <gun>` | anyone | all | Any gun by id or name; it goes straight into your hands |
| `/heal` | anyone | online | Full health |
| `/kill` | anyone | all | Kill yourself (practice: back to the spawn) |
| `/tp <player>` | anyone | online | Teleport to a player |
| `/time <min>` | host | all | Sets the time left |
| `/end` | host | all | Ends the match now |
| `/restart` | host | online | Restarts the match |
| `/kick <player>` | host | online | Removes a player or bot from the game |
| `/bots <off/easy/normal/hard>` | host | all | Bot fill at that skill |
| `/addbot` | host | all | Adds one bot (if there's room) |
| `/kickbots` | host | all | Removes every bot and stops filling |
| `/freeze` | host | all | Bots stand still and hold fire |

## /fly: Minecraft creative flight

The owner asked for the same behaviour as Minecraft creative mode. The numbers are in `FLY` in
`packages/shared/src/movement.ts` and run in the shared movement code, so prediction is exact.

- **Taking off and landing.** Double-tap Space within 0.35 s (7 Minecraft ticks) to toggle flight. Touching the
  ground ends it.
- **Up and down.** Hold Space to rise and the crouch key (C / Ctrl) to sink, at 7.5 m/s at most. Shift is sprint
  in this game, so descending uses crouch.
- **Horizontal speed.** Moving tops out at 10.9 m/s, or 21.8 m/s sprinting.
- **Drag.** Velocity keeps x0.91 per 1/20 s horizontally and x0.6 vertically, so you glide to a stop. There's no
  gravity while flying.
- **Combat.** Flying counts as standing for gun accuracy.

## Test

`npx tsx scripts/cheats-test.ts` runs against the dev server, in private rooms only.

## Later (phase 2 ideas)

`/noclip`, `/gravity`, `/timescale`, changing time of day or weather mid-match, `/spawn zombie`, saved spawn points.
