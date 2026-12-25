# Replays

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

**Status:** in v1.10.0, "Instant Replay" (2026-12-24). The owner has tried it: "This is good".

The idea (owner, 2026-12-24), after the recorder many people use with Valorant (Outplayed, on Overwolf): it "records ur game and in its timeline
displays significant events", and "you can play that part back and export it". Ours needs no video while you play: the game writes down what
happened, and plays it back in the game itself.

## Owner decisions, 2026-12-24

- **At next to no cost to the server.** It costs nothing: no message, no upload, no storage. The server doesn't know.
- **Only your own view,** "never other ppl's. best we could do in the future is a freecam".
- **60 a second, no interpolation:** one recorded tick is one frame.
- **Locked until the match is over:** a replay shows where everybody was.
- **Not tied to the game's version, but to the map's.**
- **A save to file button,** and made for the day the game has a real address, not for today's tunnel.
- **TDM and Gun Game only.** Zombies has none for now. Meridian has to work, moving cargo and all.
- **Off by default** (his first message). Suggested since: on by default, because it costs nothing and you only want a replay after the
  great moment. **Not decided.**
- After trying it: the empty tab and its buttons nicer, and the timeline over a replay "annotated with icons instead of bars". Done, waiting for his eye.
- "Some gun sounds were lost in my case after I exported, the next matches were weird audio": a bug of ours, fixed the same day (see [the clock](#the-clock)).

## What you see

- **REPLAYS on the menu tablet** (never in a match): your last 20 matches. Every one shows its shape: your kills stand up in white, taller for several in a row, your deaths hang down
  in red. Beside it the best moments (double kills and up, streaks); click one and it starts four seconds before.
- **One bar along the bottom:** RECORD MY MATCHES with its light, OPEN FILE (or drop one on the tablet); under the match you picked WATCH, SAVE, DELETE.
- **No replays yet:** what a replay looks like, drawn by the same code as the real thing, over a picture of Meridian, and one button: START RECORDING, then FIND A MATCH.
- **Over a replay:** the match as a line with icons (`ui/ReplayMarks.ts`). Kills above it: the game's headshot sign, the hit marker for a plain kill, a knife, a grenade, fire. Deaths below it, a red skull. Kills in a row are one white
  badge with their number; what doesn't fit side by side goes together. Point at one and it's told like in the kill feed, click it and you're four seconds before. The one you're watching stands out. Click or drag the line to jump. The controls go
  away when the mouse is still.

| Key | |
|---|---|
| Space | play, pause |
| ← → (with Shift) | 5 seconds (1 second) |
| ↑ ↓ | speed: ¼, ½, 1, 2, 4 |
| `,` `.` | one frame |
| N, P | next moment, the one before (best moments and deaths) |
| Tab | the scoreboard then |
| C, I, O | a clip, its start, its end |
| 0 to 9, Home, End | anywhere in it |
| Esc | out of the clip, out of the replay |

## How it works

[ADR-0014](../adr/0014-replays.md) has the why. The code is in `apps/client/src/replay/`:

| File | |
|---|---|
| `Recorder.ts` | writes while you play: `NetSession.tap` gives it every server message, `Game.record` your own state after every tick |
| `format.ts` | what a chunk is and how it is packed. No browser in it |
| `store.ts` | IndexedDB, files in and out |
| `ReplayPlayer.ts` | plays it: a `NetSession` on a room that is only a tape, jumping, pausing |
| `clock.ts` | while the game works on a replay, `performance.now` and `setTimeout` are the replay's |
| `mapVersion.ts` | a map's fingerprint |
| `clip.ts`, `HudPainter.ts` | a piece of it as a video |
| `highlights.ts`, `ui/ReplaysTab.ts`, `ui/ReplayBar.ts`, `ui/ReplayMarks.ts` | best moments, the tab, the controls, the icons on the line |

**Recording.** 32 numbers a tick about you (where, where to, the gun, its ammo and kick, health) and every message that matters, in chunks of 20 seconds. Each chunk begins with
everything that is true at that moment, so it can be played without the ones before it. Compressed and stored by the browser on its own threads while the match goes on: a tab
that dies leaves what it had.

**Playing.** The real game, with `Game.replay` set. In `Game.tick` your body and gun come from the tape (`rp.body`, `rp.weapon`) instead of the simulation; everything after that
(recoil on the screen, sounds, tracers, hit markers) is the code of a live match. The server's messages go to the same handlers.

**Jumping.** Take the last chunk's beginning, go through the messages that changed something for good, then play the last six seconds unseen and unheard. After that the
feed, smoke, wounds and tracers are right too.

**Meridian.** The cargo and the waves are plain maths of the sea's clock (ADR-0012). The tape has that clock for every tick and the plan of the giants, so everything stands where it stood. Checked piece by piece.

**Map versions.** The fingerprint covers what you can stand on or hide behind, and for a ship where its cargo goes over 20 minutes. Nobody has to count up a number. A replay of
an older version stays and can be watched; the tab says that people may walk through walls.

<a id="the-clock"></a>**The clock.** Every jump puts a replay's clock further ahead of the real one: one export, and it was 205 seconds. Whatever the game remembered from it was then in the future. "This player's last shot was in three minutes' time" meant
no sound for that player's shots until then: 40% of the rounds were heard instead of 75%. So `Game.forgetTimes` runs when a replay jumps and when a session ends, and what was still waiting on the replay's timers is done at once. `after.mjs` goes through
everything the game holds and looks for moments in the future.

**The lock.** Leave a match early and its replay opens when the match would have ended. That keeps honest people honest: what is in a replay has been in that browser all along.

**Files** may come from anywhere. Names, weapons and skins are checked on the way in as the server checks them (`cleanMeta`, `clean`), and only known messages are played.

## Clips

The HUD is part of the page and not of the game's picture, so filming the canvas would leave it out, and the scope with it. Three ways were looked at:

1. **Film the tab** (`getDisplayMedia`): everything is in it, but the browser asks every time, only Chrome and Edge do it well, and a slow computer makes a slow video.
2. **Draw a second HUD** into the video: two HUDs to keep alike for ever.
3. **Make the clip instead of filming it** (this one). The replay's clock is ours. Play a tick, draw it, paint a copy of the real HUD over it (as a picture, through SVG), encode, next. 1080p at exactly 60 a
   second on any computer, nothing to allow.

The sound only runs in real time, so the clip is played once for that first; you see and hear it meanwhile. **Ten seconds take about 28** on the owner's PC. H.264 and AAC in an MP4, about 17 Mbit/s, up to a
minute. "Show the HUD" off leaves only the scope, the sight's dot and a flashbang's white. Needs Chrome or Edge (or another browser with WebCodecs). Safari would make it without the HUD: not tried.

## Measured (owner's PC, 2026-12-24)

| | |
|---|---|
| Recording | 1.2 ms of work per second of play, 0.02 ms a frame; 3 ms at once when a chunk goes out |
| Size | about 2.5 MB for 15 minutes with 12 players |
| A jump | 140 to 220 ms, on Meridian 460 (at worst 730) |
| You | within 0.1 mm of where you were, at every tick |
| Everyone else | within half a tick of running |
| Gun in the clip and its sound | 15 ms apart |

**Not measured on the M4 Air yet.**

## Trying it

It's in the usual dev server. To try a branch beside it, on ports of its own (from the branch's checkout):

```
cd apps/server ; $env:PORT=2594 ; npx tsx src/index.ts --dev
cd apps/client ; $env:VITE_SERVER_PORT=2594 ; npx vite --port 5194
```

Then REPLAYS, switch on recording, play a match, back to REPLAYS. Checks (the last argument of each is the page, http://localhost:5194/ if left out):

- `npx tsx scripts/replay-test.ts`: the format, without a browser.
- `node scripts/replay/check.mjs <outDir> [map] [secs] [mode] [players]`: plays a match with bots in Chrome, writes down what is true at every tick, watches the replay and compares, straight through and after 40 jumps.
- `node scripts/replay/after.mjs`: a replay, a clip, and then a match: is every sound still there, and nothing left behind (3 minutes)?
- `node scripts/replay/flows.mjs`: leaving early, two matches in a room, watching, Zombies, a dead tab, broken and hostile files (7 minutes).

## When something changes

- **A server message in `RECORDED` gets another shape:** count up `REPLAY_FORMAT` and translate the old one in `upgrade()`. The only thing a game update has to think of.
- **A weapon goes:** nothing to do, old replays show the default one.
- **New state in `Game` that lasts** (something that builds up in a match): into `KeyFrame` and `replayRewind`, or it's wrong after a jump. `check.mjs` finds most of that.
- **New code that asks for the time or sets a timer:** nothing to do for the replay itself. If it *keeps* a `performance.now()` somewhere that outlives a match, that goes into `Game.forgetTimes` (`after.mjs` finds it).

## When the game has a real address

- **One address for the page, for good.** A browser keeps replays per address. Put regions into the game server's address (`VITE_SERVER_URL`), never into the page's.
- **Old replays need no old builds.** The game of today plays them; only maps have versions. To keep replays of a rebuilt map right, keep its old file under another id.
- **Share links** are the natural next step: the file goes from the player's browser straight to object storage with a signed address, and the page opens `?replay=<id>`. The game server only signs. At 2 to 3 MB a match
  the storage is small; let them expire. The lock then has to be the server's, which knows when a match is over.
- **A content security policy** has to allow what clips use: `blob:` for scripts (the sound's recorder), `data:` for images, and the fonts' address, or better the fonts on our own.
- **Privacy:** a replay has everybody's name, skin and chat in it. Fine in your own browser; say so where sharing begins.

## Open

- Owner: on or off by default? How it feels, the look of the tab and the controls, the names of things.
- The M4 Air: recording (nothing to notice expected), jumps on Meridian, how long a clip takes.
- A free camera (owner: "in the future"). The tape has everybody's position 30 times a second, so it needs no new recording.
- Zombies: gates, the finale and the helicopter follow from what happened before; they would all have to be in the `KeyFrame`.
- At ¼ and ½ speed every frame is shown several times (no interpolation, as decided), and the sounds keep their pitch. A club's music is silent at any speed but 1.
