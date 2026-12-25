# Changelog

One Tap is cut from [BLOCKOPS](https://github.com/Bad-Astronomer/Block-Ops) v1.10; what happened before that is in its changelog.

**Cutting a release:**
1. `npm version X.Y.Z --workspaces --include-workspace-root --no-git-tag-version`
2. Move the Unreleased items into a new section for that version.
3. Commit, tag it (`git tag -a vX.Y.Z -m "One Tap vX.Y.Z: ..."`) and push the tag.

## Unreleased

- **Modify your guns:** click a gun on the LOADOUT tab. A Micro Dot or a 2× zoom scope and a laser or light for every sidearm, a suppressor for the Service, the
  Whisper and the G-18, a laser or light for the snipers. Every gun remembers its parts, and everyone in the match sees them.
- **T** switches your laser or light on and off (change the key in Settings).
- **New sniper scope:** a clear round glass with a hair-thin cross, and the world around it dimmed instead of black.

## 1.11.0 (2026-12-25)

- **The game is One Tap now.** New name, and yellow instead of red. Red is left for damage, low health and errors.
- **One Tap is the only mode:** snipers, sidearms and knives, everyone for themselves. Any sniper hit kills, a sidearm needs the head, a stab
  kills from any side. No reloading, half the gravity, a wider view.
- **Gone:** Team Deathmatch, Gun Game and Zombies; the maps Mudline and Meridian; rifles, SMGs, shotguns and the Twins; grenades; sights,
  suppressors, grips, lasers and flashlights; the team outfit.
- **Mouse sensitivity** goes from 0.01 to 10, on Valorant's scale. Your old setting is carried over.
- **Change your keys** in Settings: two per action, mouse buttons too. The hints show the ones you picked.
- **Hosting with Docker:** one container, also in GitHub Packages (README, "Hosting with Docker").
- **Fixed:** the club's music on Afterhours stayed silent in One Tap.
- Replays recorded in the old modes no longer play.
