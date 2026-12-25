# ADR-0016: One Tap is the whole game

- **Status:** accepted
- **Date:** 2026-12-25

## Context

BLOCKOPS had four modes, four maps, 15 guns, grenades and attachments. The owner wants a game that is only One Tap.

## Decision

Everything One Tap doesn't use is deleted, not hidden: code, models, sounds, tools and tests. The rules stay in `onetap.ts`
([ADR-0015](0015-rules-per-match.md)) but no longer share the server with others: weapon numbers and the protocol lost what only the other modes needed.
Names inside the code stay `blockops`: players don't see them, and settings already saved in browsers keep working.

## Consequences

- Less to load, less to test. The message format changed, so older replays don't play.
- Bringing back a mode means taking it from BLOCKOPS and adapting it.
- Attachments came back the same day ([ADR-0017](0017-attachments-return.md)).
- Some recordings of removed guns are still inside the two big sound files, which are cut as a whole.
