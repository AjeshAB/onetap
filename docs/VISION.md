# Vision

> One Tap: a sniper shooter that runs in the browser. One good shot and they are down.

Open a link and you're in a match within seconds. Everyone for themselves with a sniper, a sidearm and a knife; you jump high and never reload.

## Pillars (in priority order)

1. **60 fps on a MacBook Air M4 (16 GB).** Every feature, effect and asset has to fit. See [PERFORMANCE.md](PERFORMANCE.md).
2. **Feels great to move and shoot, and is easy to pick up.** Walk, sprint, jump, crouch, slide. No bunny-hopping or air-strafe tech
   ([ADR-0003](adr/0003-simple-movement.md)).
3. **Zero friction to play together.** A browser link, a room code, a server you host yourself.
4. **Readable blocky look.** Clear silhouettes over detail.
5. **One mode, done well.** Weapons, maps and menus serve One Tap ([ADR-0016](adr/0016-one-tap-only.md)).

## Non-goals (for now)

Ranked play, monetisation, anti-cheat beyond server authority, mobile controls, native builds.

## Naming

The name is "One Tap" wherever players see it. The code still says `blockops` (packages, `window.blockops`, saved settings), from
[BLOCKOPS](https://github.com/Bad-Astronomer/Block-Ops), the game it was cut from.
