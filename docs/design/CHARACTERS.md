# Characters: blocky skinned players (design)

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

_Owner decisions 2026-12-12. Tech spec: [TRD-005](../trd/TRD-005-characters.md). Rendering choice: [ADR-0007](../adr/0007-character-rendering.md)._

## Direction (owner)

- Players and practice dummies become **blocky box-limb characters that accept Minecraft-format skins** (the standard
  64×64 skin image). This replaces the old plan of colours / outfits / headwear (M6) and "real character models" (M8).
- **Why:** anyone can grab a good skin from the many skin websites in a minute. We never build an outfit catalogue.
- **Skins come from a PNG upload only.** No username lookup (no calls to Mojang's servers).
- **Both arm widths:** classic (4 px, "Steve") and slim (3 px, "Alex"). Many downloaded skins are slim.
- **No host switch to turn custom skins off.** Not needed for now.
- **Teams:** no team markings for now; name tags do the job. A team-coloured bandana is an idea for later.
- **Hitboxes:** as proposed below (owner: "whatever you say").
- **Death cubes** take the victim's skin colours (cheap: averaged once per skin).
- **Default skins (owner):** counter-terror operators (SWAT, SAS) and terrorist / insurgent skins, like the two
  sides in CS: CZ. We draw **original** skins from those real-world archetypes, not copies of the CS faction models
  or names. Players without a skin of their own wear their team's side: **Teal = operators, Orange = insurgents**
  (a free readability hint, since there are no team markings).
- **Animation references:** Minecraft animation mods are a *visual* reference for poses and timing. We write our own
  code and copy no code, models or files from them.

| Mod | What we take from it (by watching it) |
|---|---|
| **TACZ** (Timeless and Classics Zero) | First-person arms on guns: hold poses per class, ADS, reload, bolt/pump cycling, weapon switch, sprint pose, inspect |
| **Punchy / Hyperpunchy** | Weight in the melee swing: anticipation, snap, follow-through, body twist |
| **Fresh Animations** | Bending limbs (knees and elbows), idle breathing, head look, nicer walk / run / crouch, landing dip |
| **Player Animator / Emotecraft** | Emotes (parked: ideas list, not in this milestone) |

Out of scope, as with the rest of the game: swords, shields, bows, swimming, flying, mining, elytra, riding.

## Legal guard rails

- "Minecraft-format skins" describes the **file layout**. We don't ship Mojang's skins (Steve, Alex or any other) and
  don't use Minecraft names, logos or fonts anywhere in the game.
- Our default skins are **original BlockOps characters** we draw ourselves.
- Mods are studied by playing / watching only. No code, models, textures or animation files are copied.

## The character

Built on the standard skin layout. **Scale: the 32 px tall character is 1.8 m tall, so 1 px = 0.05625 m.**

| Part | Size (px, w × h × d) | Metres | Bends |
|---|---|---|---|
| Head | 8 × 8 × 8 | 0.45 cube | — |
| Body | 8 × 12 × 4 | 0.45 × 0.675 × 0.225 | — |
| Arm (classic / slim) | 4 × 12 × 4 / 3 × 12 × 4 | 0.225 (0.169) × 0.675 × 0.225 | elbow at 6 px |
| Leg | 4 × 12 × 4 | 0.225 × 0.675 × 0.225 | knee at 6 px |

- **Second layer** (hat, jacket, sleeves, pants) is drawn as slightly bigger boxes around each part (head +0.5 px per
  side, everything else +0.25 px), see-through where the skin is transparent, as in the original format.
- **Bending limbs** (Fresh-Animations style): arms and legs are split in two halves at the elbow / knee, so the
  crouch, slide and gun poses bend naturally instead of rotating stiff sticks. The texture is split along the same
  line, so any skin works.
- **Eyes:** our eye height is 1.62 m = 28.8 px, inside the head, right where Minecraft skins paint the eyes.
- It lines up with today's hitboxes almost exactly: head 0.45 m (now 0.44 m) and shoulders at 1.35 m (now 1.38 m).

### Hitboxes (owner OK 2026-12-12)

| | Today | Proposed |
|---|---|---|
| Head cube | 0.44 m, from 1.38 m | **0.45 m, from 1.35 m** (matches the model) |
| Body column | 0.6 × 0.6 m | **0.6 × 0.6 m, unchanged** (wider than the 0.45 × 0.225 body on purpose: arms + the thin side profile) |
| Legs zone | below 0.80 m | **below 0.675 m** (the real hips) |
| Stomach zone | 0.80–1.05 m | **0.675–0.95 m** |
| Chest zone | above 1.05 m | above 0.95 m |
| Crouched | everything 0.6 m lower (head top 1.22 m) | **the deep-crouch pose's heights: hips 0.30 m, shoulders 0.86 m, head top 1.31 m** |

Keeping the body column generous means a player seen side-on isn't harder to hit than today.

### Crouch

Our crouch capsule is 1.2 m (standing 1.8 m). Minecraft's sneak is much shallower, so we pose a **deep crouch**:
knees bent hard, hips 0.3 m back, torso leaning 0.6 rad forward, head kept level over the feet. No natural pose of
this body fits in 1.2 m, so the crouched head sits ~10 cm higher than the old crouch hitbox and the hitbox follows the
pose (table above). Only possible with bending legs, which is one reason we split the limbs.

## Skins

- **Accepted files:** PNG, 64 × 64 (modern) or 64 × 32 (old format, converted: left arm/leg mirrored from the right).
  HD skins (128 × 128, 256 × 256 …) are scaled down to 64 × 64 with nearest-neighbour. Anything else is refused with
  a clear message.
- **Arm width:** guessed from the file (slim skins leave a 2 px strip of the arm texture empty) and shown as a toggle
  you can flip.
- **Base layer is forced opaque** (as in the original format) so a sloppy skin can't make holes in a body.
- **Saved** in the browser with your other settings, so you keep your skin between sessions.
- **Default:** a random one of our original BlockOps skins until you upload your own. Practice dummies wear a
  "training dummy" skin.
- Skins are cosmetic. They apply straight away, with no spawn / loadout rules.

### Skin layout (reference)

Each part is a box unwrapped from a texture origin (u, v) with size w × h × d:
top (u+d, v, w × d) · bottom (u+d+w, v, w × d) · right (u, v+d, d × h) · front (u+d, v+d, w × h) ·
left (u+d+w, v+d, d × h) · back (u+2d+w, v+d, w × h).

| Part | Base layer | Second layer |
|---|---|---|
| Head | (0, 0) | (32, 0) hat |
| Body | (16, 16) | (16, 32) jacket |
| Right arm | (40, 16) | (40, 32) |
| Left arm | (32, 48) | (48, 48) |
| Right leg | (0, 16) | (0, 32) |
| Left leg | (16, 48) | (0, 48) |

"Right" is the character's own right. Slim arms use w = 3. Old 64 × 32 skins only have the top half (no second
layer except the hat; left limbs mirror the right).

## Team readability (owner: name tags for now)

With any skin allowed, the shirt no longer says your team. Owner's call: rely on name tags (teammates always tagged,
enemies when visible) plus the default-skin sides. Later idea: a team-coloured bandana painted into the skin's second
layer (costs nothing at runtime).

## Animation list

All procedural (code-driven poses, like today's avatars). No animation files. **Third person** = how other players see
you; **first person** = your own arms on the gun.

### Third person (other players)
| Group | Animations | Reference |
|---|---|---|
| Idle | breathing, small weight shift, head follows aim (yaw + pitch), body yaw catches up when the head turns far | Fresh Animations |
| Locomotion | walk / run with arm counter-swing (when one hand is free), sprint (gun lowered across the chest), strafe (legs angled to the move direction), backpedal | Fresh Animations, TACZ |
| Crouch | deep crouch idle, crouch walk | Fresh Animations |
| Air | jump (legs tuck), fall, landing dip | Fresh Animations |
| Slide | one leg forward, lean back, gun held across | — |
| Hold poses | rifle / SMG / shotgun / sniper two-handed, pistol two-handed (both arms forward), knife one-handed; ADS raises the gun to the cheek | TACZ |
| Actions | fire kick (upper body), reload per class (hand to the mag well, gun tilt), shell-by-shell insert, bolt / pump cycle, weapon switch (lower + raise), knife slash and stab | TACZ, Punchy |
| Life | death = cube burst (kept; cube colours taken from the player's skin, pending owner), spawn shimmer (kept) | — |
| Later | grenade throw (when grenades land), emotes (ideas list) | Emotecraft |

### First person (you)
| Group | Animations | Reference |
|---|---|---|
| Arms | your skin's own arms (right width, sleeves from the second layer) holding every gun at its grip and handguard | TACZ |
| Actions | draw / holster, reload per class, shell insert, bolt / pump cycle, revolver reload, knife slash / stab with anticipation and follow-through | TACZ, Punchy |
| Movement | today's bob / sway / sprint / land stay; arms follow the gun | — |
| Later | inspect key, grenade throw | TACZ |

## Main menu = the locker (built in CH2)

Owner (2026-12-12): character customization lives in the **main menu**, with your character as the centre of it, and
the menu should be easy for newcomers:
- **Centre:** your character on a pedestal holding your primary (drag to turn), your name on a plate under it, and a
  chip with your guns that opens the loadout tablet.
- **Right (Character):** Team outfit (Teal operators / Orange insurgents), our 5 skins, your uploads (up to 6), Upload.
  Drop a skin PNG anywhere on the menu. Classic / Slim arms for uploads.
- **Left (Play):** Quick Play (busiest open room, or a new one), Practice, join by code, open rooms, create a room.
- The same layout is the pause menu (left column = Resume / Loadout / Switch team / Restart / Leave), so you can
  change skin mid-match; everyone in the room sees the change.

## Default skins (CH1)

Painted in code (`render/character/DefaultSkins.ts`), all classic arms:

| Skin | Side | Look |
|---|---|---|
| SWAT | operator (Teal) | navy uniform, black balaclava, helmet, plate carrier with ID panel, knee pads, thigh holster |
| SAS | operator (Teal) | all-black kit, respirator with round lenses + filter, charcoal vest, brown belt |
| Insurgent | insurgent (Orange) | black knit balaclava, olive jacket, khaki chest rig, jeans |
| Desert Militia | insurgent (Orange) | checked headscarf over head and face, tan shirt, brown open vest, khaki trousers |
| Street Crew | insurgent (Orange) | grey hoodie up, dark glasses, red bandana, dark jeans, white trainers |
| Training Dummy | practice dummies | hay-bale style bright yellow straw (owner): long light and dark strands, tie bands round the torso, round red-and-white bullseye on chest and back in the style of a target block (our own pixels), stitched X eyes, rope bands at the joints |

Owner to judge on screen; easy to repaint or add more.
