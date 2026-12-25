# Attachments return: design

**Status:** design approved by the owner in chat, 2026-12-25. Reverses part of [ADR-0016](../../adr/0016-one-tap-only.md).

## Why

The owner wants gun modification back. It was cut with everything else One Tap didn't use.

## What comes back

| Gun | Sight | Suppressor | Laser or light |
|---|---|---|---|
| Longbow, Sparrow | own scope | none | Red Laser, Blue Laser, Flashlight, Compact Light |
| Service, Whisper, G-18 | Micro Dot | yes | Red Laser, Blue Laser, Compact Light |
| Hand Cannon, Sixer | Micro Dot | none | Red Laser, Blue Laser, Compact Light |

- **LOADOUT:** each gun has a MODIFY button: live preview, what each part changes, Micro Dot shapes and colours. Saved per gun.
- **Matches:** others see your parts, and your beam or light while it is on. A sight changes at once. A suppressor, laser or light
  counts from the next spawn, or at once within 10 s of spawning if you haven't fired.
- **Suppressor:** quieter, no muzzle flash, fainter tracer, bots hear it from 25 m. Damage 32 → 28 (Service), 34 → 30 (Whisper), 25 → 22 (G-18).
  Only the Whisper also gets more accurate. A headshot still kills.
- **Laser:** shots without aiming spread 20% less, only while it is on. This helps no-scopes too; the beam gives you away.
- **Lights and the Micro Dot** change no numbers.
- **`T`** switches the laser or light. It starts on, and can be changed under CONTROLS.

## Not coming back

(Overruled the same day by the owner: the 2× sight did come back, for the pistols. See `docs/design/WEAPONS.md`.)

Grips, the Holo Hood, the 2× sight, and the guns and modes they were for. Bots carry no parts.

## Constraints

60 fps on a MacBook Air M4, within `docs/PERFORMANCE.md`. Looks and numbers are the owner's old, tuned ones.

## Approaches

1. **Adapt the old code to today's game (picked).** Keeps the tuning, takes only what these seven guns need.
2. Revert the removal. Brings back the modes, maps and guns that were cut with it.
3. Write it new. Cleanest code, but the fit of every part on every gun would have to be tuned again.

## The builder's calls

- The client sends its choices **per gun**, not per slot. A gun you've picked for your next life can't lend its parts to the one in your hands.
- Others are shown what the server has **applied**, not what you've asked for.
- Replays recorded before this keep playing, without parts: the new fields are optional and the format number stays 2.
