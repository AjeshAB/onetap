# Afterhours: the match music

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

**Wired in on 2026-12-22.** The songs come from the music session, playing them from the map session. The server's DJ picks what
plays (`packages/shared/src/clubset.ts`), clients play it from the club's speakers (`audio/ClubMusic.ts`, [ACOUSTICS.md](ACOUSTICS.md),
"Club music") and light it (`render/ClubShow.ts`, [MAP_AFTERHOURS.md](MAP_AFTERHOURS.md)). Owner, after playing it: "It is perfect".

## The files

All in `apps/client/public/audio/club/`, each as `.ogg` and `.mp3`. Songs also have `.fx.json` + `.fx.bin` for the lights, already generated.

| File | What | Length | Bars | Level of the master (RMS) | Owner's verdict |
|---|---|---|---|---|---|
| `main` | Match song | 122.88 s | 64 | -10.1 dB | approved |
| `song2` | Match song, "II" | 138.24 s | 72 | -9.6 | approved |
| `song3` | Match song, "III" | 153.6 s | 80 | -9.3 | approved |
| `song4` | Match song, "IV" (take 2) | 138.24 s | 72 | -9.3 | **waiting**: the file may be replaced |
| `song5` | Match song, "V" | 153.6 s | 80 | -9.5 | "one of my absolute favourites" |
| `warmup` | Warmup | 92.16 s | 48 | -12.0 | approved |
| `blackout` | The end of the match | 122.88 s | 64 | -9.1 | approved |
| `countdown` | One-shot: a tone rising into the match start | 5.0 s | | | not discussed |
| `power_cut` | One-shot: the power dies | 5.0 s, quiet after about 1.5 | | | approved with the blackout |
| `breath` | One-shot: a breath in, ends on the slam | 0.96 s | | | approved with the blackout |

- Every song is **125 BPM**: a bar is 1.92 s, 96 frames of the light data. Every song is one seamless loop that starts on beat 1.
- Match songs start with 8 bars and end with 4 bars that have no bass line, so they overlap cleanly. Their kick is the same
  sample on the same grid.
- `blackout` starts **on the slam**. The power cut is not in it, on purpose (owner: "that way we can play it then wait for a variable time").
- The warmup sounds far away on purpose, although players are inside the club (owner knows and is fine with it).
- The files in the game are one channel, so 7.0 MB for the ten of them instead of 16.5. The stereo masters are in `scripts/music/out/` (not in git).
- `main_take2.ogg` and `track1/` in that folder are old experiments. Nothing uses them; don't commit them.

## What the owner decided

- Order should be random, never a fixed sequence, "but it should still feel like a story", tied to the game's mood.
- One song for the warmup only. A blackout with a drop and a slam: the power cuts, a variable wait, then the slam. Music does play in the blackout.
- "The most important thing is performance."
- **No music triggered by single kills**, and no layers that come and go with them.
- No gaps or cuts every few bars, no ticking in silence, no call and answer, nothing bright or neon. Don't add effects like that in code.
- Unchanged from the map work: it comes from the club's speakers, and the menu's music slider doesn't touch it.
- **Later that day:** "My fav picks are theme 2 and 5, but others are good as well". Warmup has its own song, so has the ending; after that songs may repeat.
- **Darkness when the power cuts:** near dark, a cool blue. The club's own lights die, the city still lights the roof and the terrace and shines in through windows, and inside you just see people up close.
- **After the slam:** darker, and it hits harder.
- **A match that runs out of time** gets the blackout too, timed so that its song ends with the match.
- **The silence** is random, 5 to 8 s.
- **When:** "around min(10 points left, 80 % of points done), numbers you can change".
- **After playing it:** "the music selection should be random other than warmup and blackout, of course more weight to 2 and 5, but play them out of order". This
  replaces the story by score (favourites first, `song3` and `song4` only near the end) of the first version.
- **After the first playtest with friends (all on MacBooks, "it was awesome"):** "songs sometimes played immediately after, like replayed, they should get a round robin
  style". In a 75 kill match some song had come twice in 83 % of the cases.

## What plays when

| Part | When | Plays |
|---|---|---|
| Warmup | people are loading in | `warmup`, round and round, about 4 dB under the match songs so the first one arrives |
| Countdown | the last 5 s | `countdown`, while the warmup fades out under it |
| The match | it starts, on the dot | one match song after another, round robin (below) |
| **Blackout** | a team has 10 points left, or a fifth of them in a short match; Gun Game: somebody reaches the Whisper (22 of 29 kills) | below |
| Ending | after the slam | `blackout`, then the match songs again |
| Results | the match is over | the club fades out under the results music |

The blackout goes off at 20 of 25 points, 40 of 50, 65 of 75, 90 of 100, 140 of 150. If the clock gets there first: 128 to 131 s
before the end, so the ending song's last bar is the match's last (in a match shorter than about four and a half minutes, half way through it).

- The next song is picked when the one playing nears its end, never in the middle of it. Only the blackout interrupts.
- **Round robin:** no song comes back in a match before all five have played. The next one is one of the two that have waited the longest, `song2` and `song5` twice as
  likely, so the order still changes. The next match, or the next room, goes on where the last one stopped, and doesn't open with the same song.
- A song always hands over to the next one, it never starts again. It only stays till its end if the clock says that the blackout or the end comes first.
- **From song to song:** the next starts exactly 8 bars before the end and they cross with straight fades that add up to 1. The kicks are the same
  sample on the same beat, so the beat stays level.
- **The blackout:** the song stops dead, the power dies (`power_cut`), 5 to 8 s of silence, a breath in that ends on the slam. In the silence the music covers nothing,
  so steps and shots come out of hiding (`noiseAt` is 0). It happens once a match. If the match ends in the silence there's no slam.
- **Bots** see people who aren't shooting only within 9 m while the power is out (`POWER_OUT_SIGHT` in BotBrain.ts). Not asked for, the owner's call.

Weights, trigger, silence and overlap are the constants at the top of `clubset.ts`. `npx tsx scripts/club-dj.ts` plays thousands of
matches through the DJ and checks the rules above; `npx tsx scripts/club-dj.ts show 50 8` prints one match (50 points, 8 minutes).

## How it works

- **The server decides** (`ClubDj`, driven by MatchRoom each second and at each kill) and sends a plan in `MatchMsg.music`: which song's first beat is
  at which server second, its fades, the one-shots, when the power goes and comes back. It's part of the message everyone gets anyway, so
  someone who joins late lands on the same beat. Practice has a DJ of its own and no blackout.
- **Nothing starts by surprise.** A song is announced 40 s before it's needed, the blackout 0.3 s before the cut so that it happens to everyone at once.
- **One clock for all songs.** Everything a client plays hangs on one clock that follows the server's. If it drifts more than 30 ms it's pulled back by a
  hair of speed, both songs of a join together. Server time wobbles with the network, so it's smoothed (`steady()`).
- **The lights know the song.** Each song has its own light data. In a join they follow the louder one.
- **Downloads.** The menu only fetches the one-shots and the map of the speakers. A song comes when the server names it: the warmup and the match's first
  song while you load in, then one at a time, the ending song from half way. At the results the next match's first song.
- **The ending song is unpacked ahead,** whenever only one other song is held, so a busy computer can't be late for the slam.
- **In a background tab** there are no frames, so once a second a timer puts on what's next (`Game.start`).
- **Two songs in memory at most.** A song goes when its fade is over.

`blockops.clubBlackout()` in the console sets off a blackout in practice (dev). In the map viewer `mapview.song(110, 'song5')` holds the show at a moment of a song,
`mapview.power('out')`, `('after')` and `('on')` show the blackout's looks.

## Measured (2026-12-22, owner's PC)

Four browsers in private rooms, and 2,400 matches through the DJ on paper.

| | |
|---|---|
| Same song, same bar for everyone, also after joining in the middle of a join or in the silence | yes, within about 14 ms |
| Joins | kicks line up to 5 samples (0.1 ms), level holds to about 0.5 dB |
| The silence | −90 dB |
| Slam | on time for everyone |
| Frames through cut, decoding the ending song and slam | none over 12 ms (median 5.6 ms), no shader built |
| Memory for music | 54 MB at the most (two songs) |
| Download for a whole match | 4.3 MB (25 points) to 6.5 MB (150 points), with the next match's first song |
| Matches with a blackout | all of them. 37 to 129 s are left after the slam |
| First song of a match | `song2` 22 %, `song5` 21 %, `main`, `song3` and `song4` 19 % each |
| Level after the club's compressor | match songs −7 to −8 dB, ending −7.3, warmup −11.5 |

**The silent start (v1.6.0, fixed in v1.6.1).** In 27 of 66 rooms the match's first song played at volume 0, up to the next change of songs. A song without a fade-in asks
for its level at its very first moment, and from server time to audio time and back that moment could come out a hair *before* the start: level 0. Practice
never showed it. The slam after the blackout starts the same way and was silent in 13 of 42. Now 0 of 88 and
0 of 42 (`shape` in ClubMusic.ts). Lesson: look at the level that comes out, in a real room, not only at the plan.

Alt-tab through a change of songs comes back with the right one only, and leaving in the silence, a match ending in it and the next match
starting were clean. **Not checked:** the M4 Air, Safari, and by ear (only measured).

## Still open

1. Song 4 take 2 may still be replaced (steps below).
2. The owner asked for "variations" of each section. None are made: whole songs in random order is the first version. The stems to make them are in the studio projects.

## Making and changing songs

- Everything is generated by `scripts/music/*.py`; see its README. Hear any track with its layers at `/studio.html` on the dev server.
- After a new render, put it in the game and make its lights. Same name, and if its number of bars changed, change it in `AFTERHOURS_SET` (`clubset.ts`):

```
python scripts/club-mono.py <master.ogg> song4             # one channel, loops to the sample, .ogg and .mp3 (one-shots: --shot)
python scripts/music-fx.py <studio project id> song4       # the lights
```

| Song | Studio project |
|---|---|
| `main` | `afterhours-main-take4` |
| `song2` | `song2-take4-afterhours` |
| `song3` | `song3-take1-afterhours` |
| `song4` | `song4-take2-afterhours` |
| `song5` | `song5-take1-afterhours` |
| `warmup` | `warmup-take1` |
| `blackout` | `blackout-take3` |

- `SHOWS` in `scripts/music-fx.py` says how much light show each section gets per song. The numbers are a first guess: tune them by eye.
- Use the `.ogg` master for `main`: `out/main/main.wav` is an older one at another speed (the script refuses it).
- `npm run bake:music` is about the speakers and walls, not the songs: no need to run it for a new song.

## Keep out of git

`scripts/music/out/` and `apps/client/public/studio/` (about 290 MB together, for making the songs), `main_take2.ogg`, `track1/`. `public/studio/` and `clubsounds.html` shouldn't be
in a release either: agree with the owner what to keep.
