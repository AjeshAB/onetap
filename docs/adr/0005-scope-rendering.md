# ADR-0005 — Scopes: overlay first, picture-in-picture later

- **Status:** Accepted
- **Date:** 2026-12-12

## Context
Snipers (and later 2×/4× optics) need magnified aiming. "Real" scopes, which show a magnified image only
inside the lens while the rest of the screen stays at normal zoom (as in Bodycam or Tarkov), need a second
render of the scene (render target) or a screen-space shader trick. That puts the 60 fps budget on the
MacBook Air M4 at risk before we know the cost of real assets.

## Decision
- **Dot sights / holo / irons:** 3D sight geometry on the weapon with an emissive reticle. Always active, no extra cost.
- **Magnified scopes:** a **full-screen overlay**: a scope image (black vignette + reticle), camera FOV zoom,
  viewmodel hidden, scope sway when moving. One scene render, as today.
- **Later research:** picture-in-picture scopes, done either as a low-resolution render target drawn only while
  aiming down sights, or as a lens shader that samples a magnified region of the main frame (cheap but fakes parallax). Evaluate once
  the real asset budget is measured.

## Consequences
- Scopes are cheap and readable now, which suits the casual audience.
- The scope look is classic CS-style rather than modern "realistic".
- The weapon definition carries a `scope` field (`none | dot | overlay`, with zoom levels), so switching
  the implementation later doesn't change the content.

## Update, 2026-12-25

The owner wanted the scope to look like a Roblox one-shot game's: a clear round glass with a hair-thin cross, and the world around it
dimmed instead of black. Still the overlay, one scene render (`#scope` in `style.css`). You can now make out what moves beside the glass.
