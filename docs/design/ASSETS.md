# Asset sourcing (living document)

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

**Status: DECIDED (2026-12-12): Quaternius Ultimate Guns Pack (CC0)**, downloaded by the owner as GLB.
Files are in `apps/client/public/models/weapons/quaternius/` (renamed, see the mapping below). View them all in game lighting
at **http://localhost:5174/armory.html** (dev tool, `apps/client/src/tools/armory.ts`).

Measured: 25 models, **750–2,800 tris each**, **no textures**, 3–6 flat-colour materials per gun (wood / metal / black…),
FBX2glTF export with a node scale of 100 and −90° X rotation, normalised at load time.
The also-downloaded "Low Poly Firearms Bundle" (poly.pizza) is **not used**: unknown author and licence, 1.7–11k tris,
multiple textures per gun, and a more realistic style that doesn't match.

## Pipeline: "chunkify" (owner request, 2026-12-12)

The Quaternius guns are slim compared with our blocky style, so we bake a chunkier, toy-like look **into the GLB files**
(no runtime cost): `scripts/chunkify-weapons.mjs` (`npm run assets:weapons`).
- **Originals** (never edited): `assets-src/weapons/quaternius/`
- **Output** (served): `apps/client/public/models/weapons/quaternius/`
- Per-model settings in the script's `CONFIG`: `widen` scales the side-to-side thickness, and `fatten` pushes every surface outward
  along smoothed normals by a fraction of the gun length (thin barrels and sights get much chunkier, big parts barely change).
- Applied to **all 22 models** (2026-12-12): default widen 1.35 + fatten 0.008; revolvers + knife fatten 0.014.
- Owner tuning (2026-12-12): **R4** 10% less chunky · **SMGs** 40% less chunky · **pistols** no widening (fatten 0.006 only,
  never thinner than the original) · **scope glass** recoloured blue so scopes read as scopes.
- Viewmodel nudges live in `WeaponCatalog.ts` (`pose`): R4 and the sawn-off sit further out (more of the gun on screen); snipers
  sit 12 cm further out so the scope isn't clipped; SMGs sit a little further out than rifles; **pistols/revolvers are held at
  arm's length (~48 cm) with real-world lengths (19–28 cm)** so they read pistol-sized next to rifles. Exception: **Whisper, G-18 and Service use a closer pose** (grip just
  off-screen); G-18/Service are 18 cm, ~20% smaller than the Whisper, posed slightly lower.

## Showcase hotbar (temporary, until the M4 loadout system)
In-game keys `1`–`9` / mouse wheel cycle through every model (`apps/client/src/game/WeaponCatalog.ts`, `ui/Hotbar.ts`).
Icons are rendered from the 3D models at startup. Muzzle flash is auto-placed at the measured barrel tip. Hip/ADS poses
come from each class plus the measured front-sight height. Snipers use the scope overlay (ADR-0005) when fully aimed.
All guns still fire the KV-47 profile, and remote players still see the AK.

## Model → weapon mapping (proposal, owner to confirm)

| BlockOps weapon | Model file | Looks like |
|---|---|---|
| KV-47 | `assault-rifle-a` | AK-47, wood furniture |
| R4 Carbine | `assault-rifle-c` | M4 with carry-handle sight |
| _(spare / skin)_ | `assault-rifle-b` | AK with folding stock |
| BX Bullpup | `bullpup` | black bullpup with rail |
| Longbow (AWP) | `sniper-c` | **green AWP, thumbhole stock**: a near-perfect match |
| Sparrow (Scout) | `sniper-d` = SniperRifle_1, light grey stock baked in (owner, 2026-12-13; was `sniper-a` for a day) | slim scoped bolt-action |
| _(spare)_ | `sniper-b` | tactical sniper with bipod |
| Breacher (pump) | `shotgun-b` | wooden pump-action |
| Auto-12 (semi) | `shotgun-short-stock` | pistol-grip tactical shotgun |
| _(spare)_ | `shotgun-a`, `shotgun-sawed-off` | long pump, sawed-off double barrel |
| Buzz-5 | `smg-a` | MAC-style SMG with folding stock |
| Hornet | `smg-b` | MAC/Sten-style SMG with wire stock (no P90 in the pack) |
| Hand Cannon (Deagle) | built in code: `render/HandCannon.ts` | the classic satin steel one, black rubber grip (owner, 2026-12-23; was `pistol-c`), in the pack's style |
| G-18 (burst) | `pistol-b` (alt: `pistol-a`) | polymer service pistol |
| Whisper (suppressed) | `pistol-d` + our suppressor | slim pistol |
| Sixer (revolver) | `revolver-c` (alts: `revolver-a/b`) | magnum with top rib |
| Knife (v1 melee) | `att-bayonet` | combat knife |
| Scope attachment | `att-scope` | for the later attachment system |

Research done 2026-12-12 from the store pages (before the decision):
Licences were read from the store pages and must be re-checked before buying. Triangle counts are mostly unverified.
Requirements: low-poly or voxel style (voxel fits the blocky look best), web/WebGL distribution allowed,
≤ ~2–3k tris per weapon, glTF/FBX/OBJ (we convert with Blender).

## Shortlist

| # | Pack | Style | Price | Licence (web use) | Format |
|---|---|---|---|---|---|
| 1 | [Voxel Weapon Pack (miventech)](https://miventech.itch.io/voxel-weapon-pack) | voxel | $1.99 | ⚠️ **No licence stated.** Ask the author for written commercial/web permission before using | OBJ, FBX, .vox |
| 2 | [Stylized Low Poly Weapon Pack (unscathed, RenderHub)](https://www.renderhub.com/unscathed/stylized-low-poly-weapon-pack) | low-poly, hand-drawn textures | $6 | RenderHub Extended Use explicitly allows "computer/web/mobile games" ✅ | FBX, .blend. ~41k tris / 21 models (~2k each) |
| 3 | [Voxel firearms (fxcreator)](https://fxcreator.itch.io/voxel-firearms) | voxel | free / pay what you want | CC BY 4.0 badge (credit the author) ✅ | OBJ + PNG. Trigger, mag and grenade pin are separate parts |
| 4 | [Guns Asset Pack (Styloo)](https://styloo.itch.io/guns-asset-pack) | low-poly, baked AO/normal (grungier) | $5 | CC0 ✅ | **GLB**, FBX |
| 5 | [Guns (puszke)](https://puszke.itch.io/guns) | PSX-style, CS:GO weapons | $3–5 | "use in commercial games, don't resell". Full PDF licence unread ⚠️ | unverified |
| 6 | [Ultimate Guns Pack (Quaternius)](https://quaternius.com/packs/ultimategun.html) | low-poly | free | CC0 ✅ | FBX/OBJ/Blend. glTF per model on poly.pizza. Model list unverified |

Also seen: **padadu "Voxel pack 03"** (CC0, .vox; AK, auto shotgun, pistol, rifle, SMGs, sniper), a good voxel filler.
**Avoid:** maxparata "Voxel Guns n Riffles", because CC BY-ND forbids modifying the models.
**Synty POLYGON:** a licence bought on syntystore.com appears engine/platform-agnostic, but Military is $299.99 (and sold out), and Battle Royale ($49.99) has no knife or grenades. Poor value for us.

## Coverage vs WEAPONS.md

✅ included · ≈ close substitute · ❌ missing · ? unverified

| Need | miventech | RenderHub | fxcreator | Styloo | puszke |
|---|---|---|---|---|---|
| AK-47 (KV-47) | ✅ | ✅ | ✅ | ✅ | ✅ |
| M4 (R4 Carbine) | ✅ | ✅ | ❌ | ❌ | ✅ M4A1-S |
| 3rd rifle (BX Bullpup) | ✅ FAMAS | ✅ AK-74M, SCAR-L | ❌ | ✅ AK variant | ✅ Galil/FAMAS/AUG/SG553 |
| AWP (Longbow) | ✅ | ✅ | ❌ | ✅ | ✅ |
| Scout (Sparrow) | ≈ Blazer R8 | ≈ Mosin Nagant | ❌ | ❌ | ❌ |
| Pump (Breacher) | ✅ Winchester 1912 | ❌ | ✅ M3 | ? | ≈ MAG-7 |
| Semi-auto (Auto-12) | ✅ Benelli M4 | ❌ | ❌ | ? | ✅ XM1014 |
| SMGs (Buzz-5, Hornet) | ✅ MP5, Uzi, Thompson | ✅ MP5, MP7, UMP45, P90 | ✅ MP5, Uzi | ✅ MAC-10 | ❌ |
| Revolver (Sixer) | ✅ | ❌ | ❌ | ❌ | ✅ R8 |
| Deagle (Hand Cannon) | ✅ | ✅ | ✅ | ❌ | ❌ |
| Suppressed pistol (Whisper) | ❌ | ✅ USP-S | ❌ | ❌ | ✅ USP-S |
| Glock (G-18) | ❌ | ✅ | ✅ | ≈ | ✅ |
| Knife | ✅ knife | ✅ knife, bayonet | ✅ knife | ❌ | ❌ |
| Frag | ✅ | ❌ | ✅ | ✅ | ❌ |
| Smoke | ≈ 2nd grenade | ❌ | ≈ 2nd grenade | ✅ | ❌ |
| Optics / attachments | ❌ | ❌ | ≈ red dot, laser | ❌ | ❌ |
| FP arms / animations | ❌ | ❌ | ❌ | ❌ | ❌ |

## Map props: Kenney (CC0)

Owner's pick (2026-12-12) for map dressing and the toon-but-blocky look: [Kenney](https://kenney.nl) kits, all CC0.
In use on Saffron (the plants, palm and bottle crates also on Afterhours): **Pirate Kit 2.1** (palms, rowing boats, rocks, stall frame, chest, flags, plants) and
**Survival Kit 2.0** (boxes, barrels, canvas stall, signposts, workbench, bucket, planks). Only the models a map uses are
(plus **Graveyard Kit** for the lamp post and lantern, in `props/lamps/`) copied to `apps/client/public/models/props/<kit>/` (with the kit's `Textures/colormap.png` and `License.txt`); the full
zips are kept in `assets-src/props/kenney/`. Pirate Kit is roughly metre scale; Survival Kit needs about ×3–×5.
**Mudline** (2026-12-13) adds, from the same zips: Survival Kit tree logs and stumps, duckboards (`floor-old`), large ammo
boxes, chest, bedroll, campfire pit, tools, rocks, spiked barricade (`fence-fortified`); and Graveyard Kit stumps, debris,
broken fence, rocks, hay bale and a shovel in dirt (`props/graveyard/`, original colours). A map can dim the whole Kenney
palette with `propTint`. No CC0 trench, sandbag or barbed-wire kit was found (Kenney, Quaternius, KayKit), so those are
built in-engine: sandbags and revetments are blocks with new `sandbag` / `mud` minimal textures, and wire is generated
geometry (`render/Backdrop.ts`).
Other CC0 packs checked for later (not downloaded): Kenney City Kit (Industrial), Retro Urban Kit, Space Station Kit;
KayKit Halloween / Furniture Bits; Nailfighter Low-Poly Bunker Modular (itch.io, listed CC0).

## Water sounds (CC0)

Bullets and people going into water, wading and getting out ([WATER.md](WATER.md)). Eight recordings from Freesound, all CC0. The originals and who made them
(License.txt) are in `assets-src/audio/water/`. `python scripts/water-takes.py` makes 26 mono MP3s of them in `apps/client/public/audio/water/` (700 KB, only loaded on
maps with water): `hit_*` a bullet, `drop_*` someone jumping in (or a grenade), `step_*` a leg going in, `out_*` climbing out, `drips` water running off you,
`wading` you walking through it (30 s).

## Footstep sounds: Kenney Impact Sounds (CC0)

Owner, 2026-12-13: synthesised footsteps were shrill and didn't sound like steps. Now recorded:
[Kenney Impact Sounds](https://kenney.nl/assets/impact-sounds) (CC0, 130 sounds). The zip is in
`assets-src/audio/kenney/`. The clips we use are converted to mono MP3 (Safari can't play Ogg reliably) in
`apps/client/public/audio/steps/` (35 files, ~200 KB, with License.txt).

| Surface | Recording |
|---|---|
| stone, concrete, tile, plaster | concrete footsteps |
| wood | wood footsteps |
| mud, grass | grass footsteps (pitched down), plus a soft impact layer in rain |
| sand | grass footsteps, slightly brighter. **Never the snow footsteps:** they crackle like a blown speaker (owner, 2026-12-13); removed from `public/` |
| sandbags | carpet footsteps |
| metal | concrete footsteps plus a light metal clink |

The playback approach follows Minecraft's *Presence Footsteps* mod (ideas only; none of its files):
- several takes per surface, never the same take twice in a row;
- per-step pitch and level jitter, with left and right feet slightly different;
- heavier steps when running and on landing;
- extra layers on some surfaces.

## Free option: Quaternius Ultimate Guns Pack (CC0)

[poly.pizza bundle](https://poly.pizza/bundle/Ultimate-Guns-Pack-cpgUfI4t2F): **CC0, FBX + GLB, untextured
flat-colour low-poly** (fits our flat-colour blocky style well). The poly.pizza bundle lists 25 models (Quaternius' own page says 40,
not reconciled): Assault Rifle ×3, Pistol ×4, Revolver ×3, Shotgun ×2, Shotgun Sawed-Off, Shotgun Short Stock,
SMG ×2, Sniper Rifle ×4, Bullpup, plus attachments Scope, Bipod, Tripod, Bayonet. **No knife, no grenades.**
Which real guns each model resembles (AK vs M4, AWP vs Scout) is unverified. We need to look at them.

Proposed mapping: 3 rifles → KV-47 / R4 Carbine / spare · Bullpup → BX Bullpup · 4 snipers → Longbow + Sparrow ·
shotguns → Breacher (pump) + Auto-12 · 2 SMGs → Buzz-5 + Hornet · pistols/revolvers → Hand Cannon, G-18, Whisper, Sixer.
**Build ourselves in the same flat style:** knives, frag, smoke, suppressor, red dot (all simple shapes).
Alternatively, take the knife and frag from fxcreator (free, CC-BY), but that's voxel, a style mismatch.

## Recommended combinations

- **Option C: free (owner asked 2026-12-12).** Quaternius Ultimate Guns Pack (CC0) for every gun + our own
  knife, grenades, suppressor and red dot in the same flat-colour style. Total $0, one consistent style, no licence risk.

- **Option A: all voxel (best fit for the blocky look).** miventech core + fxcreator (Glock, M3, red dot, grenades)
  + padadu extras. Total ≈ $2. **Only if miventech confirms commercial/web use in writing.**
- **Option B: verified licences only.** RenderHub (rifles, AWP, SMGs, pistols incl. USP-S, knife) + Styloo (semi-auto
  shotgun, grenades) + fxcreator M3 (pump). Total ≈ $11. It mixes three styles, so plan a palette/texture
  unification pass.

## Gaps we build ourselves (flat-colour low-poly, matching Quaternius)
Frag grenade · smoke grenade · suppressor (Whisper) · red dot / holo sight · knives (four, built in code since 2026-12-22: `render/Knives.ts`) ·
P90-style SMG (optional) · first-person arms/hands · all animations (procedural in code, as today).

## Credits
Keep `CREDITS.md` at the repo root listing every asset, author, licence and URL (required for CC-BY).

## Zombie voices: OpenGameArt CC0 packs (2026-12-15)

Owner: deep, dark, disturbing, "like Bodycam", not cliché groans. Seven CC0 packs from OpenGameArt (authors and links
in `apps/client/public/audio/zombies/License.txt` and CREDITS.md) are the raw material: 62 takes in four pools (moan,
growl, screech, death), mono MP3, trimmed and loudness-normalised by `scripts/convert-zombie-audio.sh <raw> <out>`
(~0.7 MB, loaded only in Zombies games). At runtime `audio/ZombieVoice.ts` puts every voice through a dark chain
(pitched down, mic saturation, chest boost, low-pass, some played backwards) and layers a procedural throat rattle,
torn-throat creak and ragged breathing. Styles are auditioned in the **Zombie Sound Lab** (`/zsounds.html`, dev);
the game uses `dark` until the owner picks.

**Variation without more files (round 11, owner: hordes repeated the same audio, even the same opening):** every voice
is built at playback: a take not used in the last 1.5 s (least-recent otherwise); a random slice of it (start up to a
third in, 55–100 % of the rest, short fades); a random "mouth" (formant peak 450–2400 Hz, ±6 dB); a random pitch
contour; and 35 % of the time a second take's slice cross-faded onto it. Five renders of the same take measured
uncorrelated (−0.08…0.10). Runner screams keep their g12 ending and vary only the start (skip up to 20 %, another wail's
opening blended in 35 % of the time), mouth and bend. Hordes add a murmur: short (0.25–0.7 s) fragments from random
zombies within 35 m, faster the more there are (cap 10 at once). Reversed takes are made on first use only (half the
decoded memory). All in `audio/ZombieVoice.ts` (`VARIATION`, `slice`, `grain`) and `ZombiesClient` (crowd).
