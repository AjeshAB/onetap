# ADR-0010: Preload everything in tiers behind the tablet loader

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

- Status: Accepted (2026-12-15)
- Context: [LOADING](../design/LOADING.md)

## Context

Nothing waited for its assets: maps showed live-lit and then popped to baked light, props and guns popped in,
loadout pictures appeared one by one (each one waited for its model to download in a serial queue), and zombie voices
started late. The owner asked for everything to be loaded, behind the existing tablet loader, with sensible load
times over the playtest tunnel.

## Decision

1. **Three tiers**: a boot gate (what the menu shows), a background warm-up in the menu (everything else, paused in
   matches), and a match gate (whatever the warm-up hasn't finished, then build, then compile shaders).
2. **Shared caches by URL**: one download per file per page, whoever asks first; preloading is just asking early.
3. **Download before joining** when the map is known, so a player never stands in a live room while downloading.
4. **Smaller files, same look**: lossless WebP lightmaps (pixel-identical), storm maps only for storm maps, gzipped
   sound maps, gzipped models on the playtest server, libraries in separately cached chunks.

## Alternatives considered

- **Lazy everything with placeholders**: less upfront data but the pop-in the owner wants gone.
- **One blocking load of everything at boot**: simplest, but ~5 MB before the menu (about 5 s at 10 Mbps, worse
  with several friends on one upload).
- **Lossy WebP lightmaps**: 3× smaller again, but colour bleeds across the atlas edges. Kept as a bake option.
