# ADR-0002 — Manual step-up instead of Rapier autostep

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

- **Status:** Accepted; the capsule, Rapier's character controller and the shape-cast step-up were replaced on 2026-12-22 (addendum 3)
- **Date:** 2026-12-11

## Context
Rapier 0.21's `KinematicCharacterController.enableAutostep()` returned zero movement when the player
walked into 0.4 m stairs on our static compound body (all map cuboids on one fixed rigid body).
We tried different min-width, snap-to-ground and slope settings, and none of them helped.

## Decision
Implement `Player.tryStepUp()`: when the player is grounded and horizontally blocked, shape-cast the capsule
up by `STEP_HEIGHT` (0.45 m), then forward by the desired move, then down. Accept the result if it lands on something
(normal.y ≥ 0.2, because edges give slanted normals), rises by at least 2 cm, and gets further than the blocked move.
The camera smooths over the rise.

## Consequences
- Deterministic and engine-query-only, so it can move to `packages/shared` for the server in M2.
- One to three extra shape casts per blocked tick. That's negligible.
- Revisit if a future Rapier version fixes autostep for this setup.

## Addendum (2026-12-11)
- The shape casts use `stopAtPenetration = false`. Otherwise a capsule that has sunk ~1 cm into the floor
  reports an immediate hit and the step-up fails intermittently.
- Related quirk: with the small downward "stick to ground" velocity, `computeColliderMovement` sometimes
  cancels a move because of the floor contact alone. `Player.tick` retries with `y = 0` when the move was
  blocked and every contact normal points up (`onlyFloorContacts()`).

## Addendum 2 (2026-12-12): our own grounded check; fixes "jumping next to an object sinks you"
- **Bug (long-standing):** jumping beside a crate / block / some walls stalled the jump, sank the player and could make
  jumping impossible. Two Rapier character-controller quirks, both made worse by trusting Rapier's flags:
  1. `computedGrounded()` turned **true mid-air** while rising beside a vertical face (contacts were only wall normals).
     We then zeroed the jump, Rapier's 0.35 m snap-to-ground yanked the player down, and the step-up "climbed" the wall.
  2. Moving **up or down while pressed against some walls** cancelled the whole move, vertical included (only wall
     contacts, no ceiling / floor). Our "bonked head" rule then killed the jump; falling players hung in the air.
- **Decision:** Rapier's grounded flag and snap-to-ground are no longer used (`disableSnapToGround`).
  - `groundProbe`: cast the capsule straight down; ground = a contact whose normal is at least 0.2 up (block maps only
    have flat floors and vertical walls, so slanted normals are edges, which must count). Only runs when not rising.
    It first counts a contact we're already touching (resting on a stair edge), then looks past wall contacts.
  - Our snap-to-ground: if on the ground last tick and not jumping, snap down up to `STEP_HEIGHT` (stairs / ramps down).
  - Quirk 2: when the vertical part is blocked with no ceiling (rising) / floor (falling, airborne only) contact, redo
    the move in two parts: vertical first, then horizontal from the new height.
  - Step-up never runs while rising, and moves at least 0.2 m forward so the round-bottomed capsule ends up on the
    step instead of balanced on its edge (it used to slide back off; only Rapier's loose grounded flag hid that).
  - Practice dummies are in the hitbox group: shots hit them, movement passes through (like other players; movement
    only collides with the map).
- **Verified** (Arena + Saffron, scripted): full jump (1.12 m) in the open, against walls, beside the 1.2 m block
  (now also jumpable onto), on the platform; stairs up on every lane in 34 ticks with 0 airborne ticks (sprint 28),
  stairs down with 0 airborne ticks, ramp up, walking off ledges falls normally, a real ceiling stops the jump
  (0.46 m under a 2.3 m slab); 64 s of wandering Saffron with 80 jumps: no hangs; online prediction 0.00 cm corrections.

## Addendum 3 (2026-12-22): our own collision with the map's boxes; fixes "stairs stop you when you walk diagonally"
- **Owner's bug:** W+A / W+D or any odd angle on stairs stopped you. Measured: between walls, 57 % of climbs were held
  up, the worst covering 11 to 14 % of what the same walk covers on a flat floor. As soon as you touched a side wall while
  on the steps, the step-up's single straight forward cast hit that wall, gave no gain, and nothing slid along it.
- **What other games do.** Minecraft moves a box, up / down first and then sideways, and if a move on the ground is
  blocked it tries again from up to 0.6 m higher, still sliding along walls. Quake 3 and CS do the same with 18 units
  (`PM_StepSlideMove`: up, slide, down), also in the air when there is a floor within a step under you.
- **Decision:** the player no longer uses Rapier's character controller. `physics/Solids.ts` holds exact maths for an
  upright cylinder against the map's boxes (Rapier only finds which boxes are near); `PlayerBody.tick` moves up / down,
  then sideways.
  - Ledges up to `MAX_STEP` (**0.6 m**, Minecraft's) are left out of the sideways move altogether, so they can't slow,
    stop or turn you, whatever the angle. Then you stand on the highest floor under you. If your head doesn't fit up
    there, that ledge is a wall.
  - The body is round seen from above (slides round corners, as before), flat underneath (a stair is under you or beside
    you, never half way: the capsule's round bottom caused most of the quirks above) and domed on top (as the capsule,
    so the same low roofs can be walked under).
  - In the air: a ledge you could walk onto from the floor under you never blocks you (jumping while running up stairs),
    otherwise a ledge up to 0.15 m over your feet counts as reached. A jump gets onto 1.25 m, as before.
  - Rotated boxes (Saffron's ramps, leaning trees, logs) are cut to the height range in question. All map colliders must
    be boxes; another shape throws.
- **0.6 m, not 0.45:** `STEP_HEIGHT` said 0.45 but the capsule's round bottom rode up 0.6 m ledges 92 % of the time and
  0.7 m ones 69 %. 0.6 keeps everything that worked and makes it certain. `STEP_HEIGHT` (0.45) stays the maps' and the
  bots' nav's idea of a step, so bot and horde routes are unchanged.
- **Side effect:** the old step-up shoved you at least 0.2 m forward per step, so stairs were climbed at about 10 m/s
  walking. Now it's the same speed as on the flat (6.25 walk, 8.45 sprint).
- **Camera:** glides down steps as well as up (`TickEvents.stepped` is signed), kept out of low roofs.
- **Results:** stairs held up 1301 of 7920 runs before, 0 now; jumping up stairs covered 70 % of the flat distance, now
  as much as on the flat; every walk and jump link of the nav grids the old body could do still works, plus 156 on
  Saffron and 758 on Mudline that it couldn't; replayed inputs match the server's bit for bit; about 2 µs per tick
  instead of 30 to 50.
- **Test:** `npx tsx scripts/movement-test.ts` (4 s) after touching `PlayerBody.ts`, `Solids.ts` or `movement.ts`.
