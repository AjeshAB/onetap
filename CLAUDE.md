# One Tap — notes for AI assistants

- **Start with `docs/NEXT.md`** (handoff: current state, next steps, testing tips). Then `docs/VISION.md` and `docs/ROADMAP.md`. Each milestone's scope is in `docs/trd/`.
- **`docs/PLAYBOOK.md`: how changes get made here** (maps, baking light, adding objects cheaply, models,
  sound, testing, screenshots, releasing, gotchas). Read it before gameplay, map or audio work.
- **`docs/ANIMATION.md`: how the hands, guns and knives are animated and modelled**, what the owner likes about them, and the
  tools that film and measure them (`scripts/hands/hands.mjs`). Read it before touching anything in first person.
- Gameplay and feel decisions belong to the owner and are recorded in `docs/design/` (WEAPONS, COMBAT_FEEL,
  GAME_MODES, ASSETS). Follow them; propose changes rather than silently deviating.
- **One Tap is the whole game** (ADR-0016): cut from BLOCKOPS on 2026-12-25. Code names stay `blockops` (`@blockops/shared`, `window.blockops`, storage keys).
- Positioning: a serious, polished shooter. Keep it readable and fair.
- **60 fps on a MacBook Air M4 is the hard requirement.** Check every change against `docs/PERFORMANCE.md` budgets.
- Code both client and server must agree on (movement, constants, maps, later physics setup) goes in
  `packages/shared` with no three.js or DOM imports.
- Units are metres, +Y up, yaw 0 = −Z. Don't allocate in per-frame/per-tick code.
- Record significant decisions as ADRs in `docs/adr/`. Update the roadmap checkboxes and TRD results when finishing work.
- Verify with `npm run typecheck`. `window.blockops` exposes the Game instance for console and scripted testing.
- **Releases:** every build pushed to the playtest server is a release. Bump the version in all four `package.json`
  files, move Unreleased in `CHANGELOG.md` into a new version, then tag and push (steps at the top of `CHANGELOG.md`).
