# Spectating

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

Owner decisions, 2026-12-17.

- **Every game can be watched**: matchmade and hosted, TDM and Zombies. HOST A GAME has **Spectators: Allowed / Off**
  (on by default). With it off, nobody can watch, and a full game stays full.
- **At most 4 watching** (`MAX_WATCHERS`), on top of the player slots. Watchers don't take a slot, don't count for bot
  fill, and are on neither team.
- **Ways in.**
  - The room list: **WATCH** beside each hosted game.
  - A code or link to a full game seats you as a watcher ("The game is full, so you're watching").
  - In a game: Esc → **SPECTATE**, next to SWITCH TEAM.
- **Back to playing**: Esc → **JOIN GAME** when there's a free slot. In TDM you join the smaller team and spawn at once.
  In Zombies you're in from the next wave, like the dead, so watching is never a way back from bleeding out.
- **The camera**: first person by default (owner, 2026-12-17): their eyes, their gun on screen (shots, reloads, aiming,
  scopes, knife, grenades), their health, ammo, grenades, hitmarkers and the hits they take. **Space** switches to the
  third-person bodycam over their right shoulder. The arrow keys (left / right) watch the previous / next player. No free
  camera for now.
  - Spectators: anyone playing, both teams.
  - Zombies, dead until the next wave: the death card for 2.5 s, then your squad. ("BACK IN THE NEXT WAVE".)
  - TDM's dead keep the killcam: they're back in 3 s.
  - TDM, the one you watch dies (owner, 2026-12-17): the view stays where they fell ("RESPAWNING") and picks them up
    again when they respawn; no switching. Zombies moves on to a teammate (the dead are out until the next wave).
  - The WATCHING card (who, the keys) sits in the bottom-right corner, in first person and the bodycam (owner).
- **Alone and watching** (owner, 2026-12-17): playing and watching both count as someone being in the room, so the
  bots keep every slot and play on while the host watches; the room stays open.
- **Nothing to watch** (owner, 2026-12-19): alone in a game with no bots, SPECTATE is greyed out ("Nobody else is
  playing") and the server refuses it too.
- **A watcher keeps their mouse** (owner, 2026-12-23: "Spectators often switch between tabs, having ur mouse being consumed by the
  game is annoying"). It's never taken: you're watching as soon as you're in, with no RESUME to click, and the keys work as they are
  (`Input.keysOnly`, `watch()` in main.ts). Clicks do nothing. Esc opens the tablet and shuts it again. The pointer hides
  after 2 s of not moving. JOIN GAME takes the mouse (it's a click). Zombies' dead still have theirs taken: they're back in it soon.
- **No forced fullscreen** (owner, 2026-12-19). Fullscreen exists for Keyboard Lock (Ctrl+W while crouching), which a watcher never
  needs. F11 still works.
- **Ghosting** (a watcher calling out positions) is accepted for now; the host switch is the answer.
- Everyone sees "Name is watching" in the event log. The Tab board lists watchers under the teams. They get no awards.

## How it works

- **Server** (`MatchRoom.ts`): a watcher is a player with `spec` set: never alive, never respawned, out of snapshots,
  team counts, Zombies' squad (`humans()`) and the awards. `maxClients` is player slots + 4; `onAuth` checks the split.
  `'spec'` toggles watching; `'watch' [id, firstPerson]` says who they follow, so Zombies sends them the zombies near
  that player.
- **First person** (owner: 60 Hz, and only for watchers): every tick the server sends the watched player's state
  (`SpecStateMsg`: position, aim, health, slot, ammo, reload, ADS, recoil, grenades...) to their first-person watchers
  only, about 4 KB/s each; their hitmarkers and damage come as `'spechit'` / `'specdmg'`. Players and bodycam
  watchers get none of it.
- **Room list**: metadata `maxPlayers` / `watchers` / `noWatch`; `roomPlayers()` counts players without watchers.
- **Client** (`Game.ts` → spectating): `RemotePlayers.viewOf` gives the target's pose for this exact frame, so the
  camera never trails their body. The camera is pulled in where the map is in the way. Numbers in `SPEC_CAM`.
  First person mirrors their weapon into `s.weapon` (yours waits in `specOwn`), so the HUD and the gun on screen read
  it exactly as they read your own. Their states are drawn on the same clock as everyone else (100 ms back), so what
  they aim at lines up with where the others are drawn.

- **Smooth on a bad connection** (2026-12-20): two standard fixes.
  - A jitter buffer for watchers (`RemotePlayers.WATCH`): while watching, the whole world is drawn further back than a
    player's 100 ms: far enough that the late messages seen lately still arrive in time (150-400 ms). It moves by
    playing up to 8% slower / 3% faster, never by freezing or jumping; an early packet eases the clock forward too.
    Shots, hits, deaths, explosions and the zombies wait the same extra time (`Net` DEFERRED), so they line up.
  - The watched player on their own clock: each state carries their last input applied (seq). Their inputs reach
    the server in bursts on a bad connection, but each one is a 60th of a second of their play, so first person is
    drawn by seq and the bursts come out evenly. A dry buffer carries their motion on for up to 3 ticks.
  - Bodycam watchers get the jitter buffer but not the seq clock (they get no per-tick states).

## Test

`npx tsx scripts/spectator-test.ts` against the dev server (private rooms only).
`npx tsx scripts/spectator-smooth-test.ts`: fakes uneven connections on both sides and plays the same states back the old
and the new way (frozen frames, jumps, delay).

## Later

A free camera, watchers' chat only to watchers, Zombies points of the player you watch.
