# Loading: what loads when (2026-12-15)

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

Owner's brief: everything should be loaded, the tablet loader covers the waits, nothing pops in, reasonable load
times. Lightmaps go to WebP. Decision record: [ADR-0010](../adr/0010-asset-loading.md).

## Budget

The playtest build is served from the owner's PC through a tunnel, so the host's **upload** is shared by every
friend loading at once. We plan for **10 Mbps per player** (about 1.2 MB/s).

| Tier | When | What | Size (compressed) | At 10 Mbps, cold |
|---|---|---|---|---|
| **A. Boot** | behind the loading tablet, on page load | game code (app, three, Colyseus, Rapier), fonts, the menu backdrop (stormy Mudline: baked light, storm map, props, sound map, compiled shaders), PLAY tab mode art, every loadout card picture (all gun models) | ~3.4 MB | ~4 s |
| **B. Warm-up** | in the background once the menu is up; pauses in a match and while a match loads | physics engine started, footsteps, the guns' sounds (3.2 MB since 2026-12-23), map thumbnails, every gun's suppressor and attachments, HUD / kill feed silhouettes, customize previews of your guns, **every map variant** (last picked first), every attachment card, the zombie voices | ~5 MB more | done ~12 s after page load (worked out, not measured since the guns' sounds) |
| **C. Match gate** | the loading tablet again, with the map's card | whatever Tier B hasn't finished for this match, then build the map and physics, put the gun in your hands and compile every shader | usually 0 KB (all warm); worst case one map ~0.6 MB and the guns' sounds 3.2 MB | 0.5 s warm, ~2 s cold (+3 s without the guns' sounds) |
| **D. Lazy** | when used | uploaded skins, dev tool pages | | |

Measured on the production build with a throttled 10 Mbps connection (headless Chrome, 2026-12-15): menu up at
4.2 s, everything warm at about 9 s (5.3 MB total), a cold Saffron-night practice started right after boot loads in
1.9 s, a warm one in 0.5 s.

## How it works

- **One download per file.** `src/assets/Cache.ts` (`fetchBytes`, `fetchJson`, `preloadImage`) and the model and
  texture caches in `render/WeaponModels.ts` (parsed GLB per file) and `render/MapBuilder.ts` (`bakedFiles`, props)
  share promises: preloading and real use never download a file twice, and a file asked for while on its way just
  waits for that download. Failed downloads aren't cached (the next use retries).
- **Progress and timeouts.** `src/assets/Preload.ts` `runJobs`: weighted jobs move the segmented bar and set its
  label. A gate never waits more than its timeout (15 s boot, 25 to 30 s match); anything late pops in as before.
- **The loader** is the plain HTML tablet in `index.html` (`window.blockopsLoading`): `step`, `done`, `close` and,
  for matches, `open({ mode, map, sub, art, tip })` / `info(...)`. Match tips are filtered by mode (no Zombies tips in
  TDM or Practice).
- **Boot gate** (`main.ts boot`): `Game.menuReady()` (map `ready` + gun + `compileScene`), fonts, mode art, every
  `weaponIcon` / `grenadeIcon`.
- **Match gate**: `main.ts` runs `Game.matchJobs(where, zombies)` **before** joining the room (so you don't stand in the
  server while downloading), then `Game.startOnline/startPractice(…, progress)` waits for the built map
  (`MapGroup.ready`: baked light swapped in, storm map, props) and sound map, builds physics, and `settle()` waits for
  the viewmodel, builds every shader and draws everything once (`render/Warm.ts`; why: [PERFORMANCE.md](../PERFORMANCE.md)). Joining by code: the room list gives the map; if it isn't listed, the card
  fills in once the server says where we are.
- **After a long load** the browser can refuse the mouse lock (the click is too old): the MATCH tablet comes up with
  RESUME, as after a map vote.
- **Icons** (`ui/WeaponIcons.ts`): renders still run one at a time, but the model files they need start downloading
  when the icon is asked for (not when its turn comes). PNGs are encoded off the main thread (`toBlob`).
  `showIcon(img, promise)` paints an icon in the same frame when it's ready, otherwise fades it in; the customize
  preview keeps the old picture while a new attachment combination renders.

## File formats

- **Lightmaps and storm maps: lossless WebP** (`npm run bake:maps` writes them with `sharp`). Same pixels as the
  PNGs, about 55 % smaller (saffron 616 → 278 KB). Lossy WebP is 3× smaller again but bleeds colour across the
  atlas (measured max error 70/255 at face edges), so it's opt-in: `LIGHTMAP_QUALITY=92 npm run bake:maps`.
- **Storm maps** (`<map>.sky.webp`) are only baked for maps with a storm (Saffron's two were never loaded).
- **Sound maps** (`<map>.sound.bin`) are stored gzipped (253 → 71 KB); the client unpacks gzip by its magic bytes, so
  it works whatever the server does.
- **Models** stay plain `.glb` on disk (tools read them); the playtest server gzips them on the fly (3.2 → 0.9 MB)
  in `vite.config.ts` `previewServing`. A real host (M5) should do the same.

## The match loading tablet and map art (2026-12-16)

- Same layout language as the tablet's own pages: the title bar (logo, a LOADING tab on the divider, signal and
  battery), the map's picture full width like the PLAY / MATCH heroes (mode chip, big name, its line, facts: time,
  storm, size; BETA on Zombies; a slow 16 s drift), then the progress and a tip as stat-style tiles. Boot keeps the
  big logo.
- **Map art** `public/maps/art/<variant>.webp` (1600 × 700, 35 to 70 KB), used by the loading tablet and every big hero (PLAY map /
  host / practice pages, MATCH tab), the card thumbnails `public/maps/thumbs/*.jpg` (640 × 400) and the mode cards
  `public/modes/*.jpg` (1264 × 665; the PLAY tab shows the middle, with its text over the bottom quarter).
  **The standard is the Afterhours card (owner, 2026-12-22):** one thing in the middle, one colour with one accent, a dark scene,
  lines leading in, light shafts behind the subject. The others were redone to match it: Saffron's crates in the bazaar with the
  sun behind them (day), the boat in its canal with the street lamp behind it and the light on the water (night, the owner's idea), a flashlight sweeping through the dead wood on Mudline, the Major with its
  lantern for Zombies. Saffron stays close to the game's own colours (owner: the first, stronger grade was too much; the night
  picture then got a tad of contrast and saturation back), and Team Deathmatch keeps its old picture, a plain screenshot ("perfect before"). Earlier tries of the canal through a 70 mm lens were too flat.
  Everything is the real game except the haze and the glow (and the colours on Mudline and Zombies), which
  `scripts/shots/cards.py` adds. That one command makes all of them but Team Deathmatch's, in every size.

## Club songs (2026-12-22)

The songs of Afterhours (0.5 to 1.2 MB each) aren't preloaded with the menu. The server names one 40 s before it's needed (the first one while you load in, the
ending from half way), and only then it's fetched: 3.5 to 6.5 MB over a whole match, a bit at a time. The menu fetches the map of the speakers and
three short sounds. [MUSIC_AFTERHOURS.md](MUSIC_AFTERHOURS.md)

## The ship's sounds (2026-12-24)

Everything you hear of the ship on Meridian is one file, `ship.mp3` (1.9 MB, 45 MB unpacked). Only a match on that map loads it: behind its loading tablet, not with the menu. The same goes for `thunder.mp3` (0.9 MB, 22 MB unpacked), for maps whose storm has bolts. At 10 Mbps
that is 1.5 s more the first time.

The skeletons' sounds (`bones.mp3`, 2.1 MB, 53 MB unpacked) are loaded only by a match against them, behind its tablet, instead of Mudline's voices. Nobody else downloads a byte of it.

## Caching

- Built code under `/assets/` has hashed names: `Cache-Control: immutable` for a year (playtest server).
- Libraries are split into their own files (`rapier`, `three`, `net`), so after a game update returning players
  only download the game's own code (~0.2 MB).
- `/public` files are revalidated each visit (ETag, 304s).

## Not done (ideas)

- Rapier's WASM ships base64 inside its JS (the `-compat` build): ~300 KB more than a raw `.wasm`. Switching to the
  non-compat package needs a WASM loader plugin and touches the server's physics setup.
- Persisting rendered icons across visits (IndexedDB). Rendering them all takes under 1.5 s on a real GPU, so not
  needed yet.
