# Hands, guns and knives: how the first-person 3D work is done

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

How the overhaul of 2026-12-22 and 23 was made (every reload, draw, look, shot, cut and stab, and the knives' models), so
the next session can carry on in the same way. The owner on the result: "you have done an amazing job with the 3d work, please
document your approach so future sessions can continue with this".

What each gun and knife does, and every decision behind it, is in [WEAPONS.md](design/WEAPONS.md) (Knives, Guns in your hands).
This file is about the making.

1. [The method in short](#1-the-method-in-short)
2. [What the owner likes](#2-what-the-owner-likes)
3. [Where everything is](#3-where-everything-is)
4. [Space and numbers](#4-space-and-numbers)
5. [A move is data](#5-a-move-is-data)
6. [Reloads](#6-reloads)
7. [Cuts and stabs](#7-cuts-and-stabs)
8. [Models](#8-models)
9. [The tools](#9-the-tools)
10. [New gun, new knife](#10-new-gun-new-knife)
11. [Mistakes that cost time](#11-mistakes-that-cost-time)

## 1. The method in short

**Measure, write poses, film, measure again, then let the owner feel it.** Nothing here was done by turning numbers until it looked
right in one picture. A move is 1 to 3 s long and wrong for 50 ms of it, and that's the part the owner notices.

1. **Turn the owner's words into something you can measure.** "The blade is not in the direction of the swing" became the angle between
   the edge and the way the tip travels: 155° on one cut, so the back of the blade was in front. "Flicks too fast" became degrees per 60 Hz frame: 75.
   "Too much of the hand" became the height of the fist in the picture. Measure **before** changing anything: half the time it isn't what it looks like.
2. **Look at the real thing** if it exists (how a drill goes, how other shooters frame it), then decide what this gun's character is. One idea
   per gun: the KV-47 knocks the old magazine out with the new one, the Whisper has no show at all.
3. **Write the poses** (section 5). First the few that carry it, held still, side by side (`LAB.poses`), then the times between them.
4. **Film it** as a contact sheet (`hands.mjs film`), 16 to 24 pictures, then again only the 0.2 s where hands meet things.
5. **Check the speed** at 180 Hz (`hands.mjs speed`) and, for a blade, the edge (`hands.mjs edge`).
6. **Play it in a private room** (`hands.mjs room`): real light, real frame times, no new shaders, no errors.
7. **Compare with the owner's words once more**, `npm run typecheck`, write down what was decided and why in WEAPONS.md, and hand it over with what
   hasn't been checked. Feel is the owner's call: a try the owner turns down is taken out completely, and noted so that nobody tries it again.

## 2. What the owner likes

"Maximum coolness in animations", "hyperpunchy", on a serious shooter. In practice:

| Rule | In the owner's words |
|---|---|
| **Snappy, never too fast to follow.** Limits in section 4 | "ensure that no animation is too fast, if you think a lot happens between 2 keyframes maybe go frame by frame to check" |
| **Firing, aiming and swinging cut anything dead**, on the same frame | "the animations need to snap at times when firing" |
| **The arm swings a blade, never the wrist.** Forearm and blade are one line | "the blade's angle changes wrt the arm [...] which is never good practice in swinging a blade and looks wrong" |
| **The edge goes first** | "the blade is not in the direction of the swing" |
| **Little hand, much weapon.** During a cut only the tip of the fist, at the bottom edge | "the hand should be barely there like only the tip" |
| **Nothing passes through anything while you can see it.** Change sides below the picture | "make it so that the clipping is off screen, like move the hand behind the gun" |
| **The way a gun turns in a reload is its character.** Fix clipping by moving the hands | "for the bullpup when it spins for reload do not change that" |
| **Sizes go by the blocky hand**, not by a real gun | "pistol mags feel comically small compared to the hands" |
| **No trails on blades** except for full spins | "drop the smearing, only keep it on special occasions like full spins" |
| **Shake and effects stay small**; the crosshair never moves | |
| **Colours: the guns' own greys**, red only for what matters (blood, a kill) | "the models themselves feel a little lighter than the rest of the guns" |
| **Models as simple as the pack's guns:** big blocks, one flat colour per part, no fine detail | "too high fidelity / more blocky, low poly and simpler, like our other guns / match their aesthetic" |

The owner notices slivers of black, gaps of a few millimetres and a wrong wrist in half a second of film. Assume it will be seen.
Turned down so far (don't bring back): the karambit; running with a second hand, a pumping arm or the blade held against the chest;
the BX held across the body to reload; a Hand Cannon with engraving, pins and fine ribs; blood over the whole blade; dark blood on a fresh kill.

## 3. Where everything is

All in `apps/client/src/render/` unless it says otherwise.

| File | What it holds |
|---|---|
| `HandMoves.ts` | The format and the player: channels, eases, `board()`, `MovePlayer` (blending, cues, holds). **Read this first** |
| `GunMoves.ts` | Every gun's reloads, draw, look (F), after-shot work and kick, plus the building blocks (`change`, `pull`, `slap`, `farSide`, `dip`) |
| `GunFlourishes.ts` | Gun Game's level-up moves |
| `KnifeMoves.ts` | Every knife: how it's held, draw, cuts, stab, kill, look, run |
| `SwingPath.ts` | `swing()`: cuts written as poses, turned into a move once at load |
| `GunParts.ts` | Cuts magazine, slide, bolt, pump and cylinder out of a gun's one mesh, and builds what the model lacks |
| `Knives.ts` | The knives' models, built in code |
| `HandCannon.ts` | The Hand Cannon's model, built in code with `Facets.ts` (flat-faced blocks and plates, in millimetres) |
| `Sights.ts` | Our own sights (Micro Dot, Combat 2×), built the same way, in the R4's colours on every gun |
| `KnifeBlood.ts` | Blood, wipe and glint, in the knives' shader |
| `Drops.ts` | Magazines and cases that fall |
| `Viewmodel.ts` | Puts it all together each frame: sway, bob, kick, run, which move plays, then the arms |
| `character/FirstPersonArms.ts` | The arms: two-bone reach to the hand's place on the gun, shoulders off screen |
| `audio/GunFoley.ts` | The sounds a move's `cues` ask for |
| `Warm.ts` | Draws everything once at load, so nothing is built in a match ([PERFORMANCE.md](PERFORMANCE.md)) |

Only your own hands use this. Everyone else sees whole guns and the character's own arm moves.

## 4. Space and numbers

- **Camera frame for the hand:** x right, y up, z towards you, metres. The gun hangs off the right hand. Model space: barrel or blade
  along −Z, up +Y, a blade's edge −Y.
- **The viewmodel's camera is 55° high.** At a distance of |z| in front of it, the bottom edge of the picture is at y = −0.52 × |z| and the right
  edge (16:9) at x = 0.93 × |z|. That tells you if a hand is really out of the picture. A hand sits at |z| ≈ 0.35 to 0.55, so its bottom edge is
  around y = −0.18 to −0.29.
- **The fist is a block of about 11 cm.** Between two hands or a hand and a part, plan with 12.
- **Speed limits**, per 60 Hz frame, checked at 180 Hz, only counted while it's in the picture:

  | What | At most |
  |---|---|
  | Turning a gun, handling | 12° |
  | A full spin | 16° (one turn takes half a second) |
  | The middle of a strike | 19° |
  | A hand or part across the picture | 15 % of its height |

  Peak speed is the average times 1 for ease `l`, 1.25 for `w`, 1.5 for `s`, 2 for `i` and `o`, 3 for `O`. So 90° with `s` needs 0.19 s or more.
- **Strikes:** the server hits on the click. The blade crosses the crosshair 0.11 to 0.2 s later (`hit`), and holds its end pose
  until about 0.5 s, because the next click of a held button comes after 0.4 s and should go on from there. A swing that landed sticks for 0.055 s.
- **The kick** starts the frame after the shot, or a tracer leaves from a barrel that's already up.

## 5. A move is data

A move is a length and, per channel (`x y z rx ry rz act mx grab ...`, all listed at `CHANNELS`), a list of keys `[time, value, ease]`.
There are three ways to write one:

- **`board(len, tracks, extras)`** for guns. A storyboard: one track per thing with its own timing (the gun, the left hand, the magazine), each
  beat a time, a pose and an ease. Everything starts at rest and is back there at the end.
- **`swing(held, len, fist, blade, extras)`** for blades: where the fist is, where the blade points, where its edge looks (section 7).
- **By hand**, channel by channel, for juggling a butterfly knife.

```ts
full: board(2.45, [
  [[0.26, RIFLE], [0.5, plus(RIFLE, { rx: -0.1, y: -0.025 }), 'o'], ..., [2.4, REST]],      // the gun
  ...change({ grab: 0.3, out: 0.5, up: 1.16, seat: 1.4, free: 2.3 }, { rock: 0.55 }),       // the left hand and the magazine
], { cues: [[0.34, 'magout'], [1.4, 'magin'], [1.87, 'slap', 0.6]] }),                      // what you hear, and when it lands
```

What makes it feel heavy instead of floaty:

- **Every hit moves the gun.** The magazine seats: the gun jumps 2 to 3 cm up and 4 to 6° round within 0.05 s (`o`), then settles over 0.15 to 0.25 s.
  Before it, a small move the other way.
- **Contact is fast at the end** (`i` into the hit), leaving is slow at the end (`o`). Smooth (`s`) for everything in between.
- **Something is always moving, but only one thing leads.** While the hand is in the pocket the gun drifts a little (2 to 3°, over 0.4 s).
- **Slide and bolt go home in 0.035 s** (linear). That's the only thing allowed to be that quick: it moves 8 cm and has a sound.
- **The sound lands on the hit.** Cues say when something *lands*; the player announces them 0.3 s ahead.

Handing over: `MovePlayer.play` blends from wherever the hand is. `takeover` makes that longer the further the hand has to go, so a late click doesn't
whip it round. Full turns count as home (`TURNS`), never written back to 0. Don't write one channel from two tracks: the keys end up out of order.
Reloads run on the server's clock (`scrub`), so retiming a gun in `defs.ts` stretches its move with it.

## 6. Reloads

1. Read `reloadTime` in `packages/shared/src/weapons/defs.ts`. The move is as long as that and ends when the gun can fire. Never change it for looks.
2. **Find the pose where the player sees the magazine well** and the left hand has room. Rifles lie on their side (`RIFLE`), pistols come up in
   front of you, belly to the left hand, with their own arm coming up from below (`PISTOL`, `under`). Film it held before animating.
3. **`change()`** does the hand and the magazine: `grab`, `out`, `up`, `seat`, `free`. `falls` drops the old one, `rock` tilts it in.
4. **From empty** is its own story: the old one falls, and the bolt or slide goes home at the end (`pull`, or a slap on the catch).
5. **Look at every meeting of hand and thing**, 12 pictures across 0.2 s. If something passes through:
   - Move the **hand** (`hx hy hz`, `lx ly lz` in gun lengths), not the gun.
   - Let the hand travel **below the picture** instead of across the gun: `dip`, using `off` (the left hand leaves).
   - The right hand can hold from the far side (`farSide`), its arm behind the gun. It has to change sides **while out of the picture**: halfway round, the
     grip sticks out through the fist.
   - `where` prints both fists in metres and says when they're out of the picture.
6. Shotguns and the Sixer load one by one (`shells`: `open`, `load` over and over, `close`), and `load` has to start and end in the same pose.

## 7. Cuts and stabs

Written with `swing()` (`SwingPath.ts`). You say where the fist is, where the blade points and what its edge does:

```ts
swing(KNIFE, 0.7,
  [[0, 0, 0, 0], [0.07, 0.065, 0.01, -0.005], [0.16, -0.045, -0.026, -0.1], ...],     // the fist: time, then x y z away from rest
  [[0], [0.075, [0.38, 0.82, -0.42], 'cut'], [0.24, [-0.92, 0.14, -0.36], 'cut'], ...], // the blade: time, where it points, its edge
  { hit: 0.16, line: line(0, 0.075, 0.48, 0.68) })                                    // the forearm in line with it
```

- **Between keys marked `'cut'` the blade stays in one plane with the edge in front.** That's the whole trick, and it's why these aren't written as angles:
  three wrist angles, each eased on its own, never keep an edge straight.
- **Turn the blade over before it comes back:** half of the half-turn in the follow-through of one cut (`LEVEL`, `HIGH`), the other half in the wind-up of
  the next (the key with `over`). All at once it's too fast.
- **`line`** (or `straight` for a sword) puts the forearm in one line with the blade: on by the wind-up, off after the follow-through.
- **The fist stays low** and moves 10 to 24 cm. The blade does the travelling, like a wiper.
- **The path of the tip** is what people see. Print it (`edge`): it should cross within about 15 % of the crosshair at the `hit` time, at 4 to 7 m/s.
- **An axe or a two-hander:** `grab` puts the left hand on the end of the handle, `lx ly lz` bring it in from off the screen.
- **After a cut the hand holds still** until 0.48 s, then goes home. The next cut in the set starts from exactly that pose (same numbers in both).

## 8. Models

- **Guns** come from the baked pack, except the Hand Cannon. Their pieces are still in the mesh: `GunParts.ts` picks them by the box they lie in (millimetres, gun space). What's
  missing (a magazine inside a grip, a charging handle, shells) is built from boxes in the same greys. Cutting a part out leaves a hole: look at it from
  the reload's angle, and fill it (`more`) with something dark that's fully inside when the part is home, or a black sliver shows.
- **What's in the hand is bigger than what's in the gun.** Pistols have two magazines, one thin enough for the grip and one that looks right in a fist. The
  swap happens inside the grip.
- **A gun built in code** (`HandCannon.ts` + `Facets.ts`, `file: 'proc:<name>'` in the catalog) names its moving parts itself (`g.part('act', …)`), so nothing has to be cut
  out. Rules for one, from the pack's guns: 900 to 1,900 triangles, 3 to 5 flat colours, one per part; broad chamfers instead of round shapes; at most four
  chunky grooves; no lettering, pins, screws or thin lines. Get the proportions from photos, then keep only what tells you which gun it is. Put it next to the
  Sixer, Service and G-18 in one picture **before** showing it: the first Hand Cannon was right about the real gun and wrong for this game.
- **A pistol's sight** sits on the slide, right before the rear sight, and rides it when it moves. The Hand Cannon's was at the rear of the barrel for a day, as on the real one,
  and looked worse than the others while aiming (owner).
- **How big a sight looks** is its window divided by `opticEyeRelief` (`WeaponCatalog.ts`), not its size on the gun. Compare all the guns at once: on
  rifles about 14% of the screen's height, on pistols about 10.
- **A sight has to belong to its gun** (owner): never wider than what it sits on, down on the rail (sunk between its teeth) with no daylight under it, mostly window, in the
  R4's two dark blue-greys: "no deep blacks / high contrasty colors". On a pistol it is clearly smaller than on a rifle, or "it looks like an SMG sight tacked onto a pistol": `opticScale` 1 on the two big ones, 0.8 on the Service,
  0.72 on the G-18 and Whisper. Look from the side, from behind and while aiming, all guns in one picture.
- **The lens shows the sight's own body too.** A scope's tube has to be open at your end (`null` caps in `Facets.skin`) and nothing in it may face you, or the lens is black, or shows a
  thin outline (a 2 mm lip at the front did). The glass sits a little way inside the eyepiece.
  The lab page can't show that (its lenses are always black): `hands.mjs room r4 --optic magnified-b`.
- **Knives** are built in `Knives.ts`: a blade is a list of stations along its length (spine, where the bevel starts, edge, thickness), a handle is a
  list of chamfered bars. Flat faces, one colour per face, one mesh. The blade needs a real bevel, two or three greys and a bright edge about 2 mm wide: that
  is what makes it read as steel at 200 pixels.
- **Colours** are at the top of `Knives.ts`, taken from the guns: dark grips, slide-grey steel. Look at a new one next to the guns, in a bright map and in the club.
- **Effects on a model go in its own shader** (`KnifeBlood.ts`): no extra meshes or draws, switched with uniforms. Specks are placed in the model's own units on
  a grid, so they are blocky and don't swim. In a dim room pure red turns brown, so it has a little brightness of its own.
- **A new material or mesh has to exist at load,** hidden, or the first time it shows costs a frame (`Warm.ts`). `room` says how many shaders were built.

## 9. The tools

`scripts/hands/hands.mjs` runs the dev build in a headless Chrome. `npm run dev` has to be on. Pictures go to `scripts/hands/out/` (not in git).

```
node scripts/hands/hands.mjs film bx reload --n 24 --cols 6              a contact sheet of a move
node scripts/hands/hands.mjs film tanto cuts --from 0.4 --to 0.7         only the part that matters
node scripts/hands/hands.mjs film kv47 empty --crop 0.3,0.3,0.6,0.7      closer
node scripts/hands/hands.mjs film butterfly look --kills 1               with blood on it
node scripts/hands/hands.mjs speed                                       every move of everything, about a minute
node scripts/hands/hands.mjs edge combat                                 cuts: how far the edge is off, where the tip is
node scripts/hands/hands.mjs where bx reload --from 0.1 --to 0.4         both fists in metres, in the picture or not
node scripts/hands/hands.mjs room sixer                                  the real game, in a private room of its own
node scripts/hands/hands.mjs run my.js                                   your own script with LAB (lab.js) in the page
```

- **`film`, `speed`, `edge`, `where`** use the lab: the real viewmodel on the menu page, stepped by hand, flat light. It joins nothing. `lab.js` reaches into
  `Viewmodel`'s private parts, so a rename there breaks it there.
- **`room`** makes its own private room with easy bots and kills one with the knife. **Never point a test at Quick Play:** the owner plays on that server.
- **`run`** is for one-off questions. Whatever the script returns is printed, or saved if it's a picture. Good for trying poses before they're in the code:
  `LAB.poses('kv47', [{ rx: 0.5, rz: -0.6 }, { rx: 0.5, rz: -0.8 }])`.
- **What `speed` still flags** (2026-12-23), all looked at and left: the Hornet's handle when the gun goes round the finger (17 % of the height), the left hand leaving a
  shotgun's loading port (18 %), the Sixer's cartridge (90 %: it's a new one each time, it doesn't travel), the butterfly's blade and handle
  and the combat knife's flip on the draw and on F (16 to 19°), and a click at exactly the wrong moment on the way home (butterfly after 0.55 s: 24°, tanto after 0.8 s: 20°).
  Anything else is new.
- Animated by hand in a browser: `window.blockops.viewmodel` in the dev build, `inspect()`, `onSwing()`, `onShot()`.

## 10. New gun, new knife

**A gun:** `defs.ts` (numbers) → `game/WeaponCatalog.ts` (model) → `GunParts.ts` (its parts) → `FP_GUN_HANDS` in `FirstPersonArms.ts` (where the hands go) →
`GunMoves.ts` (reload, empty, draw, look, kick) → `GunFlourishes.ts` and `packages/shared/src/gungame.ts` if it's in Gun Game → `SETS` in `audio/GunFoley.ts` (its
reload) and `scripts/gun-shots.py` (its shots; until it has some it sounds like the KV-47) → `apps/server/src/bots/profiles.ts`.

**A knife:** `defs.ts` → `WeaponCatalog.ts` (`proc:<id>`) → `Knives.ts` → `KnifeMoves.ts` → `BLADES` in `KnifeBlood.ts` (where the blade starts and ends) →
`SWINGS` in `Sfx.ts` and `SETS` in `GunFoley.ts` → how others hold it, `character/Character.ts`.

Then: `film` every move, `speed`, `edge` for a knife, `room`, `npm run typecheck`, a row in WEAPONS.md's table, a line in the changelog.

## 11. Mistakes that cost time

- **Judging a cut from still pictures.** Every single picture of the old backhand looked fine. The blade was backwards.
- **Checking at 60 Hz.** A flick of 75° fell between two frames. Check at 180.
- **Checking moves one by one only.** The bad ones were in the joins: the second click, a kill during a cut, a reload cut short. `speed` clicks at eight different gaps.
- **Ending a full turn by unwinding it.** A turn is the same pose: end at 2π.
- **Fixing the hand by changing the gun's motion.** The owner had already fallen for that motion.
- **Fixing one knife's combo and breaking three others.** All four share `onSwing`; run `speed` on all of them.
- **A rule from one move used everywhere.** "Start the set over when the hand is far away" was right for the tanto, and made the tomahawk repeat its first
  cut for ever. It works now because every cut holds its end pose.
- **Building a model from the photo alone.** It has to match the guns next to it first (§8).
- **Judging colours in one light.** Blood that was red in the lab was brown in the club.
- **Leaving a second hand in the picture because there is one.** It covered the blade. If a hand has nothing to do, it's off the screen.
