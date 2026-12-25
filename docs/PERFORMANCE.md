# Performance — the 60 fps contract

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

**Target:** locked 60 fps (≤ 16.7 ms per frame, with no regular hitches) on a **MacBook Air M4, 16 GB**,
in Chrome, at the default "Auto" quality, while playing normally.

The Air's display is 2560×1664 at 60 Hz. The GPU is strong for its class, but it's passively cooled,
so we budget for **sustained** load, not just a fresh-boot benchmark.

## Budgets

| Item | Budget | M1 actual (Arena) |
|---|---|---|
| Draw calls (incl. shadow pass) | ≤ 300 | **28** |
| Triangles | ≤ 500k | **~4k** |
| CPU per frame (sim + render submit) | ≤ 4 ms | **~0.25 ms** (desktop) |
| Shader programs | ≤ 30 | 12 |
| Textures | ≤ 64 MB GPU | < 1 MB |
| Pixel ratio | ≤ 1.5 (High) | Auto: 0.75–1.5 |

Measured with the F3 panel. Update the "actual" column when maps or features change.

## The F3 panel

`game/Perf.ts` measures, `ui/PerfPanel.ts` draws. Every frame you play is recorded even with the panel closed, so press
F3 right after a stutter and it's still there. The menu, the pause screen, a hidden tab and a game's first second don't
count. A number over its budget above is red.

- **Avg, 1% low, 0.1% low, Min:** over the last 60 s. A low is the average fps of the slowest 1% (0.1%) of frames; it
  shows `...` until there are enough of them (100 and 1,000 frames).
- **The graph:** one pixel per frame, newest on the right. The whole bar is how long the frame was on screen (red over
  20 ms), the lighter part at the bottom is the CPU's share, the white line is the GPU. The dashed line is 60 fps.
- **Held back by:** what the frame rate waits for. "The screen" is the good answer.
- **Time per frame:** average of the last second, worst of the last five. *Drawing* is the CPU handing work to the
  GPU; *Network* is unpacking and acting on messages between frames; *This panel* is what the panel itself costs.
- **GPU** time needs Chrome or Edge, and is only measured while the panel is open. Elsewhere it reads `n/a`.
- **Last stutters:** frames over 25 ms that stand out from the ones around them, with the biggest piece of that frame
  and anything that was new in it (shaders, textures, meshes, a memory clean-up, a resolution change). "Browser or
  system" means nothing the game measures explains it.
- **Memory:** in use, how fast it fills, and clean-ups in the last minute (Chrome only). Filling fast means something
  allocates every frame.

From the console, `blockops.perf` has the same figures.

## One Tap's wider view (2026-12-25)

One Tap shows at least 105° instead of the usual 90°. Measured on a **MacBook with an Apple M5** (Mac17,3), not on the M4 Air: **that is still to be done.** Headless
Chrome at an Air's size, 1.5×.

The same spots (`ffa` spawns, at eye height and at the top of a jump), nobody else there, without a frame cap, ms a frame:

| | Views | 90°, median / worst | 105°, median / worst |
|---|---|---|---|
| Saffron, day | 16 | 2.18 / 2.58 | 2.20 / 2.61 |
| Afterhours | 18 | 2.23 / 2.73 | 2.33 / 2.76 |

View by view it is 2 to 4% (median), 1.5 times in the worst one. A match with bots (`perf.mjs match <url> 25 --mode onetap --map ...`) had every frame on time, 16.8 ms at most:

| Median / 99% / most | Script, ms | Draw calls | Triangles |
|---|---|---|---|
| Saffron, One Tap | 1.5 / 3.1 / 4.9 | 32 / 47 / 58 | 89k / 128k / 142k |
| Saffron, Team Deathmatch | 1.6 / 3.0 / 4.6 | 33 / 65 / 75 | 107k / 150k / 168k |
| Afterhours, One Tap | 1.6 / 3.3 / 5.0 | 43 / 93 / 96 | 158k / 214k / 217k |
| Afterhours, Team Deathmatch | 1.5 / 2.9 / 4.7 | 25 / 52 / 54 | 102k / 138k / 140k |

The two modes were played in different places, so the matches say that it fits, not what the view costs. In them the graphics timer read up to 35 ms on this Mac in
One Tap (26 in Team Deathmatch) though no frame was late; with the cap off the same scenes take under 3 ms, so don't trust that timer here.

## Attachments (2026-12-25)

Measured on a **MacBook with an Apple M5** (Mac17,3), headless Chrome at an Air's size, 1.5×. **Not measured on the M4 Air: that is still to be done.**
`perf.mjs match <url> 25 --map ... [--parts]`, one run each, a match with bots. "Before" is v1.11.0; "none fitted" is this version with bare guns; with `--parts`
everybody has parts, and you hold a sight, a suppressor and a laser. Every frame was on time in every run, 16.8 ms at most.

| Median / 99% / most | Script, ms | Draw calls | Triangles | Shader programs |
|---|---|---|---|---|
| Saffron, before | 1.6 / 3.1 / 4.1 | 20 / 54 / 60 | 46k / 137k / 143k | 23 |
| Saffron, none fitted | 1.7 / 3.1 / 4.9 | 31 / 65 / 81 | 86k / 147k / 163k | 27 |
| Saffron, parts (Micro Dot) | 2.1 / 3.6 / 4.8 | 41 / 105 / 108 | 88k / 165k / 169k | 27 |
| Saffron, parts (Combat 2×) | 1.7 / 3.4 / 4.4 | 41 / 96 / 101 | 114k / 156k / 161k | 27 |
| Afterhours, before | 1.8 / 3.3 / 4.4 | 27 / 49 / 52 | 113k / 173k / 174k | **32** |
| Afterhours, none fitted | 1.8 / 3.4 / 4.2 | 34 / 53 / 56 | 117k / 176k / 178k | **36** |
| Afterhours, parts (Micro Dot) | 1.7 / 3.2 / 4.5 | 34 / 72 / 77 | 96k / 143k / 146k | **36** |
| Afterhours, parts (Combat 2×) | 1.7 / 3.2 / 3.9 | 33 / 73 / 75 | 99k / 181k / 186k | **36** |

- The matches are played in different places, so compare them loosely: they say that it fits, not what a part costs.
- **Afterhours is over the 30 shader programs**: it was at 32 before, and attachments add four, fitted or not, because they are all made at the start. None was
  made during play (`newShaders` 0).
- `perf.mjs stalls ... 35 --parts`: no long frame once the match is on. Going in, the longest was 100 to 133 ms over two runs (100 before, one run).

## Water (2026-12-22)

Measured on the owner's PC in a private room with 7 bots, the pool on Afterhours filling the screen, bullets hitting it
([WATER.md](design/WATER.md)). Drawn at 8K as well, because at 1080p that PC barely notices.

| | Draw calls | Triangles | 1080p | 8K |
|---|---|---|---|---|
| Pool in view, High | 50 to 70 | 262k to 283k | 0.5 to 0.7 ms | 2.4 to 3.1 ms |
| Same views, Low (no mirror) | 29 to 39 | 161k to 172k | 0.4 ms | 1.7 to 2.4 ms |
| Main Room, no water in view | 39 to 41 | 172k to 175k | 0.45 ms | 2.5 ms |
| Saffron, for comparison | 21 to 25 | 93k | 0.3 ms | 1.8 to 2.0 ms |

So the mirror adds 0.2 to 0.3 ms at 1080p and about 0.7 ms at 8K, and nothing when no water is on the screen. Not measured on the M4 Air yet.

## Nothing is built in the middle of a match (2026-12-22)

The owner's frame time was flat until something touched the water, then full of small stutters for a while, then flat for good.
The water's own work was not it: the ripples cost under 0.05 ms a frame. It was the first use of things. The browser builds a
shader the first time something is drawn with it, and the game stands still meanwhile. We did build shaders at load, but the
plain ones: the lights, the club's fog and the water were only added to a material on its first draw, so the real ones were
built in the match, one stop for each new thing.

| First time you see | Before | Now |
|---|---|---|
| A splash | 120 to 133 ms | nothing |
| The killcam's outline | 145 to 178 ms, twice | nothing |
| The first zombie of every wave | 38 ms | nothing |
| Muzzle flash, shells, a sight | 7 to 10 ms each | nothing |
| Loading Afterhours (practice, files already here) | 0.8 s | 0.47 s |

How it works now (`render/Warm.ts`, called by `Game.compileScene()` behind the loading tablet): every material gets its lights,
fog and water, every shader is built (hidden things too), then everything is drawn once, two pixels big. That last step is for
Macs, where the graphics card's own version of a shader is only made on the first real draw.

**When you add something that turns up later** (a model, an effect, another player's thing): it must be in the scene, hidden, when
the match loads, and stay there. If it can't, leave a stand-in: `RemotePlayers.standIn`, `ZombiesClient.prepare()`,
`lensStandIn()`. A shader is thrown away when the last material using it is disposed, so a stand-in also has to stay.

**To check:** note `blockops.renderer.gl.info.programs.length` when a match starts, play with everything, look again. It must not
go up.

**The HUD too (2026-12-24).** The browser does the same for the page: in one that had never run the game it stood still for 100 ms when the first of your team
died, 67 ms when you were first hurt and 278 ms when you were first killed. `ui/WarmHud.ts` now shows all of that once behind the loading tablet, too
faint to see. No frame over 25 ms in the first minute any more. **A new part of the HUD that turns up in a fight belongs in there.**

## Fetched only for the games that need it (2026-12-25)

What only Zombies needs, and what only Zombies on the ship needs, are scripts of their own. They come behind the loading tablet when such a game is joined or hosted (`Game.parts`), from the list or by its code, running or not.

| Compressed | Before | Now |
|---|---|---|
| The game's own code, for everybody | 610 KB | **421 KB** |
| Zombies on Mudline, on top | | 66 KB |
| Zombies on the ship, on top of that | | 118 KB |

- **The way in is `game/ShipZombies.ts`** (the ship: its dead, their sounds, the set, the kraken) and `game/ZombiesParts.ts` (any Zombies game). New files for the ship go into `render/zombies/crew/`, `render/zombies/kraken/`, `render/ship/`, or `audio/Bone*` and `audio/Kraken*`.
  Export there what `Game.ts` has to make; everything that is always there takes only types from those files (`import type`).
- **The build stops and says who did it** if one of them ends up in the main script, or the ship in Mudline's (vite.config.ts, `ownScripts`). The dev page doesn't: build once before handing over.
- What they do or draw for the first time belongs in the rehearsal ([The first wave](#the-first-wave-2026-12-24)).

## Meridian's water (2026-12-24)

The sea, the waves over the rail and the water on deck, before and after their second pass. Drawn at 8K on the owner's PC, the two versions in turns, so whatever else it was doing hit both alike:

| | Before | Now |
|---|---|---|
| Port deck, a giant coming | 2.4 ms | 2.1 |
| Port deck, looking at it as it hits | 4.0 | 3.0 |
| Port deck, along the rail in the crash / a second later | 5.0 / 5.4 | 3.5 / 4.0 |
| Control station, a giant / the open sea | 3.7 / 4.1 | 3.1 / 2.2 |
| Helipad, the open sea | 3.0 | 2.4 |
| A lane, a giant | 2.7 | 2.7 |
| Starboard deck, a giant (water comes over that rail too now) | 2.8 | 3.1 |
| Triangles between giants | 470k | 373k |
| **The script's work a frame** | **1.4 to 1.6 ms** | **0.4 to 0.45** |

Where it went: the tall wall of water at the rail is gone; the mist's light is worked out at its corners instead of at every dot, and puffs too thin to see are left out; the sky and the sea are drawn after the ship; spray costs nothing
while none is in the air, and only new blocks are sent. In the script: the sea's height is worked out every 3 m along the ship instead of at 350 places, the deck's water 30 times a second and only in rows that are wet, the two in turns.
Not measured on the M4 Air yet.

## Meridian's weather (2026-12-24)

What the rain, the wet deck, the wind, the warning lights and the rest of On deck add, drawn at 8K on the owner's PC.
`node scripts/shots/film.mjs <outDir> scripts/shots/meridian-timing.js "" 999 <url>` measures it: it draws every view in turns with each part on and off, so whatever else the PC is
busy with hits both alike.

| View | Whole frame | The weather's share |
|---|---|---|
| Port deck, between waves and in the crash | 5.0 to 5.3 ms | 0.2 to 0.3 |
| A lane of the maze, also before a giant | 3.0 | 0.1 |
| Helipad to the bow | 3.5 | 0.2 to 0.4 |
| Straight down at the wet pad, nothing else on the screen | 5.1 | 0.5 to 0.6 |

3 or 4 draw calls (5 while the warning lights turn), 27k triangles, 0.05 ms a frame on the processor, no shader built after loading. Not measured on the M4 Air yet. The wet deck is nearly all
of it, and more than half of that is only laying a see-through sheet over so many pixels: a second one like it would cost as much again.

## Lightning (2026-12-24)

Bolts that strike the sea on Meridian (WEATHER.md), measured with `node scripts/perf/perf.mjs bolt <url>`: 13 places on the ship, a bolt 430 m off straight ahead, drawn in turns with it and without.

| | |
|---|---|
| While none burns | nothing: 60 cameras gave the same picture dot by dot as before there was any, and the times were the same within 0.02 ms at 8K |
| While one burns, 8K | about 0.1 ms more (of 1.6 to 4.5; 0.13 at most), nearly all of it the bolt and its glow |
| The same at an Air's size | 0.01 ms at most |
| Draw calls, triangles | one, 560; two for the rare double |
| Once per bolt | its shape 0.1 ms on the processor, the picture of its shadows 0.01 to 0.03 ms on the graphics card |
| Every picture, on the processor | 0.001 ms |
| Shaders built in a match | none |

Not measured on the M4 Air yet.

## Club music (2026-12-22)

Songs are fetched and unpacked in the middle of a match ([MUSIC_AFTERHOURS.md](design/MUSIC_AFTERHOURS.md)). On the owner's PC no frame went over 12 ms while that
happened, nor at the blackout's cut and slam (median 5.6 ms). Two songs are in memory at most, 54 MB. The files are one channel, so nothing has
to be mixed down on the main thread. The blackout adds no draw calls and no shaders. Not measured on the M4 Air yet.

## Meridian's cargo (2026-12-24)

Drawn at 8K on the owner's PC in rain, the plain boxes before and the detailed containers now (other work was running on it, so a tenth or two is noise):

| | Side deck | Lane | Maze | Inside an open one | Spawn balcony | From above |
|---|---|---|---|---|---|---|
| Before | 3.3 ms | 3.4 to 3.8 | 3.6 to 3.9 | 3.7 to 3.8 | 3.4 | 3.4 to 3.5 |
| Now | 3.3 to 3.5 | 3.1 to 3.3 | 3.1 to 3.2 | 3.3 to 3.6 | 3.1 to 3.3 | 3.4 to 3.7 |

It has 127k more triangles (359k in all) and 8 more draw calls (36). What pays for it is the order: **the cargo is drawn before the sea and the deck, the nearest rail first**, so nothing behind a container is
ever worked out. Drawn after them and in any order, the same containers cost about 1 ms more in a lane and 2 in the maze. Not measured on the M4 Air yet.

## Meridian as a whole (2026-12-24)

The owner had approved the look, so nothing here may be seen: 180 cameras all over the ship, at three frozen moments of the sea, give the same picture before and after (what differs is under
120 dots of 576,000 at the horizon, and which of the last few blocks of spray find no place when thousands fly).

| A match of 8 against 8 with a giant, 60 s, a browser that never ran the game | Before | v1.9 | Now |
|---|---|---|---|
| Longest frame | **106 to 195 ms** | 11 | 11 (once 45: *What's left*) |
| Triangles, median / most | 405k / 498k | 207k / 359k | **161k / 424k** (the most with smoke) |
| Script a frame, median / 99% | 1.0 / 2.1 ms | 1.0 / 2.2 | 0.9 / 1.9 |
| Draw calls, median / most | 46 / 68 | 49 / 73 | 43 / 71 |
| Sent to the graphics card with every picture | 358 KB | 358 KB | **60 KB** |
| Joining an online match (files already here) | 2.2 s | 2.1 | **1.6** |

| Time on the graphics card at the M4 Air's size (2204 x 1434), the owner's PC | Before | Now |
|---|---|---|
| Helipad to the bow, a giant | 0.46 ms | 0.39 |
| Out over the port rail | 0.23 | 0.19 |
| Across the maze / along a lane | 0.28 / 0.26 | 0.21 / 0.24 |
| Below deck / control room | 0.30 / 0.36 | 0.26 / 0.33 |
| Balcony or side deck in the crash (half of it is the mist) | 0.63 / 0.37 | 0.63 / 0.36 |

What brought it:

- **Only what is in the picture** (`render/InView.ts`). The containers of a rail, the wedges of the sea round the ship and the rows of water on deck lie in an order in which those you see are
  neighbours, so one stretch of each is drawn. The ship is drawn in three parts. Each looks at the camera just before it is drawn, whoever's it is.
- **Nothing that can never be seen:** 23% of the map's faces lie flat against another block or in it (`hiddenFaces` in `MapBuilder.ts`). A block of spray has three sides, turned to you in the shader, and
  the spray lies in eight heaps of which only those with something in the air are drawn.
- **The sums for shots and torches are skipped while nothing is lit** (all maps): a tenth of the picture's time in the rooms and lanes.
- **The picture of the open sky** the lightning needs has one channel, not four: 12 MB less.

- **Smoke, fire, blasts, gibs and tracers cost nothing while there are none** (all maps, since v1.9). Before, 62,000 triangles in ten draws were worked out and 300 KB sent with every picture, for places where nothing was.
- **A map isn't drawn while it is being built** behind the loading tablet (all maps, since v1.9). Drawing it half built made the browser build one shader after the other.

**Auto quality had two faults (all maps).** It changed the picture's size after the frame was drawn, which empties it: **every step showed one black frame.** And on a machine that only just missed 60 fps it went down and
up again about 80 times in 5 minutes. It now changes before anything is drawn, and waits twice as long after every try that was too much: 15 changes, and it stays put for 96% of the time.

| | The picture, dots to a dot of the page | On Meridian besides |
|---|---|---|
| High | 1.5 | everything |
| Medium | 1.25 | everything |
| Low | 1 | half the layers of mist, each twice as thick (nobody sees further through it), and half the blocks of spray: 30% less in the crash |
| Auto | 1.5, in steps of 0.125 down to 0.75 | at 1 it goes over to Low's spray and mist first, over two seconds, and only then gets coarser |

**Ten minutes of it:** 11 minutes of a match, one line a minute. Script 1.1 to 1.4 ms, graphics 0.23 to 0.27 ms, memory 239 to 243 MB after a clean-up, textures and shaders the same number all along. Nothing creeps up.

**What's left:**

- **The browser's own big clean-ups of memory:** a few in two minutes, 6 to 9 ms each, once 43. They come when the browser likes; before this pass they were the same. The small ones take 0.7 ms at most.
- **The mist** is still over half of the dearest view on a big card. It is 8 layers on average there, up to 60 in places, and nothing about it can go without being seen.
- **How she lies** (`Sea.pose`, 25 places and 4 rounds each, three times a picture and three times a tick) is the script's dearest single thing, 0.13 ms. It is part of the shared rules, so it stays as exact as it is.

**Not worth it, tried:** a sea drawn in two rings, near before far (no difference); mist in shapes that fit its puffs (they fill their circles, 2% at most); leaving out dots of mist too thin to see (dearer);
sending only the wet rows of the deck's water (three.js sends every row by itself then); the sea's or the containers' shapes simpler in the distance (their ribs are still 11 dots apart at 40 m on an Air).

## The drowned (2026-12-24)

150 of Meridian's dead against 150 of Mudline's in the same places on the ship, drawn in turns on the owner's PC (others were working on it). `node scripts/shots/film.mjs <outDir> scripts/shots/crew-timing.js "" 999 <url>`.

| 150 of them, at the M4 Air's size (2204 x 1434) | Mudline's | The drowned |
|---|---|---|
| Along the port deck, 3 to 80 m: on top of the empty ship | 2.3 ms | **1.8** |
| On the helipad, 3 to 20 m | 2.2 ms | **1.8** |
| Triangles each | 1,048 | **770** (179 beyond 40 m) |
| Moving them (script) | 0.14 to 0.3 ms | 0.35 to 0.5 |
| Draw calls | 150 | 150 |

- **Nearly all of it is the processor handing over 150 models, not the graphics card.** Every skinned model used to send its bones in a picture of its own; the drowned share one (`SharedBones.ts`), sent once. That is
  the 20 to 25% they are cheaper by. Mudline's could have the same.
- **The simpler body beyond 40 m saves no time here,** only triangles (47,000 of 383,000 on the port deck). It stays because of the budget of 500,000, and because nobody sees it.
- At 8K the wet skin cost up to 0.5 ms more than Mudline's on a screen full of them. (It is gone since: nothing runs down anybody any more.)
- The Bosun: 1,440 triangles, 0.05 ms with his chain. The Rigger: 984, 0.02 ms. The water that drips off them: one draw (below). One new shader for all of it.
- Building the whole crew: 0.4 s, and only for whoever types `/crew pale`.

Not measured on the M4 Air yet.

### Skeleton pirates (2026-12-24)

150 of each look in the same places on the pad, 2204 x 1434, on the owner's PC, three rounds in turns. The clock only steps in 0.1 ms, so read them as "the same":

| 150 of them | Pale crew | Pirates |
|---|---|---|
| Moving them | 0.8 ms | 0.7 ms |
| The whole picture (0.7 ms with nobody) | 2.4 ms | 2.2 ms |
| Triangles each | 753 | 438 (338 to 522) |
| Draws | 1 each | 1 each |

- All seven kinds of Survive, mixed. One shader for all of them (`bones`) and no pictures.
- **The drops:** 128 at most, one draw. With 40 of them just out of the sea round you: 0.003 to 0.006 ms of script, 0.005 ms in the picture. With nobody near: nothing.
- What is left of the dead: the next table.
- **With the second layer on bones and clothes** (later that day): 732 triangles each close up (584 to 834), 464 from about 15 m on. 150 of them 2.4 to 2.8 ms, before it 2.4 to 2.7: the same. Between 7,000 and 22,000 more triangles in the
  picture. All of them are built in 0.05 to 0.1 s.
- Do they flicker? The view slides by a seventh of a dot at a time, and what changes in them beyond the slide is counted, against how much they stand out at all. At 15, 21 and 28 m: 6.0, 9.0 and 11.1% with the second layer, 6.1, 9.2 and 11.0% before it. Without
  the plain boxes from 15 m on it was 6.8, 10.4 and 12.4%.
- **With real blades, round hooks and the bent anchor:** 794 triangles each close up (581 to 922), 485 from about 15 m on; a weapon is 101 to 155 of them, the anchor 172. 150 of them, in turns with the old boxes: 3.3 to 3.4 ms against 3.3 on the pad, 3.8 to 4.8 ms against 3.8 to 4.6 along the port deck
  (other things were running on that PC). 3,000 to 6,000 more triangles in the picture, no new shader. Six armed ones flicker by 6.6, 8.8 and 13.0% at 15, 21 and 28 m, with the boxes 6.5, 8.7 and 12.8%.
- Not measured on the M4 Air.

### The pirates' bones (2026-12-24)

The bones of 60 pirates lie about (about 900 pieces), on the owner's PC while others worked on it. Two draws for all of them, 78,000 triangles, 0.02 to 0.1 ms at the M4 Air's size, 0.1 to 0.3 ms at 8K.
`node scripts/shots/film.mjs <outDir> scripts/shots/pirate-deaths-timing.js "" 999 <url>`

| Script, each picture | Moving | Mean | 95 of 100 |
|---|---|---|---|
| All at rest | 1 | **0.06 ms** | 0.1 |
| All over the ship, in heavy seas | 130, at most 460 | 0.4 ms | 1.1 |
| Six die at once on a heap of 54 | 100 | 1.0 ms | 2.0 |
| All 60 in one lane, and a giant over it: the worst there is | 710 | 1.9 ms | 3.7 |
| 90 s of wave 9 online, shooting (26 pirates' bones round you) | 12, at most 240 | **0.16 ms** | 0.6 |

What lies still isn't worked out at all. What slides is a plain upright box. Only what falls is a real body, and that lasts a second or two. Not measured on the M4 Air yet.

Since then a sea in a heap costs a third less (nine heaps of 60, without a browser: 0.85 to 0.54 ms on average, 95 of 100 under 1.05 instead of 1.52): bones under the foam don't push at each other, and with more than 125 on the move the falling ones take turns.

### The first wave (2026-12-24)

Single slow pictures in Survive, the worst 138 ms. Two kinds, told apart by running this version, the one before the pirates and an empty deck side by side: the long ones came in all three at the same moment, with 2 to 7 ms of
processor time in 30 to 180 ms. That was the PC, busy with other things. The rest was ours, and all of it was something done **for the first time**:

| | Before | Now |
|---|---|---|
| The first pirate falls apart: the bones' two shaders were built then | 85 to 95 ms | none |
| Shapes sent to the graphics card in the middle of the match | 56 to 62 | 0 |
| Six pirates move for the first time, the slowest picture (later 0.3 ms) | 7 to 15 ms | 0.4 to 0.7 |
| Six die for the first time (later 0.6) | 5 to 7 ms | 0.6 |
| Their bones fall for the first time (later 1) | 8 to 14 ms | 1.1 |

- **What starts out empty builds nothing.** The bones were in the scene while the tablet was up, but with nothing in them, and a draw of nothing is left out by the driver. `drawOnce` now gives such things one thing to draw.
- **There is a rehearsal behind the tablet** (`ZombiesClient.rehearse`, `ShipDead.rehearse`): a crew comes, walks, strikes and dies far below the sea, everybody falls apart once, and each of the 67 shapes is drawn once. 0.17 s. Whatever
  the dead learn to do next belongs in there too.
- Each picture with 40 of them about throws away 100 KB more, nearly all of it numbers. Clearing that up takes 0.7 ms at most, now and then. A big clean-up (6 to 26 ms, about one a minute) comes with the pirates and without.
- Measured without a browser, so a busy computer doesn't matter: `scripts/perf/ship-dead.ts` (how: at its top).

## Survive on the ship (2026-12-24)

The real game on the owner's PC (others were working on it). Median / 99 of 100 frames, at the M4 Air's size, as a giant breaks over the port deck (`node scripts/perf/perf.mjs zombies <url>`):

| The dead: about, in the picture | Script | Graphics card | Draws | Triangles |
|---|---|---|---|---|
| 33, 22 | 1.4 / 2.7 ms | 0.3 / 0.5 ms | 66 to 76 | 320,000 |
| 80, 30 | 1.8 / 3.3 | 0.3 / 0.6 | 72 to 95 | 336,000 |
| **151, 58** | **2.8 / 5.5** | 0.5 / 1.1 | 100 to 125 | 358,000 |
| 146, 82, from above | 2.2 / 4.8 | 0.2 / 2.2 | 128 | 314,000 |

- **What is behind you isn't drawn,** and moves its limbs three times a second. (Mudline's too, since then.)
- **Server, 150 up, four players:** 0.64 ms a tick, 2.3 at most in 99 of 100; the horde's part 0.27 and 1.1. **Over the line:** 283 kbit/s to each player with 150 up, about 40 in an ordinary game.

Not measured on the M4 Air yet. How: the steps below, with HOST A GAME, Zombies, Meridian on a dev server; `/god` and `/wave 8` in the chat, then stand on the port deck for a giant.

### The full wave and the kraken (2026-12-25)

The owner's PC (a Ryzen 7 7800X3D and an RX 9070 XT, half busy with other things), 2205 x 1434. Median / 99 of 100 pictures. The kraken is held still at each angle, with six arms, one of them slamming, and the bones of 60 on the pad.

| | Script | Graphics card | Draws, most | Triangles, most |
|---|---|---|---|---|
| Port deck, nobody but a few | 1.7 / 3.0 ms | 0.26 / 0.28 ms | 40 | 199,000 |
| Port deck, 45 pirates, bones of 60 | 2.5 / 3.9 | 0.31 / 0.60 | 59 | 415,000 |
| The same, a giant over it | 2.4 / 4.4 | 0.39 / 0.51 | 60 | 409,000 |
| A lane of the maze, the same | 1.4 / 2.5 | 0.29 / 0.36 | 48 | 378,000 |
| A lane of the maze and a giant | 2.8 / 5.8 | 0.36 / 0.40 | 62 | **454,000** |
| The pad, nothing | 1.5 / 2.8 | 0.27 / 0.34 | 38 | 202,000 |
| Kraken: arms only, 8 degrees, ten pirates | 1.9 / 3.3 | 0.37 / 0.46 | 52 | 285,000 |
| The mouth, 20 degrees | 2.4 / 4.6 | 0.42 / 0.45 | 51 | 275,000 |
| The mouth, 28 degrees | 2.8 / 5.7 | 0.41 / 0.84 | 54 | 279,000 |
| The last pull, 42 degrees | 3.7 / 7.5 | 0.43 / 0.48 | 56 | 278,000 |
| Lift-off, with the kraken sinking | 1.8 / 3.5 | 0.26 / 4.2 | 76 | 433,000 |

- **The kraken itself: 0.25 to 0.4 ms of script** (0.5 while it sinks), about 0.15 on the graphics card with everything that comes with it.
- **The bones are the dearest thing in a fight** while they slide down the deck: 1.5 ms. Then they lie still (`scripts/perf/ship-dead.ts tilt`). Before, they went on for as long as she hung there.
- Nothing is built, sent or decoded for the first time in the whole campaign and the fight, but for the shapes of a gun you have never held (up to 8 ms, once for each).
- Not measured on the M4 Air. **An estimate, no more:** its graphics are some 8 to 12 times slower than this card, less when it is hot, so 4 to 7 ms; its processor is about as fast as this one for a single script, so 3 to 6. Both together leave room at 60 pictures a second.

## The Zombies campaign's things on Meridian (2026-12-24)

Boards, boxes, walls, water cannons, the engine's lights and all the rest (ZOMBIES_MERIDIAN.md), drawn in turns with them and without on the owner's PC while other work ran on it:

| View | At the M4 Air's size | At 8K | Draws | Triangles |
|---|---|---|---|---|
| Control room, both boxes open | 0.90 ms, without them 0.84 | 4.46 / 4.20 | 46 (11 more) | 264k (22k more) |
| In the red box | 0.82 / 0.78 | 3.38 / 3.10 | 41 (8 more) | 194k (14k more) |
| Port deck, a crate and a wall | 0.82 / 0.74 | 3.12 / 3.16 | 41 (8 more) | 189k (11k more) |
| The pad, engine on, chain, both jets of water | 0.96 / 0.90 | 3.60 / 3.46 | 49 (11 more) | 287k (24k more) |

(From one run to the next these differ by up to 0.15 ms.) The script needs 0.02 to 0.12 ms a frame for them. No shader is built after loading. **Never more than 25k triangles in one picture,** because what isn't there isn't in the list of what is drawn, and nor is what isn't in the picture (`render/ship/Kit.ts`).
Nothing changes in the other modes: 180 cameras over the ship give the same picture before and after. Not measured on the M4 Air yet.
To measure: `node scripts/shots/film.mjs <outDir> scripts/shots/ship-set-timing.js "" 999 "http://127.0.0.1:<port>/?set&film"`.

## Measuring

`scripts/perf/perf.mjs` drives the real game in a headless Chrome (what each part does is at the top of the file): `match`, `zombies`, `long`, `stalls`, `views`, `same` (two versions dot by dot), `sent`, `load`. A page and
a server of your own, never the friends' or the owner's.

At 8K the same view differs by up to 0.4 ms from one start of the browser to the next, at an Air's size by 0.01: compare there, and time one picture per timer (several in one count the waits between them).

**On the MacBook Air, five minutes, for the owner:**

1. Chrome, full screen, laptop on battery, graphics on **Auto**. HOST A GAME: Meridian, 16 players, bots on. Play the warmup away, then press **F3**.
2. **Held back by** should say *the screen (60 Hz)*. Anything else, write it down.
3. **Resolution** should end in *at 1.50x, auto*. If the number is smaller or it says *less spray*, the Mac was too slow at some point: write it down.
4. Stand on the port side deck and look at the sea while a giant hits (the horn sounds 10 s before). Read **GPU**, the *Peak 5 s* column: under 8 is comfortable, over 14 is too much. Then **1% low**: 55 or more is good.
5. Play for ten minutes and read **Avg**, **1% low** and **GPU** again. If GPU has gone up by more than half while the picture is the same, the laptop is hot and has slowed down.
6. **Last stutters** says what the three longest frames were. A photo of the panel after step 4 and one after step 5 is all it takes.

## Rules of thumb

1. **Pixel ratio is the #1 cost.** Never render at the full Retina 2×. `Renderer.ts` caps it, and "Auto"
   quality lowers it in 0.125 steps when more than 15% of frames miss 20 ms. Never change it once something is drawn: that empties the picture.
2. **Merge static geometry** per material (MapBuilder does this). **Instance** anything repeated.
3. **One shadow-casting light.** Never toggle lights at runtime, because that recompiles shaders and causes a hitch.
   Muzzle flash is an additive sprite, not a light. Anything new must be built at load too (see above).
4. **No allocations in the hot loop.** Reuse `Vector3`/`Matrix4` instances.
5. **Lambert > Standard/Physical** for our look. Add post-processing only if it fits the budget, and keep it toggleable.
6. **Bake, don't compute.** Lightmaps and AO from Blender (M5) cost nothing at runtime.
7. **Compress textures** (KTX2/Basis) once we use real image assets.

## Verification checklist (run on the M4 Air)

- [ ] Chrome: `npm run dev`, open the game, press **F3**. FPS reads 60 and the graph stays free of
      red while strafing, sliding and spraying in the busiest spot (centre platform, looking across the map).
- [ ] The resolution shown in F3 stays at 1.5× in Auto (no down-scaling kicks in).
- [ ] Safari: same check. Note that Safari doesn't support raw mouse input (`unadjustedMovement`).
- [ ] 10-minute session on battery: no throttling drops below 60.
- [ ] A production build (`npm run build && npm run preview`) behaves the same.

Record the results in the TRD of the milestone you're closing.

## Profiling tips

- Chrome DevTools → Performance: record 5 s, then look for long tasks and GC.
- Disable the shadow map (Quality: Low) to see whether the bottleneck is fill-rate or shadows. (Baked maps have none.)
- `window.blockops.renderer.gl.info` in the console gives live renderer stats.
