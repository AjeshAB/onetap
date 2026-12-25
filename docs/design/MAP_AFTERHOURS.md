# Afterhours: the nightclub (living document)

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

**Status (2026-12-22): layout, look, fog, props and light pulse approved by the owner** ("a banger", "the fog is perfect", "this is
lovely"). How the music drowns gunfire is "fair for now". The [pools](#pools-2026-12-22): "The water is amazing". The whole music set with
the [blackout](#the-blackout-2026-12-22): "It is perfect".

Owner brief (2026-12-22): a club map, started fresh, taking inspiration from the club maps in Call of Duty: Black Ops and
Rainbow Six and from what made Saffron good for competitive play. First a layout that makes sense to fight in, then the
club: music, lasers, spotlights (less flashing), coloured roof panels that call out the corridors, a foggy floor.

Afterhours is an **original** layout. Source: [`packages/shared/src/maps/afterhours.ts`](../../packages/shared/src/maps/afterhours.ts).
Preview on the dev server: `/mapview.html?map=afterhours` (F walk, G stop, L labels, R roofs, T top-down).

<p align="center"><img src="../media/afterhours-plan.png" alt="Floor plan of Afterhours" width="80%" /></p>

| | | |
|---|---|---|
| ![Main Room from the front arch](../media/afterhours-main.jpg) | ![Blue](../media/afterhours-blue.jpg) | ![Amber: upstairs to the VIP or under it](../media/afterhours-amber.jpg) |
| ![Terrace](../media/afterhours-terrace.jpg) | ![Bar](../media/afterhours-bar.jpg) | ![Violet](../media/afterhours-violet.jpg) |
| ![Speaker tower](../media/afterhours-speakers.jpg) | ![Spawn room](../media/afterhours-spawn.jpg) | ![The roof outside the club](../media/afterhours-roof.jpg) |
| ![A pool on the terrace](../media/afterhours-pool.jpg) | ![Bullets hitting the pool](../media/afterhours-pool-shot.jpg) | ![Spotlights reaching the floor](../media/afterhours-spots.jpg) |

## The rules it is built on

1. **Three lanes, each with its own range.** Terrace is long, Main Room is mid, Bar and VIP are close. You pick a side for
   the gun you hold.
2. **Mirrored front to back, like Saffron.** Both teams get the same ground and the same timings.
3. **Between the lanes is solid building.** No spare rooms. Every space has two to four ways in on foot, so there is a short list
   of things to check. (The earlier club prototypes failed here: first too many ways in, then too tight.)
4. **Colour means where you are, and nothing else.** One ceiling colour per corridor, and every doorway into it is trimmed
   in that colour. If the ceiling is coloured, call the colour. If not, call the room.
   Rooms have no coloured ceiling. Something in them glows instead: the rings over the dance floor (pink), the back bar
   (teal), thin warm lines in the VIP. White light is only for the spawn rooms, the roof outside and the lobbies.
5. **Room to move.** The earlier prototypes felt claustrophobic because they were narrow, not because they were small (see
   the table below). Halls here are 4.8 m wide or more and ceilings are high.
6. **Nobody sees a spawn from inside the club**, and no straight line crosses the club from one front door to the other.

## Layout

77 × 73 m. Ground y = 0, dance floor −0.8, pools −1.2 with the water at −0.3, VIP floor +4. Front = north (z < 0), Back = south.

| Area | What it is | Fights |
|---|---|---|
| **Spawn rooms, Front / Back Roof** | 8 spawns per team in a long room with three ways out, then the open roof along the club's front, with cooling units and a stair hut for cover | leaving spawn: pick terrace, Blue / Green, the main doors or Amber / Red |
| **Terrace** (west) | open air. A 42 m deck with a pool on each half and the Terrace Bar in the middle | the long lane. The deck is fast and exposed. The pools are the covered way: you wade through, the deck's edge is head-high |
| **Blue** (front), **Green** (back) | halls from the roof to Violet, 4.8 m wide, with a recess half way to get out of the line of fire | short to mid, straight |
| **Violet** (west centre) | joins the terrace, both halls and the Main Room. A solid block in the middle, so you never see right through | the west side's crossroads |
| **Main Room** (centre) | 23 × 26 m, 9.8 m high. The dance floor is one step down all the way round and its edge is crouch cover. The speaker tower stands in the middle: a column of light up to the ceiling, a screen across, walls of speakers at both ends that step down, a DJ deck on each side. Two rings of light hang over it | mid range, round the island. The DJ deck protects your back but the whole half in front sees you |
| **VIP** (east, upstairs) | over half of the bar. A balcony onto the dance floor, a rail over the bar, a solid block in the middle so one half never covers the other | the power position. Two stairs up, plus the drop off the balcony |
| **Bar** (east) | a tall room with a long counter. A way under the VIP to the Main Room | close range, watched from the VIP rail |
| **Amber** (front), **Red** (back) | stair halls: up to the VIP, or straight on under it | one decision |

## Measured (2026-12-22)

`npx tsx scripts/map-metrics.ts saffron afterhours`. The two shelved club prototypes are in for comparison.

| | Saffron | Prototype 3 | Prototype 4 | **Afterhours** |
|---|---|---|---|---|
| Floor you can stand on | 4256 m² | 1395 m² | 2235 m² | **3101 m²** |
| Median width | 8.4 m | 5.8 m | 4.3 m | **7.0 m** |
| Floor narrower than 3 m | 3 % | 12 % | 14 % | **4 %** |
| Longest line | 77 m | | | **58 m** (along the roof) |

- **Spawns:** `npx tsx scripts/afterhours-audit.ts` passes. Nowhere in the club or on the terrace sees a spawn. Some spots
  on the roof outside still do.
- **Timing:** spawn to the middle of each lane at a sprint is 5.2 s (Main Room), 5.8 s (Bar), 6.0 s (VIP) and 6.5 s (Terrace).
- **Bots:** two 7-minute matches of 12 bots, 263 kills to 256 in total, nobody stuck. They fight close: a median of 7 to 9 m, against 10 to 11 m on
  Saffron. (Run on the greybox, before the speaker tower.)
- **Cost:** about 40 draw calls and 175k triangles in the game with 8 players, up to 70 and 283k with a pool in view, which is drawn a second time for the
  reflection (Saffron: 25 and 93k). Drawn at 8K on the owner's PC to compare pixels, the heaviest view takes 3.1 ms (in a pool), the Main Room 2.5 and
  Saffron 2.0. More in [PERFORMANCE.md](../PERFORMANCE.md), "Water".
- **Joints:** `npx tsx scripts/map-seams.ts afterhours` passes: no two faces in the same place (flicker), no way for the sky to
  show into a room, no slits.

## Not known yet

- **Whether the terrace gets played.** Bots spend almost no time there, but they ignore Saffron's side lanes too, so this
  needs people.
- How the Main Room plays with 8 or more people, and whether the VIP is too strong.
- Frame rate on the M4 Air (not measured).

## How it is drawn

- **One skin, not boxes** (`seamless: true`, `packages/shared/src/skin.ts`). The client draws only the outside of all the blocks
  together, cut and joined so that nothing overlaps. Collision, bots and sound still use the plain blocks. Where two blocks
  share a face, the one written last in the map file wins.
- **Light strips are at least 10 cm thick** on every side you can see, and start 10 cm above a doorway. Thinner ones turn into a
  row of crawling dots far away. `mapview.dots(points)` in the map viewer's console finds them.
- **Players are lit 2.6 times brighter than the baked rooms suggest** (`playerLight`), so a dark skin stands out against the
  black speakers and bars.
- **The city** (`apps/client/src/render/City.ts`): a river with a bridge, downtown behind it, traffic, and towers round the other
  sides. Three draw calls, nothing in it can be reached.

## The club: music, lights and fog (2026-12-22)

Owner: put the main theme in, make the speakers move and the equalizer show the music, move the light with it a little
("not too harsh or flashing"), spotlights and lasers if they fit, fog on the floors indoors. Most important: **the music
comes from the club's speakers**, it doesn't just play everywhere.

Everything is described by `club` in the map file (`ClubDef` in `packages/shared/src/map.ts`): where the speakers, cones,
screens, spotlights and lasers are. The song that's playing drives all of it.

- **Music:** seven songs chosen by the server ([MUSIC_AFTERHOURS.md](MUSIC_AFTERHOURS.md)), out of the tower and the corner stacks. How it gets to every point of the map is baked, so
  it comes through the right doorway, duller and quieter round each corner, and from the spawn rooms you mostly hear the
  thump through the walls. How that works and what it measures: [ACOUSTICS.md](ACOUSTICS.md), "Club music".
- **One clock:** the songs and the lights follow the server's clock, so everyone hears and sees the same beat, and the first song starts
  with the match. The menu's music slider does nothing to it (owner), only the
  master volume does. With the sound off the lights still run.
- **What the lights follow** is worked out beforehand from the song's own layers (`python scripts/music-fx.py`: kick, bass, clap,
  how big the section is, ten equalizer bands, 50 times a second). Run it again when a song is rendered again.
- **Speaker cones** (96): pushed out by the kick, trembling with the bass. The small ones follow the claps.
- **Room light:** owner, on the first version: "light movement is too little and the pulsing is not noticeable". Now the rings and the
  light they throw swell with every kick, and a brighter stretch runs round the rings once every two bars, so the light also moves across the
  room. The bar follows more softly. The coloured ceilings never move, because they are callouts. Measured over the whole picture: about 2.4 times brighter on
  the kick than between kicks (before: 11 to 20 %), and at most 29 % of it swings by a tenth of full white within half a second. It is a swell (60 ms up,
  then a slow fall) 2.08 times a second, under the 3 a second where flashing becomes a risk. `prefers-reduced-motion` holds the lights still.
- **Lasers** run overhead only, pink like the room, and grow with the song. None crosses anyone's aim or looks like a tracer.
- **Spotlights:** four, each walking round its own quarter of the floor and pulsing with the kick.
- **Fog** (owner: "perfect", leave it alone) lies about knee deep, in the colour of the light where it is, thicker in the sunken dance floor, thinning out
  at the ways outside. It is worked out in the map's own shader, not drawn as see-through layers. Muzzle flashes light it.
- **Code:** `render/ClubShow.ts` (what moves), `render/ClubShader.ts` (fog, spot pools, moving light), `audio/ClubMusic.ts`. The light bake
  also writes `afterhours.beat.webp` (how much of the light on a surface moves), `afterhours.fog.webp` and `afterhours.night.webp` (below).
- In the map viewer, `mapview.song(84.5, 'main')` holds the show at a moment of a song for a picture.

## The blackout (2026-12-22)

![Main Room before, while the power is out and after the slam; below, the power cut in Blue, on the roof and on the terrace](../media/afterhours-blackout.jpg)

Near the end of a match the power goes: near dark for 5 to 8 seconds, then the ending song slams in. When it happens and what plays:
[MUSIC_AFTERHOURS.md](MUSIC_AFTERHOURS.md). Owner: near dark, and afterwards "darker, hits harder". On the first version: "It is perfect", but darker, not quite as dark as
the trenches, cooler (a neutral blue), more light outside from the city around it and a lot less inside.

- **Power out:** every light, laser, spotlight and screen of the club dies within an eighth of a second. What's left is the city's light: from the side, and from the clouds it
  lights up. It isn't guessed: the light bake runs once more with only that (`afterhours.night.webp`, 0.2 MB, written by `bake:maps`; `NIGHT_*` in
  bake-lightmap.ts), so it comes in through the real windows and doors. A room without any keeps a trace, so it isn't black.
- **How dark** (average brightness on the screen, 0 to 255): Main Room, bar and VIP about 7, halls 15, spawn rooms with their long windows 35, roof and terrace 47 to 57. Mudline's
  trenches are at 5. Up close you make people out, further off only shapes.
- **People, props, fog and your gun** follow by where they stand: `DARK_IN`, `DARK_OUT` in ClubShader.ts, with the open areas in the map file (`club.open`). Dead lamps and
  screens lose their colour. A muzzle flash is as bright as ever.
- **The blue:** the game takes the colour out of dark pixels (`DarkDesat.ts`). Not here, or the blackout would be grey.
- **After the slam:** the steady lights (halls, bar, VIP) come back at half, `AFTER`. The rings, spotlights and lasers come back at full and dip deeper between
  the kicks, `HARDER`, `PULSE_AFTER` in ClubShow.ts. Still 2 swells a second, no strobe.
- It costs nothing extra to draw: it's a number in the shader the walls already have.

## Gun Game (2026-12-22)

The map for [Gun Game](GAME_MODES.md#gun-game-owner-2026-12-22). No block was moved for it. It has 18 spawns of its own (`ffa` in the map
file) all over the club, the terrace and the roof, against walls and out of the long sightlines; `scripts/ffa-spawns.ts` picks them again if the blocks change.

## Spawn rooms (2026-12-22)

The spawns had no roof. Owner: roof both, dim white like the main room's first version, lockers, long windows onto the city with glass
in the middle. Each is now a long staff room with a white ceiling, dim panels, lockers along the inner wall and three long
windows in the back wall. The glass stops players and bullets. The roof between them and the club stays open to the sky.
Owner: "the lockers was a good touch".

## Dressing (2026-12-22)

Owner: likes the plain walls, the black blocks and where they stand, but the blocks on the floor need a model that belongs in the scene.
The black boxes with pink accents are fine as they are.

**The first try was rejected** ("I dont like this in the slightest"): detailed new wall surfaces, posters, pipes, and a road with a truck and
a car on what is a high-rise roof. Rules from that:

- **Walls and floors stay the plain panels.** "That level of detail was perfect." No fine textures.
- **Props look like Saffron's:** toon shaded, one plain shape in two or three flat colours, a few big parts and nothing small.
- **It has to make sense where it stands.** The club is on top of a tower, 34 m above the city. No roads, no cars.
- **Lights hang from something.** The big ceiling panels in Amber and Red sit in a black tray on four rods.

What stands where the grey boxes were, same places and sizes:

| Where | What |
|---|---|
| Main Room, Amber, Red | flight cases (owner: "I do like the instrument boxes") |
| Blue, Green | taped cardboard boxes |
| Roof outside | cooling units and the hut over the stairs |
| Spawn rooms | rows of lockers screen the ways out |
| Lobbies, Terrace Bar | two-tone counters, bottle crates (Kenney Pirate Kit) |
| Under the VIP, VIP | sofas. The seat is 45 cm high, so you can step onto it |
| Terrace, pools | planters, and palms from Saffron's kit. The trunk stops bullets, the leaves don't |

They are plain blocks built by small helpers in the map file (`flightCase`, `coolingUnit`, `counter`, `sofa`, …), so they get the baked light and
need no new draw calls. The plants are Kenney models in `props`.

## Pools (2026-12-22)

Owner: "I thought this would be a pool containing water. It can still be with the tree in the middle." Both sunken gardens on the terrace are now
pools: pale tiles, lights in the side, a stone edge, steps at both ends, the palm on its planter in the middle. The water is 0.9 m deep, so you
wade through it and your head stays out even when you crouch. It moves gently, and answers to bullets, feet and grenades. It doesn't slow you
down or stop a bullet. How the water works and how to put it on another map: [WATER.md](WATER.md).

## Third round of fixes (2026-12-22)

- **Tall walls at the corners** ("look off, don't make sense"): the four corner blocks were as high as the club, with a wall across the end of the roof. Now
  only two buildings stand up here: the club, and the low staff building across from it (4.7 m). The end wall on the west is gone, so the roof
  ends in the same railing as the terrace with the city behind it. Between roof and terrace stands a 3.5 m garden wall with a gate.
- **Stairs without texture:** the flights to the VIP, the pool steps and the edge of the dance floor have panels on tread and riser and a dark edge on
  every step (`step`, `lip` in the map file).
- **Spotlights** reach the floor. The beam runs into the ground and is as wide as the pool of light it lands in.
- **A dashed line** along the dance floor's edge, seen from low down, is gone (the fog was read just outside the floor's edge: `centroid` in Flashlights.ts).
- **Music falls off less.** It is loud everywhere now and louder again by the speakers. Figures in [ACOUSTICS.md](ACOUSTICS.md), "Club music".

## Next

A playtest with people.
