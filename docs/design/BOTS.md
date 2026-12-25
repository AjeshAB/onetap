# Bots

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

_Status: B1 built and B2 signed off 2026-12-13. Owner: plays nicely; difficulty, loadouts, range caps and grenade use
approved as below; bots fill to max players._

## What the owner asked for

- Bots that stand in for players in PvP modes, starting with TDM.
- A room setting to turn bots on. **Off by default.**
- Not overpowered: no aimbots.
- Sensible habits: no sniping across the map with a shotgun or a rifle, the right weapon for the range, grenades used
  sensibly.
- Based on the Counter-Strike 1.6 bot.
- Very cheap to run.

## How it works for players

- **Room settings → Bots:** Off / Easy / Normal / Hard. With bots on, they **fill every empty slot up to Max players**
  and keep the teams even. A human who joins takes a bot's place, and a bot comes back when a human leaves (like CS
  `bot_quota_mode fill`). With no humans left, the room closes as usual.
- Bots are named `BOT <call-sign>` (Ace, Blaze, Cobalt …), wear their team's default outfit, and show up in the kill
  feed, scoreboard and minimap like anyone else. Their join/leave/team-switch churn is kept out of the event log.
- The lobby lists "· normal bots" on rooms that have them. Quick Play never makes a bot room.
- With bots on, humans can always switch teams; a bot changes sides to even it out.

## Where the AI comes from: the CS 1.6 / CZ bot

Valve open-sourced nothing here. The CS 1.6 / Condition Zero bot ("ZBot", Michael Booth) survives in the reverse-
engineered **ReGameDLL_CS** (`dlls/bot/*`, `game_shared/bot/*`, `BotProfile.db`). We port its **ideas and numbers**,
not its code. CS units × 0.025 = metres.

| CS bot idea | Ours |
|---|---|
| Think at 10 Hz, aim at 30 Hz | Think at 10 Hz (bots staggered across ticks), aim + steering at 60 Hz |
| 120° view cone to notice; no cone once locked on | Same |
| Visibility traces to head / chest / feet | Same, plus smoke blocks sight; flashbangs blind bots too |
| `IsNoticable`: still or crouched players far away are easy to miss | Same table (close 7.5 m, far 25 m), × (0.5 + 0.5·skill). Shooters are always noticed |
| Reaction queue: act on what was seen `ReactionTime` ago | Same. Plus `AttackDelay` before the first shot at a new target |
| Aim error ±range·0.1·(FOV/90)·(1 − accuracy) per axis, re-rolled every 0.25–1 s, drifts 10 % per tick | Same. Accuracy = skill / (1 + turn), rising to 0.75 while settled on the target ("aim focus"); turning fast resets it |
| Below skill 0.8, aim at the body, not the head | Same (no level goes above 0.8). Above 0.5, lead moving targets by 0.1 s |
| View turns on a spring (stiffness 300, damping 30, ≤ 3000°/s²) | Same: no instant flicks |
| Fire only within atan(16 or 32 u / range) of the target | Same (0.4 m snipers, 0.6 m others) |
| Spray < 10 m or low skill; 0.15–0.5 s between shots at mid range; 0.3–0.7 s past 20 m | Same, and even sprays let go after 6–14 rounds (ours) |
| Snipers scope past 7.5 m, wait 0.2 s + reaction, only fire while still | Same |
| Shotgun past 25 m → pistol; sniper under 7.75 m → pistol; back to the primary after 5 s quiet; ≤ 1 switch per 5 s | Shotgun past **20 m** → pistol, sniper under 7.75 m → pistol, rest the same |
| Empty mag mid-fight: skilled bots draw the pistol | Same (skill > 0.4); reload at ≤ 60 % after 3 s quiet |
| Attack: crouch-and-hold 50 % with a sniper / far away; dodge (strafe / jump) every 0.3–1 s with chance 80·skill % | Same |
| Retreat when pinned down 7–10 s (cowards), hide to reload | Same, plus **low health → find cover and let regen work** (ours) |
| Lost sight: 33 % ambush, else chase after 2 + 2·(1 − aggression) s | Same |
| Hit by someone unseen: turn and fight them | Same (within 3 s) |
| Hear gunfire 50 m (25 m suppressed), position error 20 % of the distance | Same; snipers heard to 120 m |
| Grenades thrown "around corners" toward the enemy | At the last seen spot when chasing, at heard gunfire, now and then at someone holding still 9–28 m away, and smoke when retreating. Landing found by running the real grenade physics on a few arcs |

**Never shoot past the gun's useful range (ours, owner request):** rifles 60 m, SMGs and pistols 35 m, shotguns 20 m,
snipers anything. Out of range, the bot closes in along its path instead of shooting.

### Difficulty

| | ≈ CS template | Skill | Aggression | Reaction | First-shot delay |
|---|---|---|---|---|---|
| Easy | Easy / Fair | 0.20 | 0.30 | 0.50 s | 1.0 s |
| Normal | Normal | 0.50 | 0.50 | 0.40 s | 0.6 s |
| Hard | Tough / Hard | 0.70 | 0.65 | 0.30 s | 0.3 s |

We stop short of CS Expert / Elite on purpose: those aim for the head and react in 0.2 s.

### Loadouts

Mostly rifles, like a public CS server: KV-47 / R4 18 % each, BX 10 %, Buzz-5 10 %, Hornet 8 %, Breacher / Auto-12 6 %
each, Sparrow 8 %, **Longbow 3 %** (rare: a bot one-shotting people across the map isn't fun). Pistols are weighted
toward the Service / Whisper. Grenades are frag + smoke + flash or molotov. A quarter of respawns re-roll the kit.

### Small additions of ours

- Bots step out of fire patches and away from live frags.
- On dark maps (Mudline, night) bots only spot people within 25 m, unless they're shooting.

## Navigation

No hand-placed waypoints: every map gets a **nav grid** built from its colliders (`packages/shared/src/nav/NavGrid.ts`), all of them before the server
opens (`apps/server/src/grids.ts`; a dev server makes each on first use).
0.5 m columns are scanned top-down for floors, so multi-storey buildings work. A floor counts if a standing player fits
above step height. Neighbours link by walking (≤ 0.45 m), jumping (≤ 1.05 m) or dropping (≤ 3.6 m, one way). A*
(weighted ×1.4) and then string-pulling turn paths into a few straight legs. Saffron: 40 k nodes, built in 0.6 s.
Mudline: 24 k nodes, 0.5 s. Each is built once per server process and shared by its rooms; every spawn reaches every
other.

New maps get bots for free. If bots avoid a spot they should use, it's usually a gap narrower than ~1 m or a ledge
just over 1.05 m.

## A maze that moves (Meridian, 2026-12-24)



Meridian's cargo slides into another layout with every giant wave. Bots cope with it without anyone drawing them a map
(`nav/CargoNav.ts`, `bots/Ship.ts`; both work from the map file, so any maze will do, up to 8 layouts):

- **One grid with every layout in it.** Next to the empty deck it has every floor the cargo ever makes: inside open containers and on top
  of all of them. Each spot and each link knows in which *situations* it is open: every layout, and the three stages of every change
  (first lot sliding, both, last lot). What slides counts as solid from its old place to its new one. Worked out once, at load.
- **Paths know the time.** When the lamps come on (5 s before, like for people), a bot knows what shuts when. It dashes through a gap only
  if it makes it, goes another way, or walks up to a gap that is about to open and waits there. It plans once and again only when something changed.
- **Out of the way.** Standing where a container is about to slide, it leaves, each bot in its own time. In a fight it stays longer. Riding on top of one is fine.
- **Different ways.** Every trip a bot finds other parts of the ship "longer" by chance, and ways its teammates just took. Mostly the maze, now and then a side deck.
- **Holding a spot.** Sometimes it stops in a doorway for 3 to 7 s and watches the longest lines, the enemy's side first.
- **The drop.** Now and then it jumps onto a container one high near by, looks down the lanes for a few seconds, and drops off again.
- **Standing about** it watches the longest lines there are, not the wall in front of it.
- **The water.** On the port deck it slows down, crouches, or gets behind something. It can't see through the wall of spray, as nobody can.
- **Grenades** thrown at it: away along the lane, not into a wall. Its own follow the ship's tilt.

On maps without sliding cargo none of this exists: the same match with the same seed plays out exactly as before, on all three.

`npx tsx scripts/meridian-bots.ts [players] [secs] [skill] [seed]` plays a whole match in the real match room, without a server and faster than real
time: six giants and every layout. It fails on bots inside cargo, stuck, or not getting along their path. **Run it after every change to the maze.** `DOORS=1`
shuffles the containers' doors, `RUSH=1` has a giant every 45 s, `GUNGAME=1` is everyone for themselves, `DUMP=` saves it all for a drawing.

| 16 normal bots, six giants (two matches) | |
|---|---|
| Inside cargo, off the ship, stuck, behind their path | 0 in 25 minutes |
| Spawn to first contact | half within 10.5 s, nine tenths within 16.5 s |
| Kills, south to north | 472 to 479 |
| Across the middle of the ship | 85 % through the cargo (seven lanes), 15 % on the side decks |
| Shoved by a container | 2 of them per giant |

## Cost

Measured on the dev PC (`scripts/bot-soak.ts`, 70 s matches):

| Room | Server tick average |
|---|---|
| 16 players (15 hard bots), Saffron | **0.60 ms** of the 16.7 ms budget |
| 12 players (11 normal bots), Mudline | 0.66 ms |
| 16 normal bots, Meridian (sea and cargo included) | 0.5 to 0.6 ms, of it the bots' minds 0.25 ms (busy PC) |

- One planning job (A*, or trying grenade arcs) per room per tick: path search averages 0.1–0.3 ms, worst ~3 ms.
- Meridian: a path is 0.6 ms on average, about 6 a second in a full room. Its grid takes 1 s once per server process (others 0.5 to 0.7) and 8 MB. That includes 0.1 s of
  searches for nobody: JavaScript compiles them while they run, and without it the first one of the first giant held the server up for as long as 47 ms.
- All grids together, Zombies' too: 4 to 5 s at server start and about 40 MB kept (the process holds 350 MB more from making them). Made on first use, each held up
  every match on the server for 0.8 to 1.1 s (`scripts/server-tickrate.ts`).
- Nothing changes for clients. Bots are ordinary players in the snapshots and get no network messages.
- Dev servers log `tick avg / max` every 30 s for rooms with bots.

## Tools

- `npx tsx scripts/bot-soak.ts [secs] [easy|normal|hard] [map] [maxPlayers] [port]` makes a private bot room on a dev
  server, idles in it, and reports kills by weapon and distance, grenades, and how far each bot roamed.
- `npx tsx scripts/bot-bench.ts` reports nav grid build time, path cost and whether every spawn reaches every other.

## Later

- **B2 ✅** owner playtest 2026-12-13: all defaults kept; bots fill to max players (no separate bot count).
- **B3:** reuse for FFA, and as the base for Zombies AI (M7): nav grid, perception and steering carry over.
- Not done: footstep hearing, teamwork (callouts, following), bots using attachments or the knife on purpose.
