# Arsenal design (living document)

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades or guns that aren't in the game, that is history: the rest still holds.

Owner decisions from 2026-12-12. **Update (later on 2026-12-12): the owner wants the guns to feel like CS 1.6 /
Condition Zero, so weapons now use the real CS numbers and recoil/spread model.** Full data, formulas and the
weapon mapping: [CS16_REFERENCE.md](CS16_REFERENCE.md). That file wins where this one disagrees; the roster tables
below are the older adapted numbers, kept for names/roles until M4 ports each gun from the reference.
Still ours: 100 HP with regenerating health, everyone treated as wearing kevlar + helmet, Shift sprint, RMB aim.
Every number will be tuned live with the in-game tuning panel (F4) and stored in `@blockops/shared`
weapon definitions. Names are placeholders. Rename freely.

> **Models:** do **not** hand-build detailed gun models. We source a low-poly/voxel asset pack
> (see [ASSETS.md](ASSETS.md)) and only build the gaps ourselves to match its style.
> Until then, guns stay as simple box stand-ins.

## Loadout

| Slot | Key | Contents |
|---|---|---|
| Primary | `1` | Longbow / Sparrow |
| Secondary | `2` | Service / Whisper / G-18 / Hand Cannon / Sixer |
| Melee | `3` | butterfly knife (default) / combat knife / tanto / tomahawk |

- Loadout is picked on the death/spawn screen and remembered between matches. **No team restrictions.**
  If a weapon is unpopular, the group can agree not to use it. A host-side "weapon ban" room setting is a possible later addition.
- Other keys: `Q` last weapon, mouse wheel cycles, `V` fire-mode toggle, `R` reload, `Z` toggle aim, `T` laser or light. Parts: see [Attachments](#attachments).

## Fire modes

Every automatic weapon can toggle with `V`: **auto ↔ semi**, or **auto ↔ burst** where the real gun has burst.
The current mode shows next to the ammo counter.

## Recoil: CS 1.6 view punch + accuracy (replaces the learnable-pattern design)

- **CS 1.6 KickBack:** each shot kicks the view up and to one side (random side flips), capped per gun; the kick fades
  by itself (HL `PM_DropPunchAngle`). Bullets go where view + kick points.
- **Accuracy:** rifles stay accurate for the first few bullets, then spread jumps (shots-fired model); pistols get less
  accurate the faster you click (time-based). Moving, jumping and (for some guns) crouching change spread per CS.
- All randomness uses the shared seeded RNG, so the **server computes exactly the same bullet directions** as the client.
- The old learnable-pattern design (CS:GO style) was replaced at the owner's request on 2026-12-12.

## Hit zones

| Zone | Multiplier (CS) | Notes |
|---|---|---|
| Head | **×2.5** (balance pass; CS is ×4) | Exceptions: AWP kills in one hit anywhere, Scout one-hit headshot |
| Chest (and arms) | ×1.0 | |
| Stomach | ×1.25 | |
| Legs | ×0.75 | not covered by armor |

Armor: everyone is treated as wearing kevlar + helmet (CS damage × 0.5 × the gun's armor ratio on head/chest/stomach).
Damage also falls off with distance (CS range modifier per 12.5 m).

## Roster v1

TTK = shots to kill at 100 HP, at close/mid range. B = body, H = head.

### Snipers (scope overlay, see "Optics")

| Name | Based on | Dmg | Fire interval | Mag | TTK | Notes |
|---|---|---|---|---|---|---|
| **Longbow** | AWP / Operator (CS: 115 dmg, 1.45 s) | 120 | 1.5 s bolt | 5 | **1 hit anywhere** | Slow, heavy (move ×0.85, scoped ×0.55), 2 zoom levels |
| **Sparrow** | Scout / SSG (CS: 75 dmg, 1.25 s) | 55 | 1.1 s bolt | 10 | **1H · 2B** | Light (move ×1.0), accurate while moving slowly |

Scoped snipers are inaccurate when not scoped (no-scopes are a fun gamble, not reliable).

### Pistols

| Name | Based on | Dmg | Fire interval | Mag | Modes | TTK | Notes |
|---|---|---|---|---|---|---|---|
| **Sixer** | Revolver (R8-ish) | 60 | 0.45 s | 6 | semi | 2B · 1H | Slow, punchy |
| **Service** (M3 default secondary) | generic 9 mm | 28 | 0.15 s | 12 | semi | 4B · 2H | Added 2026-12-12 at the owner's request; default numbers, tune with F4 |
| **Hand Cannon** | Desert Eagle (CS: 54 dmg) | 50 | 0.3 s | 7 | semi | 2B · 1H | Big recoil, rewards aim |
| **Whisper** | USP-S / silenced USP (CS CZ) | 30 / 34 | 0.15 s | 12 | Barrel slot: suppressor | 4B · 2H | **Suppressor on: better accuracy, quieter, slightly fainter tracer, slightly less damage** |
| **G-18** | Glock-18 (CS: 25 dmg, burst) | 22 | 0.12 s | 20 | semi/burst-3 | 5B · 2H | Burst is deadly up close |
| **Twins** | CS dual pistols (Dual Elites: 36 dmg) | 30 | 0.12 s | 30 (15 + 15) | auto (they alternate) | 4B · 1H | A pistol in each hand; never aims. See below |

#### The Twins (owner, 2026-12-16)

A secondary in every mode, and in Zombies the late-game secondary upgrade (people keep their primary's ammo and switch
to the pistol; late in a game chewing through the horde matters more than ammo).
- **Hold to fire**: the guns alternate right, left, about 480 a minute. **Right-click fires both at once** (2 rounds,
  then 0.32 s). **No aiming at all** (no zoom, no optic slot): the fire rate is paid for in accuracy.
- **"Not too strong in TDM"** (owner): 30 damage (CS 36), armor ratio 1.3 (the single pistols 1.5), range modifier 0.75,
  walk 245, and pistol accuracy that falls apart within six rounds of holding the trigger (spread 0.012 → 0.045).
- **Reload ~3.5 s** (CS 4.5). Always both. Since 2026-12-23 (_waiting for the owner's OK_): both empty mags are flicked
  out, both guns go down to the belt, two full mags fly up through the middle and each gun is swept in onto its own in
  the air (left, then right, a slide snap each), then once round the fingers. Before: down off screen and back up, one
  at a time.
- **Rail: the Compact Light on the right gun** (owner, after trying it: "lasers are just weird", so no laser pairs).
  No suppressor (owner). The HUD shows each gun's rounds (left | right).
- **Look** (owner, after trying it: "maximum coolness"): **Pistol_2** from the Ultimate Gun Pack (the Service's outline in silver and wood; owner: the silver Pistol_4 had an extended mag, and every other pistol in the packs is already in use) (was Pistol_4,
  brightened to read as silver), 0.18 m, the single pistols' size (owner, after trying 0.25, 0.163 and 0.2). Held **canted in, top towards the middle,
  and turned in towards the crosshair** (both in first person and as others see you); each shot flips its own gun's
  muzzle up and snaps the cant a little further; drawing them twirls both once round the trigger guard (0.45 s, was 0.3 to 0.4: that was too fast to follow).
- Others see a pistol in each hand, canted the same way.

### Melee

| Name | Attack | Dmg | Notes |
|---|---|---|---|
| **Any knife** | LMB slash | 40 | fast (0.4 s), 3-hit kill |
| | RMB stab | 65 | slow (1.1 s), **backstab = instant kill** |
| | | | Holding the knife: move ×1.1 (fastest) |

### Knives (owner, 2026-12-22)

The owner hated the karambit, so it's gone. Four knives instead, picked in the loadout; **the butterfly is the default**. They all hit
the same (one set of numbers, `KNIFE` in `defs.ts`): which one you carry is only how it looks and moves. "We need maximum coolness in animations."

| Knife | How it moves | F: show it off |
|---|---|---|
| **Butterfly** | Always opening, shutting, fanning; the loose handle never quite stops | Shut, fanned, thrown, caught |
| **Combat knife** | Short, hard, close; comes up in a reverse grip and flips over into the fist. The stab goes in, twists, comes out | Both sides, the reverse grip, a double flip |
| **Tanto** | A sword, handled like one: drawn into a cut, across, back up, then both hands down from overhead; stillness after each. The stab is driven home with the left palm. After a kill the blood is wiped off on the left sleeve | Upright in the light, laid level, both sides, one cut through the air |
| **Tomahawk** | Heavy: it swings you as much as you swing it. Its big swing is both hands from overhead, buried and wrenched out | Both faces, two turns round the finger, a high throw |

- **The show never costs you a hit.** The server hits the moment you click; every strike is across the screen in about
  0.2 s, and a new swing cuts any animation short.
- **It lands** (2026-12-23): on somebody or on a wall the blade sticks for 0.055 s, the picture jolts, and the sound comes when the
  blade gets there. A wall gets a cut in it, chips, and sparks if it's steel. Before, a knife on a wall did nothing at all.
- **Running** (owner, 2026-12-23: "the blade should face outwards, the hand curled inwards like a body block, the tip of the blade going into
  the left side of the screen while slight hand stays in the right"): a guard, `GUARD` in `render/KnifeMoves.ts`. The forearm slopes up across you
  from the lower right and the knife goes on up to the left (owner: "the hand should slope up and the knifes should too"), edge down, the
  crosshair clear. The forearm always runs in one line with the knife and
  rolls with it (owner: "make the hand angle align with the knife angle"; `inLine` in `FirstPersonArms.ts`), a bit slimmer than usual. One arm: a second hand covered the blade wherever it went.
  How much of it shows follows your speed, and the hand trails behind how you move on a spring (`stepRun` in `render/Viewmodel.ts`), so a
  jump keeps it and a landing dips it; the sway is mostly side to side, in time with your steps. Turned down before it: arms that slowed
  down in the air, a flip into another grip, the usual grip swaying, arms pumping. Grenades are held in the same way, upright.
- **The edge goes first, on all four** (owner, 2026-12-23: "the blade is not in the direction of the swing, use the learning from our katana there"). Every
  cut stays in one plane, the blade is turned over before it comes back, the forearm lines up with it for the swing (the `line` channel) and the fist
  stays low. Before, the butterfly and the combat knife came back with the back of the blade in front, and the tomahawk with its spike.
  The edge is within about 15° of where it's going when it crosses the middle of the screen.
- **The tanto is swung by the arm, never by the wrist** (owner, 2026-12-23: "the blade's angle changes wrt the arm, which means to my human eye
  its the wrist moving, which is never good practice in swinging a blade and looks wrong"). Forearm and blade are one line in everything it does
  (`straight` in `KnifeMoves.ts`); between cuts the arm turns over along its own length. Every cut stays in one plane with the edge in front:
  its moves are written as poses (where the fist is, where the blade points, where the edge looks) in `render/SwingPath.ts`. A next cut goes on from where the last one
  ended; once the hand is on its way home, the set starts over.
  **Of the hand, only the tip of the fist shows** (owner, 2026-12-23: "too much of the hand during the swings, the hand should be barely there like
  only the tip"): the fist stays at the bottom edge of the screen and the blade does the travelling, like a wiper. The one exception is the
  sleeve in the wipe.
- **Blood on the blade** after a kill (owner, 2026-12-23), all four, in blocky specks: a kill covers about half of the blade ("a kill should almost max out
  the blood"), a second one is the most there is (`FIRST`, `MOST` in `render/KnifeBlood.ts`; the first try had more and was too much). It's bright and wet at first (owner:
  "too dark and dried up for a fresh kill"), starts to dry after 3 s, and is gone after 10. The tanto's comes off on the sleeve instead, clean up to where the forearm has been, and then the light runs along it. If you
  swing before it's done, what's left fades like the others'. Only on the knife in your own hand (or whoever's eyes you watch through).
- **Their colours are the guns'** (owner, 2026-12-23: "the models themselves feel a little lighter than the rest of the guns"): grips like the guns' bodies, steel like
  their slides, only the ground edges a step brighter.
- **A kill has its own move** once the blade is back. Others see it too: the knife goes once round the hand.
- **In Zombies you're dealt a combat knife or a tomahawk** (owner, 2026-12-23), not the one from your loadout: ZOMBIES.md, decision 126.
- **F** with the knife in hand shows it off (in a Zombies break F also readies you up).
- **No trail on swings, stabs or draws** (owner, 2026-12-22: "drop the smearing"). Only the full spins after a kill and on F leave a grey arc: `trail` on the move.
- **Code:** models `render/Knives.ts` (built in code), first-person moves as data in `render/KnifeMoves.ts` (cuts and stabs as poses, `render/SwingPath.ts`),
  played by `render/HandMoves.ts`; the trail is `render/KnifeTrail.ts`, the blood `render/KnifeBlood.ts` (in the knives' own shader, built while the game loads). The guns' Gun Game flourishes (`render/GunFlourishes.ts`) use the same player.

### Guns in your hands (owner, 2026-12-22 and 23)

"Overhaul the existing ones like reload etc", "hyperpunchy", then: "some animations like the revolver reload flick the guns too
fast [...] ensure that no animation is too fast". Every gun has moving parts now (magazine, slide or bolt, handle, pump, cylinder; cut out
of the models as they load, `render/GunParts.ts`), hands that really work them, empties and cases that fall out (`render/Drops.ts`), and moves
of its own: a reload with rounds left, one from empty, a draw, F to look it over, and what it does after a shot.

| Gun | Reload | From empty | F |
|---|---|---|---|
| KV-47 | Rocked out, a new one rocked in, a pat | The new magazine knocks the old one out, then the handle | Both sides, a look into the chamber |
| R4 | Straight out, straight in, a slap that ends holding the gun | It drops by itself; the slap hits the bolt catch | The magazine out for a look, slapped back |
| BX | Muzzle up, changed behind the grip, a slap | Then the handle by the muzzle, let fly | Over and back |
| Buzz-5 | Out, in, a pat | Handle locked back first, slapped down at the end | Both sides |
| Hornet | The new magazine flips over in the hand | Flicked empty with a turn of the wrist | Round the finger, twice |
| Breacher | Shells by thumb, belly up, held still | The same, then the pump | Pump eased back, rammed home |
| Auto-12 | Shells by thumb | The same, then the handle | Side on, then the handle eased back |
| Longbow, Sparrow | Magazine changed, a pat | The old one drops, then the bolt | The bolt opened for a look at the round |
| Service | Full one in, a pat | The thumb on the catch, a flick | Both sides, the slide drawn back a finger's width |
| Whisper | Quiet, no show | The slide let home by hand | Slow, both sides |
| G-18 | Quick | Hand over the top | Round the finger, twice |
| Hand Cannon | Heavy | The slide yanked | Weighed in the hand, the slide hauled back |
| Sixer | Cylinder out, cases dumped, rounds in one by one, shut with the wrist, once round the finger | The same | The cylinder spun, shut, round the finger |
| Twins | See above | | Laid over, then round the fingers one after the other |

- **After the owner tried it** (2026-12-23, "this is absolutely amazing"): the pistols' magazines are drawn at a real one's size next to
  the blocky hand (`pistolMag`: a small one hidden in the grip, a big one in the hand or falling, no rounds in an empty one). Closed, the
  Sixer's cylinder no longer has a black edge. The BX reloads with its right hand on the far side of the grip and that arm
  behind the gun (owner: "move the hand behind the gun for the reloads"; the way the gun turns stays as it was, a version held across the body was
  turned down). The hand changes sides below the picture, and the left hand gets to the magazine and back down there too (`farSide`, `dip` in `render/GunMoves.ts`).
- **Nothing about the fight changed:** reload times, when you can fire, damage, recoil. Firing, switching and swinging cut any move dead, on
  the same frame. Shotguns and the Sixer fire at any point of their reload.
- **How fast anything may move** (owner, 2026-12-23), looked at frame by frame at 180 Hz for every move of every gun and knife:

  | What | At most, per 60 Hz frame |
  |---|---|
  | Turning a gun, handling | about 12° |
  | A full spin | about 16° (one turn takes half a second) |
  | The middle of a knife's strike | about 19° |
  | A hand or a part across the screen | about 15 % of the screen's height |

  What made the Sixer flick: a move that ended a full turn round went all the way *back* in its last tenth of a second. A full turn is the
  same pose, so now it's simply home (`TURNS` in `HandMoves.ts`). The Sixer's finish went from 75° a frame to 14°.
- **Code:** moves are data, `render/GunMoves.ts` (storyboards: at this time, this pose) played by `render/HandMoves.ts`. How they're made, and the tools that
  film and measure them: [ANIMATION.md](../ANIMATION.md).

## Movement speed by weapon held

CS max speed / 250: knife and pistols 1.0 (6.25 m/s), AK 0.884, M4 0.92, AWP 0.84 (scoped 0.6), Scout 1.04, P90 0.98.
Shift sprint (ours) is ≈1.35× on top. Implemented for the M3 loadout (`speedMulOf` in defs.ts).

## Optics

- **1× sights and 2× optics:** real 3D sights on the gun with a **lens shader** (ADR-0006): the glass shows the world
  behind it (2× zoomed, with a mild fisheye, only inside the lens), and the reticle sits at the exact screen centre.
- **Snipers:** a clear round glass with a hair-thin cross, the world around it dimmed (owner, 2026-12-25, after a picture of a Roblox one-shot game;
  [ADR-0005](../adr/0005-scope-rendering.md)).
- **No 4× / 6× scopes** on rifles (owner: 1–2× only).
- **The 2× was for rifles only** (owner, 2026-12-23). One Tap has no rifles, and since 2026-12-25 its pistols take it (owner).
- **Three sights, not eight** (owner's audit, 2026-12-23): "They should look like they belong", "All guns dont have to support all sights", "A few
  varieties is good enough". Box Reflex, Tall Reflex, Holo Square and Prism 2× were as wide as the guns or stood on legs, so they went. The Micro Dot
  and the Combat 2× are our own models (`render/Sights.ts`), in the R4's colours on every gun ("no deep blacks / high contrasty colors"); on the KV-47 and the BX the 2× is 20% smaller
  than on the R4, because they are held closer to you (`opticScale`; "comically large on the ak and bullpup, but good on the M4"); the 2× is
  10.3 cm long (owner, after trying 7.5, 8.5 and 9.35), its glass sits inside the eyepiece, and the bend at the edge of the lens stays mild ("it was just right before"); the Holo Hood lost its
  feet and the lever that stuck out on its left, so its body lies on the gun (owner: "it can be significantly lowered"). On the R4 it can't go lower: the gun's rear block touches
  the bottom of its window.

## Attachments

Back since 2026-12-25 (owner; [ADR-0017](../adr/0017-attachments-return.md)). The numbers and the fit are the owner's from BLOCKOPS.

| Gun | Sight | Suppressor | Laser or light |
|---|---|---|---|
| Longbow, Sparrow | own scope | none | Red Laser, Blue Laser, Flashlight, Compact Light |
| Service, Whisper, G-18 | Micro Dot, Combat 2× | yes | Red Laser, Blue Laser, Compact Light |
| Hand Cannon, Sixer | Micro Dot, Combat 2× | none | Red Laser, Blue Laser, Compact Light |

- **MODIFY** on the LOADOUT tab: click a gun. SWAP (or `F`) picks another one. Each gun remembers its own parts.
- **Suppressor:** quiet (nobody hears it past 40 m, bots past 25 m), no flash, a fainter tracer. Damage 32 → 28 (Service), 34 → 30 (Whisper), 25 → 22 (G-18). Only the
  Whisper gets more accurate too. A headshot still kills.
- **Laser:** shots without aiming spread 20% less while it is on. Everyone sees the beam; it ends at the first wall or player. **Lights and the Micro Dot** change no numbers.
- **Combat 2×** (owner, 2026-12-25: a zoom scope for the pistols): 2× inside the glass, the view around it as with the Micro Dot. Aiming in is 10% slower.
- **When a change counts:** a sight at once; a suppressor, laser or light within 10 s of spawning if you haven't fired, otherwise with your next life.
- **`T`** switches the laser or light. It starts on.
- **A laser never leaves its gun:** yours starts on the line from your eye through the part you see, 0.9 m out, but at most half the way to a wall (`game/Rails.ts`).
- **Reticles** of both sights: seven shapes in four colours, only you see them.
- **Looks:** the parts take the gun's own colours; suppressors stay black.

## Mouse sensitivity (owner, 2026-12-25)

0.01 to 10, on Valorant's scale: one count of the mouse turns you 0.07° times the value (`apps/client/src/ui/sensitivity.ts`). There is a slider and a
box for an exact number. Saved values from before were converted once (× 0.9004), so nobody's aim changed; the old default of 1.6 is 1.44 now.
Aiming down sights slows down with the zoom as before, which is not the same as Valorant's scoped sensitivity.

## One Tap (owner, 2026-12-25)

In [One Tap](GAME_MODES.md#one-tap-owner-2026-12-25) any sniper hit, a sidearm headshot and a stab from any side kill. The numbers in this file and in
`weapons/defs.ts` don't change for it; the loadout page shows that mode's marks while you're in it.
