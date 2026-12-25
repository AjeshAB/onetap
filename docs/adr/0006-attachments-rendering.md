# ADR-0006 — Attachments: lens-shader optics, baked model fixes, shader flashlights

- **Status:** Accepted (refines [ADR-0005](0005-scope-rendering.md) for 1–2× optics)
- **Date:** 2026-12-12

## Context
M4 weapon customization added optics, suppressors, grips, lasers and flashlights from the Pichuliru "Gun Attachments"
pack (CC0). Three technical questions came up while tuning them with the owner:

1. **1–2× optics.** The full-screen 2× overlay from ADR-0005 felt wrong for low-power sights (the owner disliked it).
   Bodycam's devs described a cheap shader trick for "real" lenses.
2. **Fixing the pack's models.** Built-in reticles, misplaced glass, wrong widths and colours needed changing. Patching
   them at load time spread asset fixes through the code. The owner asked for fixes to live in the models themselves.
3. **Flashlights on baked maps.** Saffron uses baked lightmaps on unlit materials, which ignore three.js lights.

## Decision
1. **Lens shader, no second scene render.** Each frame, after the world (and the optic's own housing, on viewmodel
   layer 1) is drawn, the framebuffer is copied into a texture once (`copyFramebufferToTexture`). The optic's glass is
   drawn with a shader that samples that copy at its own screen position, zoomed around the screen centre for 2×, with a
   mild fisheye. 1× glass gets a subtle Fresnel reflection / tint / rim so it reads as glass. Reticles sit at the exact
   screen centre: a HUD SVG for 1× sights, drawn in the lens shader for 2×. The 4× / 6× scopes were dropped (owner:
   1–2× only); snipers keep the ADR-0005 overlay. Sniper scopes (2026-12-13) use the same lens on their eyepiece at
   the scope's own magnification (4× Longbow, 2.5× Sparrow) only during the aim-in transition; the overlay still takes
   over at full aim. Their rear glass is baked into a window 60% of the eyepiece (`scripts/chunkify-weapons.mjs`,
   `rearGlass`; the models' own is too tiny) and the lens draws only the octagon inside it (matching the low-poly tube), so it stays within the scope.
2. **Model fixes are baked into the files.** `scripts/fix-attachments.mjs` reads the untouched originals in
   `assets-src/weapons/pichuliru/` and writes the served GLBs: removes built-in reticles, moves misplaced glass, narrows
   or thickens models, recolours (the R4's gun colours, muted accents) and drops unused models. Code only handles
   rendering (glass → lens), native orientation and placement on each gun.
3. **Flashlights are a shader term on map materials.** Every map material gets a small spotlight calculation
   (`onBeforeCompile`), added on top of baked or dynamic light, for up to 4 lights (yours plus the nearest others').
   No shadows (short range). Other players' beams are soft camera-facing light shafts.

## Consequences
- One framebuffer copy per frame while an optic is in hand, and a few ALU per lens / map pixel. Fits the M4 Air budget.
- Lens view = world + optic housing only, so the tube interior and iron sights never show through the glass.
- Re-run `npm run assets:attachments` after changing `FIXES`, then commit the regenerated GLBs.
- Per-gun colours are baked too: `THEMES` writes `attachments/<gun>/` sets in a gun's colours (one shared `grey` set for the Quaternius guns);
  `VARIANTS` can build per-gun model variants (unused). The client picks a set with `WeaponVisual.attTheme`. ~40 KB per model per gun.
- Flashlight light can leak slightly through thin walls at close range (no shadows): accepted trade-off.

## In One Tap (2026-12-25)

Taken back from BLOCKOPS with [ADR-0017](0017-attachments-return.md). Still true: the lens for the Micro Dot, the Combat 2× and the scopes' eyepieces, and the light
of flashlights in the map's shader, now one term with the light of shots (`render/ShotLights.ts`). The HUD draws the 2×'s reticle too. Gone: grips. The models came
over finished: `fix-attachments.mjs`, `assets:attachments` and the originals are in BLOCKOPS (branch `one-tap`), not here.
