# Acoustics: baked sound maps (living document)

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

Owner, 2026-12-13: "precompute sound maps for each map such that inside a room the sound gets reverb, inside a tunnel
it's far louder, etc." Built in full: a baked sound map, reverb driven by it, a loudness boost in tight spaces, and
occlusion (walls and earth muffle sound). Your own footsteps, reloads and shots get your surroundings' reverb too.

## 1. The bake: `npm run bake:sound` (`scripts/bake-acoustics.ts`)

- **The grid.** A 3D grid of points, 1.5 m apart across and 1 m apart up, over each map. Tunnels under trenches get
  their own layers.
- **The rays.** From each point in free space, 96 rays go through the map's colliders (the ones the game collides
  with, including the hidden colliders under props).
- **What a point measures:**
  - **Cover:** how much of the sky overhead is blocked, weighted towards straight up.
  - **Walls:** how walled-in the point is at head height (hits within 15 m).
  - **Size:** the mean distance to what the rays hit.
  - **Hardness** of the hit surfaces:

    | Hardness | Surfaces |
    |---|---|
    | 0.8–0.95 | concrete, stone, tile, metal, plaster, brick |
    | 0.4–0.5 | wood, crates, props |
    | 0.1–0.15 | mud, sand, sandbags |
- **Stored per point** (4 bytes):
  - **`wet`:** reverb send. It's mostly the enclosure, scaled by hardness.
  - **`decay`:** about RT60. It grows with size and hardness and is capped at 2.5 s.
  - **`boost`:** dB. Tight, enclosed spaces are louder, up to +4 dB.
  - **`hard`.**
- **Points inside solid geometry** take their neighbours' values, so the client can interpolate anywhere.
- **Output:** `public/maps/<id>.sound.json` (grid header + geometry signature) and `<id>.sound.bin`. There's one per
  map, because geometry doesn't change with time of day or weather. A map whose geometry changes without a rebake is
  detected by its signature, and the client falls back to open air.
- **Size and time:** Saffron is 190 KB and bakes in about 3 s. Mudline is 250 KB and about 5 s.

**Measured** (listener at eye height):

| Spot | wet | decay | boost |
|---|---|---|---|
| Mudline no-man's-land | 0.05 | 0.31 s | 0 dB |
| Mudline open trench | 0.09 | 0.34 s | +0.1 |
| Mudline covered trench | 0.41 | 0.42 s | +3.1 |
| Mudline tunnel / cross tunnel | 0.45 | 0.45–0.49 s | +3.3 |
| Mudline bunker (concrete) | 0.84 | 0.89 s | +3.0 |
| Saffron open plaza / yard | 0.18–0.21 | ~0.6 s | ~0 |
| Saffron bazaar (cloth roof) | 0.44 | 1.0 s | +0.8 |
| Saffron workshop hall / upper room | 0.69–0.73 | 1.1–1.3 s | +1.9–2.4 |

**Enclosure** is 0.8 × cover + 0.3 × walls. The first version counted every ray that hit, which made a walled plaza
sound like a room. Weighting overhead cover fixed that: a plaza now gets a short slap off its walls, not hall reverb.

## 2. Playback (`audio/Sfx.ts`, `audio/Acoustics.ts`)

- **Three reverbs, generated at load.** Convolution reverbs with impulse responses made in code (no audio files): a
  few early reflections, then a noise tail that loses its highs as it decays. Decays are 0.45 s, 1.0 s and 1.9 s.
  A sound feeds the two nearest to its decay.
- **Sounds where you are** go through a "near" bus: your steps, reloads, jumps, your own shots and thunder. Its reverb
  sends and its loudness boost follow the sound map at the camera, eased over about 0.2 s. They update only when the
  value changes noticeably.
- **Sounds elsewhere** (other players' shots, grenades, fire) blend the source's environment (55 %) with the
  listener's (45 %):
  - A shot fired in a tunnel booms even if you're outside it.
  - It's louder (the boost) only if you're in a tight space too.
  - The farther away a sound is, the bigger the share of reverb in what you hear.
- **Interface sounds stay dry:** hit markers, kill stingers and chat blips.
- **Occlusion** (`Game.soundWall`, since 2026-12-23). How much of the map is between you and the sound, 0 to 1, by the better of two ways:
  - **Straight through:** a thin wall (0.4 m) is 0.5, and 8 m from the first wall to the last is 1.
  - **Round the edge:** if stepping 0.5 to 6 m along the walls, or up, at one end or at both would clear the view: 0.12 to 0.85, by how far.

  At 1 the sound loses 7 dB and everything over 750 Hz (1200 where a club's music plays) and gets a little more reverb. A thin wall is half of
  that: 3.5 dB and 3 kHz. It used to be one ray, yes or no, so a shot went dull at a stroke when the shooter passed a door frame, a post dulled it as
  much as a building, and in the club it was gone (see Club music).

**Cost:**
- **CPU:** three convolvers running all the time; the longest impulse is about 2.4 s. That's a small share of one core
  on the M4 Air, not yet measured on the machine itself.
- **Per sound:** a few audio nodes, and one ray (1 µs) if you can see where it comes from. If not, about 75 rays: 0.02 ms on Mudline, 0.1 ms on
  Saffron and Afterhours (on the owner's PC).
- **GPU:** nothing.

## Mix levels (measured, 2026-12-13)

Owner: "footsteps sound louder than gunshots". The levels were measured on the master bus (an analyser in the page,
average of 2–3 triggers, RMS over 300 ms) and levelled per sound:

| Sound | RMS (dB) |
|---|---|
| Longbow, Sparrow | −20, −22 |
| Breacher, Auto-12, Hand Cannon | −22 |
| KV-47, R4, BX, Whisper, Sixer | −24 |
| Buzz-5, Hornet, Service, G-18 | −26 |
| Footsteps, walking (all surfaces) | −39 to −40 (≈15–17 dB under a rifle; running +2.6 dB; rain halves them) |

- **Gun levels.** `LEVEL` in `scripts/gun-shots.py`. When the shots became recordings (2026-12-23) every gun kept the loudness it had; what the owner changed after that is under Gunshots.
- **Footsteps.** The per-surface `gain` in `STEP_SOUNDS` evens out the recordings. Wood was 5 dB hotter than concrete.
- **Limiter.** It now starts at −3 dB with ratio 12. It used to start at −8 dB, which squashed loud shots back down.
- **What bypasses the sound map, deliberately:** interface sounds, the flashbang ring, the rain beds (they have their
  own cover mix) and the thunder rumble. Everything else goes through it: your steps, landings, reloads and shots via
  the near bus, and everyone else's sounds via `spatial()`.

## Footstep reverb (2026-12-13)

Owner: "can't tell the reverb on footsteps". Steps sit about 16 dB under a shot, so at the normal send their echo
fell below hearing. Two changes:
- **A foley bus.** Your footsteps and landings go through their own bus, which sends `FOLEY_SEND` (×6 after owner feedback, was ×9; capped at 4
  per reverb) times more into the room than other sounds. It also carries the full tight-space loudness boost.
- **Fully enclosed spaces ring longer.** The bake adds `enc³ × 0.45 s` of decay, giving the flutter between close
  walls. The tunnel decay went from 0.48 s to 0.94 s, the covered trench to 0.82 s, the bunker to 1.33 s.

Measured: a footstep's direct sound versus its tail 80–900 ms later.

| Spot | Direct | Tail |
|---|---|---|
| Open field | −36 dB | −66 dB (none) |
| Open trench | −35 dB | −65 dB (none) |
| Tunnel | −30 dB | −46 dB (clearly audible) |
| Bunker | −31 dB | −42 dB (big room) |

## Indoors vs outdoors (2026-12-13, second pass)

Owner: "narrow alleys of Saffron are getting reverb". The enclosure counted any ray above ~17° that hit something,
and tall alley walls caught most of those. The new rule:
- **Indoors** is decided by the **zenith cone only**: rays within ~37° of vertical, 160 rays per point, about 16 of them
  in the cone.
- **Room reverb** ramps in (smoothstep) between 60 % and 92 % of that cone being covered.
- **Outdoors**, walls at head height only add a quiet slap (send ≤ 0.08, decay ≤ 0.42 s).

Results:

| Place | wet |
|---|---|
| Saffron alleys, street, yards, canal | 0.07–0.10 |
| Mudline open trench | 0.06 |
| Farmhouse ruin (no roof) | 0.08 |
| Tunnels and covered trench | 0.39–0.44 (unchanged) |
| Bunker | 0.83 |
| Workshops | 0.68–0.72 |
| Under the canal bridge (it is covered) | 0.71 |

## Footsteps vs other players' shots (2026-12-13, third pass)

Owner: "footsteps are overpowering again with reverb; I can't hear other people's gunshots over them".
- **Footsteps.** `STEP_GAIN` 0.4 (−8 dB, landings too). The foley reverb send went from ×6 to ×4, and steps get half
  the tight-space boost.
- **Other players' shots carry further.** The panner's `refDistance` went from 6 to 10 and `rolloffFactor` from 0.9
  to 0.8.

Measured RMS:

| Sound | RMS |
|---|---|
| Your walking step | −49 dB |
| Your running step | −46 dB |
| Someone's KV-47 at 15 m | −33 dB |
| Someone's KV-47 at 30 m | −38 dB |
| Someone's Service pistol at 15 m | −34 dB |

Other players' gunfire now sits 10–15 dB over your own steps out to 30 m.

## The Longbow is a cannon (2026-12-13)

Owner: "the AWP should have a distinctly loud bang; people should hear it and be scared of getting one-tapped", and "a big boom and then
a wind down". A long reverb tail, separate echoes, and tones sliding down ("sounds like a tin / aluminium sheet getting banged") were tried and
rejected.

Since 2026-12-23 it's recordings (`longbow()` in `scripts/gun-shots.py`). Owner, of the first one: "It needs a louder bang and a rumble / Real make everyone
fear it, a distinct sound of death". Three layers:

1. **The crack:** a .50 up close, bright and short.
2. **The blow:** a Blaser hunting rifle slowed to 0.6×, driven hard, for the first 0.1 s.
3. **The rumble:** the same rifle at 0.34×, going over into one in a forest, for three seconds. The lows last longest, the highs are gone first. It has to
   stay well under the bang (`RUMBLE`): as loud as it, the shot lost its punch.

It also carries: half the air muffling at range, and it only starts to fade 18 m away, not 10 (`CANNON` in `audio/Sfx.ts`).

| Loudest 0.4 s on the master bus | 6 m away | 40 m away |
|---|---|---|
| KV-47 | −26 dB | −37 dB |
| Longbow | **−12 dB** (was −16) | **−18 dB** (was −24) |

## Club music (2026-12-22)

Owner, for Afterhours: "sound should feel like its coming from the club's speakers, and not just playing throughout the club
statically".

**The bake** (`npm run bake:music`, `scripts/bake-music.ts` → `/maps/<id>.music.json` + `.bin`, 149 KB). From each speaker the sound spreads through the
open air of a half-metre grid, the shortest way round corners and through doors. A point on the map then knows, for the
speakers of the west side and of the east side: how loud (14 dB per ten times the distance, 3.2 dB per 90° of corner), how
dull (each 90° leaves 42 % of the treble cutoff) and **from which direction it arrives**: the speaker if you can see it, else
the doorway it came in by. The bass has a level of its own, because it also goes straight through walls (6.5 dB each).

**Which song** is the server's choice, the same for everyone: warmup, match songs, blackout, ending. [MUSIC_AFTERHOURS.md](MUSIC_AFTERHOURS.md).

**Playback** (`audio/ClubMusic.ts`). A song is a mono loop, split at 95 Hz; two play at once while one goes over into the next. The bass has no direction. The rest plays from two HRTF sources
that sit 6 m from your head in the baked directions, so turning round moves the music, plus a little of the room's reverb.
12 lookups a second, up to 8 short rays each (grid points behind a wall don't count). It follows the server's clock (within about 14 ms between players).

**Loudness** (owner: right next to the speakers "even regular fire is barely audible", and at spawn suppressed fire preferably isn't). Turning the
music up can't do that alone: a rifle is close to the top of what a speaker can play. So the music is as loud as it gets without clipping, and near the speakers it also **covers** other sounds, the way your ears do it in a real club. `ClubMusic.noiseAt(x, y, z)` says how
much, from 0 (spawns, terrace) through 0.8 (the rest of the Main Room) to 1 (by the tower):

- Other people's shots and steps lose up to 21 dB (`DROWNED` in Sfx.ts) and their treble, by the cube of it, so it bites only close to the speakers.
  It grows with distance (`covered()`): 2 m away only a quarter to a half of it counts, from 16 m all of it. By the tower it makes little difference.
- Suppressed shots lose up to 45 dB (`DROWNED_SUPPRESSED`), and it counts where the **shooter** stands too. That's why a suppressor fired in the club
  doesn't reach the spawns. Up close less of it counts, and past 22 m a suppressed shot fades out (it used to stop dead at 35).
- Your own gun loses 8 dB at most (suppressed 18) and always stays clear. Explosions get 40 % of it.
- A loud shot nearby pushes the music down for a moment, but not by the speakers. Suppressed shots never do.

While the power is out (blackout) the music covers nothing, so everything is heard.

The menu's music slider doesn't touch it (owner), the master volume does.

**Falloff** (owner, next round: "sound falloff is too steep, it's fine if it's loud everywhere, and louder at the centre"). Two things: `SPREAD` flattens
the baked levels a little, and the whole club goes through one compressor (`PRESS`), as in a real one. It lifts everything and holds the peaks, so the
far rooms come up the most and the middle gets louder without clipping. From the tower to the spawn rooms it used to fall 15 dB, now 8.

**Measured** in the game (master bus, default volumes, RMS in a loud part, before → now):

| By the tower | Rest of the Main Room | Bar | Blue | Terrace | Spawn rooms |
|---|---|---|---|---|---|
| −16 → **−15 dB** | −21 → **−16** | −26 → **−18** | −28 → **−20** | −30 → **−21** | −32 → **−23** |

**Through walls** (owner, 2026-12-23: "guns right outside the wall next to me r inaudible / While steep falloff is expected becuz of the blasting music, it
shouldnt just cut off abruptly at a boundaru"). The maps were right; how they were used wasn't. A wall was all or nothing and left only a shot's lows, the music's covering took
the same off a gun at 2 m as at 40, and the two filters multiplied: what was left (under 350 Hz) lay exactly under the song's bass. Now the wall counts by
how much of it there is (Occlusion, above), what's near you gets through, the music never cuts a shot below 900 Hz by itself, and walls let more through there than on other maps.

How far a rifle shot stands out of the music in its best band (under 0 you don't hear it, over 6 it is clear), before → now:

| You are | The shot | Rifle |
|---|---|---|
| Main Room, by the north wall | 2 m, same room | 24 → **31 dB** |
| | 2 m, behind that wall | −4 → **24** |
| | 12 m, outside the building | −7 → **11** |
| | 24 m, at the far edge of the roof | −11 → **2** |
| Main Room, by the west wall | 6 m, behind 4 m of solid wall | −12 → **11** |
| | 20 m, outside on the terrace | −20 → **−9** |
| Front lobby | 5 m, in the Main Room | 7 → **36** |
| Terrace, by the club | 7 m, in the hall behind the wall | 10 → **17** |
| By the tower | 6 m, in the open | 2 → **5** |

Nine places, a rifle fired from every metre of the map: from clear to silent within one metre in 364 places before, in 27 now.
(`scripts/hands/club-heard.js` measures it, `club-heard.py` draws it.)
A suppressed rifle in the Main Room is still lost beyond 3 m or so, and never heard from the terrace.

**Knobs:** `LEVEL`, `BASS`, `SPREAD` (how much louder the speakers are than the far rooms), `PRESS` (the compressor), `COVERS_NOTHING` / `COVERS_ALL`, each song's `gain` in clubset.ts (`PRESS` gives about half of a cut back), `SPLIT` and `ROOM` at the top of
ClubMusic.ts, `DROWNED`, `DROWNED_SUPPRESSED`, `MUSIC_CUT` and `WALL_CUT_CLUB` in Sfx.ts, the losses at the top of bake-music.ts.

## Hands on guns (2026-12-23)

Owner: no "amethyst like sounds" on anything, "maybe some synthetic gun reload etc sound effects that give gun reload asmr vibe". What rang
like glass was one recording under every reload: Kenney's light metal clinks, single tones at 3 to 6 kHz that sing for a quarter of a second.
They're gone from everything that isn't a footstep.

- **What they are now:** real mechanisms, close to the microphone (CC0 recordings, `assets-src/audio/guns`, sources in its License.txt), with a made-up
  low knock right under the part that hits, which small microphones lose. Anything that rings is pressed down: the takes die in 5 to 65 ms.
- **`python scripts/gun-foley.py`** makes them all into one file (`public/audio/guns.mp3`, 1.3 MB) and the list of what is where (`audio/gunTakes.ts`).
  `audio/GunFoley.ts` says which gun uses which set, at what pitch.
- **On time:** a magazine is heard sliding up before it seats, so a take can start before its hit; moves announce their sounds 0.3 s ahead and the hit
  lands on the frame the animation has it. A move that's cut short takes its sounds with it.
- **Under each shot** the gun's own action works, by itself: those takes are left as they were recorded, ring and all (`cycle()`), because that's how they were in
  the sample the owner loved.
- **Also from the new bank:** hit, headshot and kill, the knife in somebody and on a wall, swings, an empty trigger, the grenade pin, screwing on
  attachments. The streak notes are an octave lower.

Measured on the master bus, music off, 2026-12-23 (loudest 40 ms, so not to be compared with the 300 ms table above):

| Sound | dB |
|---|---|
| Shots: Longbow / Sixer, shotguns / rifles, Hand Cannon, Sparrow / SMGs, pistols | −5 / −11 to −12 / −13 to −15 / −14 to −18 |
| Kill / headshot / hit | −13 / −16 / −19 |
| Reloads, bolts, slaps | −19 to −30 |
| Knife: swing / in somebody / on a wall | −20 to −25 / −15 to −17 / −19 |
| A step, running | −36 |

## Gunshots (2026-12-23)

Owner, of the synthesised shots: "still arent very asmr-y / feel very toony". Of a KV-47 made from a real one: "I love them, you can put them in the game for all guns
(ofc they get their own version. some can share audio if needed / close enough)".

`python scripts/gun-shots.py` makes all of them into `public/audio/shots.mp3` (2.2 MB, 103 takes, stereo) and the list `audio/shotTakes.ts`; `audio/GunShots.ts` plays them,
3 to 6 takes per gun and never the same one twice in a row. **The KV-47 is the sample the owner approved.** The others go through the same steps:

1. **Cut** 1.5 ms before the bang. Where there are few good bangs, some takes run 3 to 6 % faster or slower.
2. **Colour:** towards the KV-47's (recordings differ by 20 dB in places), each gun with its own lean: the shotguns and the Hand Cannon low, the
   Hornet, G-18 and Twins high, the BX hollow, the Whisper soft.
3. **Body:** what comes right behind the bang is pulled up to it.
4. **Short:** then it goes quickly, the lows first, so that full auto stays clean.

Nothing is made up: no tones and no noise. A suppressed shot is one real suppressed rifle, at a speed of its own for each gun, over that gun's own bang, dull and short.

| Gun | Recording | Gun | Recording |
|---|---|---|---|
| KV-47 | Saiga in the AK's calibre | Buzz-5, Twins | 9 mm pistol, very close (the Twins a little faster) |
| R4 | AR-15 | Hornet | PS90 |
| BX | SCAR-H, indoors | Service | 9 mm pistol, at a range |
| Longbow | .50 BMG + Blaser R8 + 6.5x55 | G-18 | another 9 mm pistol |
| Sparrow | 6.5x55 rifle in a forest | Whisper | .38 revolver |
| Breacher | 20 gauge, slowed down | Hand Cannon | Desert Eagle .50 |
| Auto-12 | 12 gauge, four quick shots | Sixer | revolver by a concrete wall |
| Machine guns (Zombies) | belt-fed machine gun + 25 mm autocannon | Helicopter's gun | .50 machine gun + 25 mm autocannon |

**The big machine guns** (owner, 2026-12-23: "Machine gun and helicopter deserves its heavy ammo fire"; they were the KV-47 before). `heavy()` in the script: a real round for the
bang, an autocannon's under it for the weight, and the end of a real .50 burst rolling away behind. `HEAVY` in `GunShots.ts`: each round lets the roll of the one before go, so
a burst stays clean and only its last round rolls out over the field; rounds that arrive unevenly over the network are put back on the gun's beat. They carry further than rifles
(`CARRIES` in `Sfx.ts`). Measured in a private room: the machine gun you're on is 4 dB over your own KV-47 (−14.6 against −18.7), the helicopter's 11 dB over what it was at 23 m
(−20 against −31), about as loud as its rotor. The rotor itself is still synthesised. **The owner hasn't heard them yet.**

**Whose they are:** CREDITS.md and `assets-src/audio/shots/License.txt`. All CC0, read on each one's own page (owner: "ensure that we attribute their work and make sure it is
licensed to allow our use"). Before adding one: read its page, not the search result; skip mixes of unnamed sounds and anything derived from somebody else's; add
it to both files and to `public/audio/License.txt`.

**Levels:** as loud as the synthesised ones were, alone and on full auto (within 0.7 dB for ten shots in a row), except what the owner changed after
hearing them all ("Yep this is good"):

- **Longbow** about 5 dB louder, see above.
- **Sparrow** 3 dB quieter ("a little quieter").
- **Sixer** 2 dB over the Hand Cannon ("Revolver should be louder than DE"). It was 1 under.
- **Suppressed:** one loudness for all of them (`SOFT`), within 1 dB in the game with the gun's own action on top.

**Cost:** 30 MB unpacked, and 15 for a one-channel copy that other players' shots use. Theirs also fade out after 0.6 s: with both, eight players on full auto cost
the audio thread what they did before (mixed down as they play, a quarter more; at full length, 40 % more). A match waits for the sounds (`Sfx.gunsReady`).

## A ship in a storm (Meridian, 2026-12-24)

Goal: with your eyes shut you know that you are on a ship in a storm, and hear a giant coming, hitting, and what it moves. **The owner hasn't heard any of it yet.**



**Real recordings only** (`python scripts/ship-sounds.py`, 32 of them, all CC0, whose: CREDITS.md), one file for this map alone (`public/audio/ship.mp3`, 1.9 MB). What is big is a real thing slowed
down: a wave on a sea wall at half speed is a wave twice the size. Whatever would sing or hiss is slowed or filtered until it groans.

**The sea plays them** (`audio/ShipSound.ts`). There are no timers. Everything is worked out from the sea's clock, so it fits what you see and works the same online later:

- **`audio/shipScore.ts`** looks 2.2 s ahead for waves that come over the port rail (five places) and for the bow going in: when, where, how hard. A giant is simply the biggest, so
  no two sound alike. Which takes play depends on the giant's number, so everyone hears the same one.
- **Beds:** the sea on both sides, as loud as it stands high beside you at that moment; wind, hardest on top of a wave; the mast; the hull from inside; rain on a container's roof; the hum of the control
  room; water running to the side she leans to. Each is a long loop, two copies at different speeds where it's all round you.
- **A giant:** the horn 10 s before its crest, always the same blast. A roar at the crest's real place, which comes at 18 m/s from ahead to port. The blow at the rail.
  Then **the lighter you are, the quieter it gets** (17 dB in a giant, 5 dB in any other wave), until the bow slams.
- **Cargo:** the four nearest of those that do the same thing are heard groaning, breaking loose and bumping home; the five nearest that move have a voice that slides along with them.
- **Other people's shots come first:** a shot within 30 m takes 6 dB off all of it for a moment (`duck`).

**Walls that move.** The bake (`npm run bake:sound -- meridian`) knows only what stands still. Cargo is put in afterwards (`audio/shipCargo.ts`): the bake also measures a lane between containers, and an open
container with its doors free and shut off (`cargo` in `meridian.sound.json`; nothing in it depends on where a container stands). The game blends these in by where everything is right now, by degrees at
every door. Walls between you and a sound are looked up with rays against the real boxes, for a sliding container again and again while it moves.

| | wet | decay | boost |
|---|---|---|---|
| Lane | 0.11 | 0.41 s | 0 dB |
| Container, doors free | 0.63 | 0.88 s | +3.0 |
| Container, doors shut off | 0.73 | 0.92 s | +3.4 |

**Measured** in the running game (`node scripts/ship-listen.mjs <dir> all 91.5 31`, then `ship-listen.py`; dB RMS on the master bus, rain included, no thunder; giant at 105.9 s):

| | Calm | Horn | Just before it hits | The blow (0.3 s) | The drop | Bow slam (0.3 s) |
|---|---|---|---|---|---|---|
| Port deck | -38 | -29 | -26 | **-15** | -35 | -21 |
| Starboard deck | -40 | -33 | -29 | -19 | -36 | -22 |
| Maze, in a lane | -40 | -31 | -28 | -20 | -33 | -23 |
| Maze, in a container | -40 | -31 | -25 | -18 | -32 | -23 |
| Helipad | -38 | -30 | -29 | -18 | -37 | -18 |
| Control room | -39 | -31 | -35 | -21 | -39 | -25 |
| Hall below it | -40 | -32 | -37 | -21 | -40 | -25 |

(Rain alone is -41, a KV-47 15 m away about -29 to -33, a Longbow 6 m away -12.)

**Can you still hear a shot?** A KV-47 15 m away against all of it, in its best band (over 6 dB is clear): on the open decks 20 to 30 dB, and still 6 or more in the second the giant hits. In a lane with
containers in between, 10 to 30, and 2 to 7 for the four seconds round the blow.

**Checks:** `npx tsx scripts/meridian-sound.ts` (every giant breaks and slams when it should, every container is heard when it really goes and stops, and nothing about a place jumps when a wall slides by or
you walk through a door). Run it after changing the sea or the maze.

**Cost** (on the owner's PC): under 0.1 ms in most frames, 99 % under 0.4 ms, 3 ms at worst. Audio thread, rendered offline: 1 to 2 % of a core in a calm sea, 5 % in a giant (four players on full auto: 4 %).
Memory 45 MB. Not measured on the M4 Air.

**Knobs:** `LOUD`, `HUSH`, `HORN` at the top of `ShipSound.ts`; the cuts in `ship-sounds.py`.

## Thunder (Meridian, 2026-12-24)

Of the bolts you see (WEATHER.md, "Bolts"); Mudline keeps its synthesised one. Eleven recordings, all CC0 (CREDITS.md), one file for maps with bolts (`public/audio/thunder.mp3`, 0.9 MB, 22 MB
unpacked; `python scripts/thunder.py`). **The owner hasn't heard it yet.**

- **As late as it is far** (343 m/s). A near one tears for a moment before the blow, and what comes after is turned down so that it's out of the way after 3 s. The thin crackle on top is taken down: it sounds like a
  broken speaker. The air takes more off the top the further it comes.
- **One in the clouds never cracks.** It is as far off as the clouds are high, at least (700 m), and rolls.
- **It comes from its side**, goes through the reverb of the place you're in, and gets dull behind walls and containers like everything else (`Game.soundWall`), looked up again every 0.15 s while it rolls: walk
  through a door and you hear it.
- **Shots come first:** one within 30 m takes 6 dB off it for a moment, as with the ship.

| dB RMS on the master bus (0.3 s) | |
|---|---|
| Near (430 to 500 m), on deck | -17 (a giant's blow: -15) |
| 640 m | -23 |
| 1 to 1.5 km | -24 to -29 |
| Calm sea and rain | -38 |

**Can you still hear a shot?** A KV-47 15 m away against two cracks at once: over 1 kHz the shot is always louder. Under 300 Hz the thunder is, for 3 s.

Record it: `node scripts/ship-listen.mjs <dir> port 60 65 --thunder [--only rest]`.

## Skeletons (Survive on the ship, 2026-12-24)

Goal: with your eyes shut you know who is coming, from where and how near. They have no flesh, so nobody moans: it's bone, cloth, leather, iron and wood. Mudline's dead sound as they did.

**What the owner said** of the first set (2026-12-24): "I like the sounds overall, some are very cliche minecraft skeleton vibes. Just need to make them scarier a little somehow and less annoying when there's a dozen of
them." Approved, and the same to the sample since: the hook on the rail, landing on the deck, boot, peg leg, cutlass, coat, everything of the topman, jaws, the blade, falling apart. Made again: a bare foot, the cutthroat's
run, the hand on the rail, bullets into bone and skull. **They haven't heard the new ones and the other kinds yet.** So:

- **Nothing clicks or rattles like sticks.** Weight, creaking old wood for joints, deep cracks. A step on bare bones ends at 1.5 kHz.
- **Seldom beats often.** Silence before a blow does more than another sound.

**Real recordings only** (`python scripts/bone-sounds.py`, 39 of them, all CC0, whose: CREDITS.md), one file for this mode alone (`public/audio/bones.mp3`, 2.1 MB, 53 MB unpacked). What is made with the first
`rng` in the script is approved: don't change what is drawn from it.

| Who | What gives him away |
|---|---|
| Deckhand | a dull knock of bone on steel, a boot or a peg leg, whatever is on his model, each foot when it comes down; now and then a joint that creaks; a cutlass that drags |
| Cutthroat | hard heels, his coat. Heard from about 18 m in the storm, that is two to three seconds before he's there. His teeth chatter once when he sees you |
| Topman | an iron hook on the container over your head, tick, tick, tick. Then nothing: while his hooks are still he makes no sound at all. Then he lets go, lands, strikes |
| Powder monkey | dry powder thrown from side to side in his keg at every step. A real fuse that goes with him, louder and louder |
| Boarder | something in him is drawn tight, his teeth shut, and at that moment he leaps |
| Gunner | the deck gives under every step. A chain runs up before he charges. His anchor lands, and he drags it up again |
| Coming aboard | iron biting on the rail, or fingers that close on it and scrape, then all his bones on the deck. In a container: a joint creaks, fists on the doors, faster and faster, the doors give. A hatch: the lid scrapes and falls open |
| Hit, and he stands | a lighter crack, and he strains against it and holds. Into the skull: short, hollow, and his teeth shut |
| Killed | one deep crack, a skull splits open; then he falls apart, one sound for all of it. What he carried comes down by itself: a cutlass, an anchor, a keg |
| Under the cargo, in the water | crushed. Bones that lie about slide over the deck: hardly heard when she rolls, loud when a giant drops her. A skull that rolls off a step, a heap that cargo pushes: piece by piece (`Remains.on`, from 1.3 s after his death on) |
| Seldom | air through a ribcage, close behind you. A laugh without a throat (at most every minute or two). When a whole crew comes over the rail, sometimes one calls, far out |

**A dozen of them for an hour** (`audio/BoneSounds.ts`). Six hold a `Seat`, a place in the world that moves with him. Who gets one: near before far, times how dangerous he is; a topman within 13 m over you comes before
anybody. **Only the first three are heard walking.** The others together are one low, dark bed from where most of them are. Jaws, creaks, blades and breath are rationed for the whole crowd (`EVERY`), blows and hits capped
(`MOST`). When one within 6 m is about to strike, everybody else is silent until it lands (`HUSH`, at most every 5 s). A minute on deck with twelve, one shot every three seconds:

| Sounds a minute | first set | now |
|---|---|---|
| All | 507 | 278 |
| Bare feet | 138 | 42 |
| Topman's hooks | 138 | 63 |
| Teeth and jaws | 50 | 8 |
| Creaks, breath | | 15, 4 |

**In time with what you see:** the models say when a foot comes down (`stride`), when a blade arrives (`blow`), when a jaw shuts (`jaw`). In the running game the foot you hear is 2 to 3 cm over the deck when its sound begins.
While nobody looks at one, he is drawn only now and then, and his feet go by themselves.

**Walls, containers, rooms** are the ones of everything else here: rays against what stands there now, the reverb of the place, looked up for one seat a frame. The first three seats tell above from below and front from back
(HRTF); topmen and runners sit there.

**Measured** in the running game (`node scripts/bones-listen.mjs <dir> all [--dry]`, then `bones-listen.py`; loudest 0.3 s on the master bus, dB RMS):

| | |
|---|---|
| Storm and calm sea | -38 |
| A deckhand's step, 2 to 9 m | -32 to -40 |
| Cutthroat, 18 m / 10 m / past you | -36 / -33 / -27 |
| Topman's hooks, 4 m over you / he lands beside you | -29 / -26 |
| Hook on the rail, 3 to 6 m | -26 to -30 |
| Fists in a container, its doors, 7 m | -22 |
| Gunner, 14 m / beside you | -32 / -21 |
| Falling apart, 5 to 9 m | -24 to -29 |
| Your own rifle (KV-47) | -15 |

**Cost** (on the owner's PC, wave 7): script under 0.1 ms in most frames, 99 % under 0.9 ms, 6 ms at worst. Audio thread, rendered offline with the first set: 2 % of a core for thirty or a hundred of them, 4 % with three falling apart every second (two other
people on full auto: 2.5 %). Not measured on the M4 Air.

**A film of the real game with its sound:** `node scripts/bones-clip.mjs <out.webm> --wave 4 --at "13,0.1,30,160"` (own dev server; somebody who looks round and shoots).

**Knobs:** `LOUD`, `CARRIES`, `DANGER`, `MOST`, `EVERY`, `HUSH` at the top of `BoneSounds.ts`; the cuts in `bone-sounds.py`.

## Dead Water: the kraken, the silence, the things on board (2026-12-25)

**Built in one night, the owner hasn't heard any of it yet.** Real recordings only (`python scripts/kraken-sounds.py`, 35 of them and a few of the skeletons', all CC0, whose: CREDITS.md), one file for the campaign alone
(`public/audio/kraken.mp3`, 2.6 MB, 66 MB unpacked).

**The kraken is huge, low, old and wet, and no dinosaur.** It never roars. What it has for a voice are animals that groan, slowed three to five times (a camel, a cow, horses' breath), ice that breaks over a whole lake, and
bending steel. Its body is wet leather, dough, cabbages, melons and suction cups. Every groan keeps something between 120 and 400 Hz, so that it is there on a laptop's speakers.

| | What you hear |
|---|---|
| **The silence** | wind, rain and waves go with the sea (`Sea.calmAt`). She creaks, longer waits between; water at her side; one drop. As soon as it is flat something goes along under the hull, from the stern to the bow |
| The pirates kneel | one joint after the other, a knee on steel, then nothing |
| An arm comes, grips | water that is lifted and runs off. Wet weight on the rail, steel that gives, one sucker after the other. While it holds on, she is squeezed, every 4 s harder (`Arm.squeezes`) |
| **Before a slam** | water runs down on you, less and less, and a groan goes up. It ends on the blow: `KrakenDeck.at` is known 4 s ahead |
| A shot | into an open welt: it bursts. Into its hide: a dull slap. So your ears know what counts |
| It lets go, it is torn | suckers tearing off, she springs back, it slides into the sea. A long wet rip, and the only cry of pain an arm has |
| The head | the sea before the bow stands up and runs off it. From then on it breathes, every 7 s, every 5 in the last pull |
| Its eyes, a frag in its mouth | the only time it loses its calm: short, and downwards. It goes off inside it, and it shuts |
| It takes somebody, it goes | a whip of wet weight, then the call. At the end a groan that sinks for 11 s, water closing over it, bubbles |
| **Her hull while she is held** | `Sea.holdAt`: a groan all round you, lower the steeper it gets, single plates more and more often, crates that go whenever she is deeper than before |
| The things on board | `render/ship/Heard.ts`: each class says what happens, `audio/KrakenThings.ts` has the table |
| The helicopter | a real starter, turbine and rotor. How fast she turns (`Engine.turning`) is how fast they play |
| The Captain | his steps make the deck give, his chain comes after him. Shots ring on his door; when it comes up, steel groans: that is the moment |

**How it hangs together:** `KrakenEar` (one per map, made with it) has `KrakenBank` (the file, one take, a loop that moves), `KrakenThings` and `KrakenSounds`. Game calls `ear.update` each frame, `ear.state(k, body)` when the
server says something, `ear.hit(m)` for a shot. Everything follows from the sea's clock; whoever joins late hears what is going on now and nothing that is over. `ShipSound` takes the storm away by itself.

**Measured** in the running game (`node scripts/kraken-listen.mjs <dir> [scene]`: a whole fight in 110 s without a server; then `bones-listen.py`; loudest 0.3 s on the master bus, dB RMS, on the pad):

| | |
|---|---|
| Storm / the silence | -38 / -55 to -60 |
| Under the hull | -26 |
| An arm grips / the slam, 10 m | -21 / -13 |
| A welt, its hide | -20, -23 |
| The head, its breath, its call | -24, -25, -22 |
| Your own rifle | -15 |
| The engine at full speed, 8 m | -24 |

**Knobs:** `LOUD` in `KrakenSounds.ts`, the table `ONCE` in `KrakenThings.ts`, the cuts in `kraken-sounds.py`.

## Tuning knobs

- **Bake** (`scripts/bake-acoustics.ts`): the `HARD` table, the enclosure weights (0.8 cover, 0.3 walls), and the
  `wet`, `decay` and `boost` formulas. Rebake after changing them (`npm run bake:sound`).
- **Playback** (`audio/Sfx.ts`):
  - `REVERB_GAIN` (overall level) and `REVERB_DECAYS`.
  - The source/listener blend (55/45).
  - Occlusion: `WALL_LOSS`, `WALL_CUT`, `WALL_CUT_CLUB`; what counts as how much of a wall: `ROUND_EDGE`, `TWO_EDGES` in Game.ts.
  - Near-bus boost: ×0.8.

## Open

- Owner listening test on both maps.
- Rain (WEATHER.md) has its own cover mix and doesn't use the sound map.
- Other players' footsteps don't exist yet. When they do, they should use `spatial()` like shots, so they get reverb
  and occlusion for free.
