# Combat feel (living document)

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

Owner decisions from 2026-12-12. Combat should be fair and readable: clear feedback on every hit, and no cheap
deaths that the player couldn't see coming.

## Health

- 100 HP, no armour.
- **COD-style regeneration, slightly more forgiving:** regen starts **3 s** after you last took damage,
  then heals **25 HP/s** (full in about 4 s). Values are tunable in F4.
- Low health: a gentle red vignette at the screen edges that fades as you heal. Never full-screen.

## Hit registration

- **Industry standard: server-authoritative hitscan with lag compensation.** The server rewinds
  other players to where they were on the shooter's screen (render time = server tick − interpolation delay,
  capped at 200 ms) and traces the shot there. "If it was on your crosshair, it hits."
- The shooter's client shows the hitmarker immediately (predicted). The server confirms the damage.
- The client never decides damage. It sends "I fired at tick T with these view angles". The server recomputes spread and pattern
  deterministically.

## Sprinting and shooting (owner, 2026-12-12)

- Firing stops the sprint (as before), but shots fired out of a sprint are **very inaccurate**: a sprint penalty
  builds over 0.25 s of sprinting and fades over 0.45 s after it ends; at full penalty spread is ×5 (Arena KV-47:
  0.0055 standing → 0.27). Shared code (`WeaponState.sprintPenalty`, `COMBAT.sprint*`, tunable in F4 → Movement),
  so the server and prediction agree; the crosshair blooms with it.
- The gun keeps its run pose (angled to the left) while sprinting, but **snaps straight to the firing pose on the
  first shot** (first person and third person), so tracers never leave a barrel that points the wrong way.

## Hit feedback

- **Hitmarker + sound** (white for body, red for head). We already have these. No floating damage numbers.
- **Getting hit:** a **subtle red glow at the screen edge in the direction of the attacker**, fading over about 1 s.
  Deliberately soft, not an obnoxious arrow.
- **Kill confirmation:** the hit marker again, bigger and red (2026-12-23), and a small **"skill pop-up"** under the crosshair, e.g. `ELIMINATED`, `HEADSHOT`, `DOUBLE KILL`,
  `LONGSHOT`, `REVENGE`, `KNIFED`, plus the existing kill sound.
- Kill feed (top-right): `Killer [weapon icon] Victim`, with a headshot marker.
- **Assists:** you get an assist if you dealt ≥ 30 damage to the victim within the 5 s before someone else killed them.

## Punch (2026-12-23)

Owner: "make the guns & melee as satisfying as possible in all aspects not just reload". All of it is what you see and hear;
nothing here moves your aim, the bullets or the numbers. Owner, after trying it: "this is absolutely amazing".

- **Your shot jolts the picture:** up to 1.4 % wider and half a degree to one side for a heavy gun (`JOLT` in Game.ts), gone in about 0.2 s.
  By how hard the gun kicks: a pistol barely, the Longbow and the shotguns most. Half while aiming, nothing in a scope. The crosshair stays put.
- **Muzzle flash** (`render/MuzzleFlash.ts`): **blocks.** The orange plus with a pale core from before v1.8.0, and a family grown from it (owner, 2026-12-23, of the spiky star
  that replaced it: "I also liked the flash of the gunshots better than our latest ones. Like you can add more variety in that style. Big flash for big guns etc"). Nine kinds, four
  shapes each, never the same twice in a row: pistols a small plus, the KV-47 thick arms in steps, long barrels a tongue, the big pistols and shotguns burst into loose blocks, the
  Longbow out of both sides of its brake. **Always symmetric,** left to right and top to bottom; wide or tall is fine, leaning to one side isn't (owner, 2026-12-24, of a KV-47
  that flashed up and to the right: "just skewed towards the top looks weird"). 0.04 to 0.09 s. The light on the gun and the world goes with the gun's size (`flashLight`). `GUNS` has each gun's kind and size. The machine
  guns in Zombies and the helicopter's gun flash the same way. One draw call each, all on the same triangles.
  Bullets leave from where the muzzle is drawn, and the shot's first frame shows the gun before its kick, so they fly straight on from the
  barrel (owner, 2026-12-23: with a suppressor you saw them leave a raised one). The kick starts on the next frame. Big guns leave smoke, every gun does after a long burst.
- **What a bullet hits answers:** chips and dust in that block's own colour, splinters off wood, sparks off steel (`steel` on a block: the lockers and the
  speaker tower on Afterhours), glass off windows. A pellet less, a rifle of the big kind more. Nothing flies into your face up close.
- **Somebody hit:** a few cubes of their own colours and some dark red, out the far side.
- **A kill:** the hit marker comes once more, bigger and red (0.36 s), with a deeper sound. The burst of cubes flies the way the bullet
  went; a headshot sends the top of them furthest.
- **Knives:** the blade sticks for a moment where it lands (WEAPONS.md, Knives).
- **Aiming** has a sound up and down, very quiet. The last round leaves the slide open, and you hear it.
- Sounds: ACOUSTICS.md, "Hands on guns".

## Death and respawn

1. **Death:** your avatar bursts into a shower of cubes in your player colour (blocky "gibs" that bounce and fade).
   Everyone sees it.
2. **Death screen and short killcam (about 2.5 s):** the camera turns from where you died to look at your killer
   (live view, not a replay), with a card: **killer's name and the weapon they used**. Remaining HP is
   deliberately **not** shown.
3. **Respawn after 3 s** at a spawn point away from enemies. The loadout screen can be opened during the countdown.
4. **Spawn protection for 2 s:** you take no damage and get a faint shimmer on your avatar. Firing your weapon **cancels it immediately**.

## Teams and friendly fire

- Friendly fire is **off**: teammates' bullets and grenades don't hurt you.
- Your own frag grenades **do** hurt you.
- Teammates get a team-colour outline/name tag. Enemy name tags show only when you're aiming at them (no wallhack-style tags).

## Sound

Positional gunshots (we have distance attenuation; add stereo panning), distinct sounds per weapon class,
footsteps audible to others at short range, hit and kill sounds. Suppressed weapons are much quieter and show no tracer.
