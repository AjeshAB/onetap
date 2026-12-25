# ADR-0011: Free-for-all is a team of one each

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

- **Status:** accepted
- **Date:** 2026-12-22

## Context

Gun Game is the first mode where everyone is against everyone. Damage, spawns, name tags, kill feed colours, bots, spectating,
the scoreboard and the results all ask one question: is this player on my team?

## Decision

In a free-for-all, each player gets a team number of their own, `ffaTeam(id) = 100 + id`. Nothing that compares two teams has to know
about the mode. The winner of a match is still a team number.

- Code that uses a team as an index (`scores[team]`, `TEAMS[team]`) is for 0 and 1 only; free-for-all has its own branch there.
- `MatchMsg.gun` tells the client that it's Gun Game; `RosterEntry.step` is everyone's place on the ladder. `scores[0]` is the
  furthest step, so the club's DJ can follow it like a score.
- Spawns come from the map's `ffa` list, not from the teams' yards. A map can host the mode when it has that list.
- The server decides what's in your hands. On a level-up it sends `gun` with the new loadout and ignores the slot you ask for until
  your first input that has the new gun up, because inputs already on their way still ask for the old one.

## Consequences

- A plain free-for-all mode needs rules and a scoreboard, no new plumbing.
- Up to 16 different team numbers go over the wire; colours must not come from the team number (they don't: the enemy is red, you are you).
