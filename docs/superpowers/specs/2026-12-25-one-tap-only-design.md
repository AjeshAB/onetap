# The game becomes One Tap

Approved 2026-12-25. Branch `one-tap-only`, from `one-tap`. `main` and `one-tap` keep the full game.

**Why:** the game is to be one thing, One Tap, not a mode among others.

## What changes
- **Name:** "One Tap" wherever players see it (tab title, loading screen, menus, README). Internal names (`@blockops/shared`,
  `window.blockops`, storage keys) stay.
- **Mode:** One Tap only. Team Deathmatch, Gun Game and Zombies are deleted, with their code, models, sounds, tools and tests.
- **Maps:** Saffron and Afterhours stay (and the practice range, if it stands alone). Mudline and Meridian are deleted, with the
  sea, the cargo and the storm that only they use.
- **Weapons:** Longbow, Sparrow, Service, Whisper, G-18, Hand Cannon, Sixer and the four knives stay. Rifles, shotguns, SMGs, the
  Twins and grenades are deleted.
- **Gun modification:** deleted. Every gun has its standard look and numbers.
- **Colour:** the red accent of menus and HUD becomes yellow (about #F5C518) on the same dark background. Damage, low health
  and errors stay red.

## Approaches
A: delete for real (picked). B: only take it out of the menus: quicker and easier to merge with the original game, but the code stays.

## Order
Each step ends with a clean typecheck, passing One Tap tests and a commit: what's offered (server and menu), Zombies with its two maps,
TDM and Gun Game, weapons and grenades, gun modification, name and colour, docs and leftover assets.

## Not in this
No push, merge, version bump or release. The rules of One Tap don't change.
