# Where things stand

One Tap is the whole game since 2026-12-25 ([ADR-0016](adr/0016-one-tap-only.md)). It plays from start to end: matchmaking, hosting, practice,
bots, replays, map vote. Nothing is half done.

**Next:** the open points in [ROADMAP.md](ROADMAP.md).

## Good to know

- The rules: `packages/shared/src/onetap.ts`; what they mean and who decided them: [GAME_MODES.md](design/GAME_MODES.md).
- Everyone is a team of one: `ffaTeam(id)` = 100 + id.
- Attachments: what fits where in `packages/shared/src/weapons/attachments.ts`, what they do in [WEAPONS.md](design/WEAPONS.md#attachments).
- Practice plays by the same rules as a match.
- A new kind of message needs a handler on both sides: Colyseus drops a client that sends a type the room doesn't know.
- Replays carry a version of their map and of the messages: recordings from before 2026-12-25 don't play.
- How changes get made and all the tests: [PLAYBOOK.md](PLAYBOOK.md).
- `npm run dev`, then http://localhost:5174. Tests against it use private rooms of their own, never Find Match.
