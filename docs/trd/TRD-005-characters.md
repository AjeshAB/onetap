# TRD-005 — Characters: skinned blocky players, arms and animation

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

| | |
|---|---|
| Status | Done (CH1–CH6, closed 2026-12-13) |
| Milestone | CH — Characters |
| Owner | Owner decides look and feel; engineering ours |
| Last updated | 2026-12-13 |

## 1. Summary
Replace the flat-colour avatars and box dummies with blocky characters that wear **Minecraft-format skins** uploaded
as PNG files, give the player **first-person arms** from their own skin, and build a **procedural animation set**
(third and first person) using TACZ, Punchy and Fresh Animations as visual references. Design and owner decisions:
[CHARACTERS](../design/CHARACTERS.md). Rendering: [ADR-0007](../adr/0007-character-rendering.md).

## 2. Goals / Non-goals
- Goal: any 64 × 64 / 64 × 32 / HD skin works, classic and slim arms, both layers.
- Goal: other players see your skin; late joiners too; it persists between sessions.
- Goal: teams stay readable with any skin.
- Goal: first-person arms on every weapon, plus reload / switch / melee / bolt / pump animations.
- Goal: third-person animation good enough that other players read what you're doing (reloading, switching, slashing).
- Goal: 60 fps on the M4 Air with 16 skinned players.
- Non-goal: username lookup, capes, ears, HD texture detail (HD is scaled down), emotes, inspect key, grenade
  animations (come with grenades), ragdolls, hit zones that follow limbs.

## 3. Requirements
### Functional
- FR-1 A shared character builder makes the 1.8 m character from the skin layout (1 px = 0.05625 m), both layers,
  limbs split at elbow / knee, classic or slim arms.
- FR-2 Skin loading: PNG only; 64 × 64, 64 × 32 (converted), or square multiples of 64 (scaled down). Base layer forced
  opaque. Arm width guessed and overridable. Bad files refused with a message; the previous skin stays.
- FR-3 The local skin is saved with the settings (data URL, ≤ 16 KB) and sent when joining a room or changing it.
- FR-4 The server validates and relays skins: every player gets every other player's skin, including late joiners.
- FR-5 Team markings (owner's choice, see design doc) are painted into each player's skin texture on load.
- FR-6 Practice dummies use the same character with a dummy skin; their hitboxes match it.
- FR-7 Player hitboxes and hit zones follow the table in the design doc (after owner sign-off), identical on client
  and server (`rayHitPlayer`).
- FR-8 Third-person animation: everything in the design doc's "Third person" table except "Later".
- FR-9 First-person arms using your skin and arm width, holding each gun at per-gun hand points.
- FR-10 First-person actions: draw, reload per class, shell insert, bolt / pump cycle, revolver reload, knife slash / stab.
- FR-11 Locker screen (tablet CHARACTER page + main menu): 3D preview, upload with drag-and-drop, classic / slim
  toggle, default-skin gallery, team preview toggle.
- FR-12 Death cubes use the victim's skin colours (pending owner) or team colour.
### Non-functional
- NFR-1 Holds 60 fps on the MacBook Air M4 with 16 players in view (always required).
- NFR-2 One draw call per character (+1 shadow). No shader recompiles when players join, change skin or change team.
- NFR-3 No allocations in per-frame animation code.
- NFR-4 A broken or hostile skin file can't crash the client or the server (size cap, header check, decode in a
  try/catch, fall back to a default skin).

## 4. Design

### Shared (`packages/shared`)
- `character/skin.ts`: the layout tables (part origins, box sizes, overlay origins, inflation), the pixel scale, joint
  heights, slim-arm detection rule (alpha in column 54–55, rows 20–31), and `validateSkinPng(bytes)` (PNG signature,
  IHDR 64 × 64, ≤ 16 KB) for the server. No DOM or three.js.
- `combat.ts`: hitbox constants from the character (head 0.45 m at 1.35 m; zones legs < 0.675, stomach < 0.95).
  `Targets` / dummies use the same numbers.
- `protocol.ts`:
  - C→S `skin` `{ png: Uint8Array, slim: boolean }`: 64 × 64 canonical PNG. At most one change per 3 s.
  - S→C `skin` `[playerId, png, slim]` to everyone (sender included, as the confirmation).
  - On join the server sends one `skin` per player that has one. Players without one get a default chosen from their id.
  - `JoinRoomOptions` stays small (no skin bytes in join options); the client sends `skin` right after `welcome`.
  - New snapshot flag **`PF.RELOADING`** (4096) for the held gun. Bolt / pump cycling is derived client-side from
    `shot` messages + the gun def; switching from the slot bits; melee from the existing melee flag.

### Server (`MatchRoom`)
- Store `p.skin` / `p.slim` per player; validate with `validateSkinPng`; rate-limit; relay; drop on leave.
- Set `PF.RELOADING` from the weapon state. No other gameplay changes.

### Client
- `render/character/SkinTexture.ts`: decode (`createImageBitmap` on a Blob), convert 64 × 32, scale HD, force base
  opaque, guess slim, paint team markings, produce a `CanvasTexture` (Nearest, no mipmaps) + a canonical PNG for the
  network. Average colours per part for the death cubes.
- `render/character/CharacterGeometry.ts`: builds the two shared geometries (classic / slim) from the layout tables:
  boxes split at joints, UVs from the skin, overlay boxes inflated, `skinIndex` / `skinWeight` per vertex (rigid).
- `render/character/Rig.ts`: bone hierarchy + a pose struct (per-bone Euler), a small pose library (`POSES.rifleHold`,
  `crouch`, …) and blending helpers. Two-bone IK (`solveArm`) for putting hands on the gun.
- `render/character/Character.ts`: replaces `render/Avatar.ts`. Same public API (setWeapon, setOptic, setGrip,
  setRail, setSuppressed, barrelDirWorld, railEmitterWorld, update) + `setSkin(tex, slim)`. The held gun attaches to
  the right hand bone; the left hand is IK'd to the gun's support point.
- `render/character/Animator.ts`: layered procedural animation, evaluated per frame:
  1. locomotion (idle / walk / run / sprint / crouch / air / slide), from speed, move direction (derived from
     interpolated positions), grounded / crouched / sliding flags;
  2. upper body hold pose per weapon class + ADS;
  3. one-shot actions (fire kick, reload, cycle, switch, melee) on timers started by flags / messages;
  4. head look (yaw + pitch from the snapshot; body yaw lags behind the head when idle).
- `render/FirstPersonArms.ts`: two arm boxes (skin + width) in the viewmodel scene; hands driven to per-gun points
  via IK; action animations move the gun and arms together. `WeaponCatalog` gains `hands: { grip, support }` per gun
  (in model space, like `mounts`). Knife and pistols have their own one/two-hand rules.
- `game/Targets.ts`: dummies become characters (dummy skin); Rapier colliders resized to the new hitboxes.
- `ui/LockerPanel.ts`: CHARACTER page on the tablet + main-menu entry; preview uses a `Character` in its own small scene.
- `render/Effects.ts#cubeBurst`: accepts a small palette (skin part colours) instead of one colour.

### Dev tool
- `/characters.html` (like `/armory.html`): load any skin, scrub every animation, toggle layers / bones / hitboxes,
  compare classic vs slim, 16-character stress test with the F3 counters.

## 5. Phases

| Phase | Scope | Done when |
|---|---|---|
| **CH1 Character + skins (local)** | skin module, geometry, rig, `Character` with today's poses ported (walk, crouch, slide, aim, hold), default skins, dummies, hitbox update, `/characters.html` | Practice dummies and the dev viewer show correct skins (classic, slim, 64 × 32, HD, both layers); hit zones match the model; owner OKs the look |
| **CH2 Skins online + locker** | protocol + server relay, persistence, team markings, locker screen, skin-coloured death cubes | Two clients see each other's uploaded skins, late joiner too; teams readable; owner OKs markings |
| **CH3 First-person arms** | arms from the skin, per-gun hand points for all 14 guns + knife, IK, existing bob / sway / sprint / draw kept | Every weapon held convincingly at hip and ADS; owner OKs the look |
| **CH4 Third-person animation** | the full third-person table (idle, strafe, sprint, crouch, air, slide, hold per class, fire kick, reload, cycle, switch, melee), `PF.RELOADING` | Another player reads what you're doing; owner OKs the feel |
| **CH5 First-person animation** | reloads per class, shell insert, bolt / pump, revolver, draw, knife slash / stab (Punchy-style weight) | Owner OKs the feel on the Mac |
| **CH6 Perf + close-out** | 16-character stress test on the M4 Air, LAN test, docs / roadmap / README | Acceptance criteria below |

Phases CH3 and CH4 are independent after CH1 and can swap order.

## 6. Tuning values
- Pixel scale 0.05625 m, joint split at 6 px, overlay inflation 0.5 px (head) / 0.25 px (rest): `shared/character/skin.ts`.
- Hitbox constants: `shared/combat.ts`.
- Pose angles, action timings, IK points: `render/character/*.ts`, `WeaponCatalog.ts`. Feel values go in the F4 panel
  where useful (client-only, cosmetic).

## 7. Acceptance criteria
- [x] Classic, slim, old 64 × 32 and an HD skin all render correctly, both layers, front / back / sides checked (CH1; 64 × 32 + HD re-checked in CH6)
- [x] Bad files (not PNG, wrong size, > cap, corrupt) are refused with a message; the server rejects them too (CH6)
- [x] Two clients over LAN see each other's skins; a late joiner sees everyone's; skins persist after a reload (CH2 two-profile test; owner's LAN games)
- [x] Teams readable at 30 m with arbitrary skins (owner decision: team-coloured name tags, no markings)
- [x] Hit zones match the model (head / chest / stomach / legs checked in the dev viewer and online)
- [x] First-person arms on all guns and the knife, hip and ADS
- [x] Third- and first-person animation sets complete; owner signs off the feel
- [x] 16 characters on screen: 1 draw call each for the body (+1 shadow; the held weapon adds its own), 60 fps on the M4 Air in Chrome (CH6)
- [x] Perf checklist from docs/PERFORMANCE.md: Chrome F3 check passes with 16 characters (Safari / battery / production build not re-run for CH)

## 8. Open questions / risks
- Owner: team markings, hitbox numbers, death-cube colours, default skins (see the design doc).
- Joint seams: rotating half a limb leaves a gap or overlap at the elbow / knee. Plan: small overlap + a filler
  face; judge in the dev viewer.
- Third-person hit zones don't follow poses (leaning, sliding). Same as today.
- Mod references are for looks only (no code or file copying).
- HD skins lose detail when scaled to 64 × 64 (acceptable; a later option could keep 128 × 128).

## 9. Results

### CH6 (2026-12-13): perf + close-out ✅
- **Stress test** (temporary `game/Crowd.ts`, practice **F6**, removed after the check; commit `f0ae05c` has it): fake players with default skins (team
  looks), a random primary + pistol + karambit, name tags with the same line-of-sight rays as real players, and the full
  animation set: walk / run / sprint / crouch, strafe, aim, firing with tracers and positional sound (near-misses, no
  damage), reload, bolt / pump, weapon switch, knife slash / stab. They wander near you using map-only ground and wall rays.
- **Owner, MacBook Air M4, Chrome, 1.5× render resolution, all 16 active:** steady **16.6 ms** frames (60 fps), sim
  **0.3–0.4 ms**, worst frame **17.7 ms** (budget: worst < 20 ms).
- This PC: 6–9 crowd characters in view add ~20 draw calls (body + weapon + shadow each); median frame CPU 1.4 ms.
- **Skin files re-checked:** 64 × 32 converts (mirrored limbs, no overlay layer as in Minecraft), 128 × 128 HD scales to
  64 × 64 with both layers; refused with a message: JPEG, 50 × 50, corrupt PNG, > 2 MB. Server `validateSkinPng`:
  canonical OK; JPEG / corrupt "not a PNG", raw HD "must be 64 × 64", 3 MB "too big".

### CH1 (2026-12-12): built, waiting for the owner's look
- Shared: `character/skin.ts` (layout tables, `faceRect`, `guessSlim`, `validateSkinPng`, `CHARACTER` heights).
  `combat.ts` hitboxes use them: head 0.45 m from 1.35 m, zones legs < 0.675 / stomach < 0.95; crouched heights from
  the deep-crouch pose (hips 0.30, shoulders 0.86). The server picks this up through `rayHitPlayer` (no server change).
- Client: `render/character/`: `CharacterGeometry` (both layers, split limbs with joint caps, rigid skin weights,
  12 bones, shared per arm width), `Ik` (two-bone limb IK), `Character` (replaces `render/Avatar.ts`: legs IK'd to the
  feet, arms IK'd onto the gun, torso lean / twist, head look, breathing; same weapon / attachment API), `SkinTexture`
  (decode PNG, 64 × 32 conversion, HD downscale, base forced opaque, palette, PNG export), `DefaultSkins`.
- Third-person guns are ~1.3× real size (blocky arms swallow real-size rifles); rifles held in a bladed stance
  (torso twisted 0.7 rad), pistols two-handed at eye level, knife one-handed.
- Remote players wear their team side's default skin; practice dummies are characters in the dummy skin with
  colliders matching the model (16 × 12 × 4 px body incl. arms, 8 px head). Death cubes use the skin palette.
- `/characters.html` dev viewer: all skins, poses (idle / walk / run / crouch / crouch walk / air / slide), weapons,
  pitch, turn, hitbox wireframes, drop-in custom skin with slim toggle.
- Verified: typecheck; dev viewer screenshots (front, side, crouch, slide, pistol, knife, look-up, run, hitboxes over
  models); practice: dummies stand empty-handed, headshot 100 → 32, body shot 100 → 73; online (two tabs): the Teal
  joiner renders as the SWAT character holding their rifle, no console errors.
- Not yet: the owner's look check on the Mac; perf with 16 characters (expected 1 draw call each + shadow).
- Known gaps: the flashlight shader term uses the unskinned normal for characters (positions are right; facing is
  approximate on bent limbs). Joint wedges show the cap colour when limbs bend hard.

### Knife + sprint follow-ups (2026-12-12, owner)
- **Karambit:** the knife is now a blocky karambit built in code (`render/ProcModels.ts`, loaded as `proc:karambit`
  through `loadWeaponModel`; replaces the asset pack's bayonet): finger ring, dark grip with a yellow liner, curved
  claw blade with a bright edge. First person: reverse grip close to the chest, ring on the left of the fist, claw
  curling out to the right; a full spin around the handle when drawn; slashes alternate forehand / backhand with a
  bigger arc; stab punches forward. Third person holds it at the handle (grip point moved off the ring).
- **Sprint pose:** primaries keep the left tilt; pistols tip down moderately with a subtle turn to the left (owner:
  the first, steeper version was too much); the knife lowers straight down. First and third person. Firing snaps out
  of any of them.

### CH5 (2026-12-12): first-person animation
> The guns' part of this was replaced on 2026-12-23: real moving parts and moves as data, see `docs/design/WEAPONS.md` → Guns in your
> hands. `reloadPose`, `magReloadPose` and `magJolts` are gone. What's below is how it was, and why.

- `FirstPersonArms` gained per-frame hand overrides (`leftAt` / `rightAt` gun-local points, `leftAway` blend toward an
  off-screen point) plus `gripPoint` / `supportPoint`; `Viewmodel` drives them each frame.
- **Reload pose** (replaces the old dip, which hid the magazine well under the bottom edge): the gun blends in toward
  the centre, muzzle up, rolled over so the magazine and the hand working it are on screen
  (`Viewmodel.reloadPose`, chosen from rendered variants; pistols 70%).
- **Magazine reload, long guns (owner revisions):** the magazine isn't animated, so the hands stay just off screen,
  but the rifle stays in view (owner: "like the pistol ones"): `Viewmodel.magReloadPose` turns it side-on across the
  view, rolled toward the left hand that works the magazine (owner), with the mag well at the bottom edge, and `magJolts` sells the work below the frame (tug as the mag comes out
  at ~36%, seat + slap at ~63–74%, charging-handle rack twist at ~86%). Earlier versions: hand to the mag well (drew
  attention to a magazine that doesn't move), then a low dip (hid the rifle).
- **Pistols:** raised reload pose, the left hand cups the bottom of the grip (mag well), plus the same beats as
  rifles at 80% (owner): tug as the mag drops, seat + slap, then the slide snapping forward. The raised reload pose
  (pistols and shell-fed guns) rolls toward the left hand that does the work (owner). Shell-by-shell reloads (Sixer,
  shotguns) get no beats: each shell is too quick for them (owner).
- **Shells** (Breacher, Auto-12, Sixer): per shell the left hand drops off screen and pushes a shell into the loading
  port (`shellReload` passed from the game; the start delay before the first shell counts too).
- **Bolt / pump:** after each shot the right hand goes up to the bolt, back, forward, down (Longbow, Sparrow), with a
  small roll of the gun; the Breacher's left hand racks the fore-end. Shotgun pellets count as one blast.
- **Knife:** `Viewmodel.onSwing(stab)`: slash = wind up right, sweep across to the left and down, recover; stab = pull
  back, thrust. The knife no longer uses the gun's recoil kick.
- Verified with rendered frames through every phase (rifle, pistol, shotgun shells, pump, bolt, slash, stab).

### CH4 (2026-12-12): third-person animation
- **Network:** snapshot flags `PF.RELOADING` (held gun reloading), `PF.SWING` + `PF.STAB` (a knife swing started in
  the last `SWING_FLAG_TICKS` = 12 ticks, so a 30 Hz snapshot always catches it). Shots already arrive as `shot`.
- **Bug fixed on the way:** knife stabs never reached the server online. The stab was read from the ADS input bit,
  which the client only sends while holding a gun (so knife holders don't get the aiming walk speed). New input bit
  `BTN.ALT` carries the weapon's alt action (aim / stab) separately; ADS stays movement-only.
- **Character** (`CharacterAnim` input reused per player + `fire()` / `swing(stab)` events; switch and landing are
  detected internally): legs stride along the real move direction (strafe, backpedal); sprint lowers the gun across
  the chest; aiming raises the stock to the cheek; a recoil kick per shot; reload tips the gun and loops the left
  hand mag well → pouch → mag well (1 s), or feeds shells (0.45 s) on shell-reload guns; bolt snipers work the bolt
  with the right hand after each shot, the Breacher pumps with the left; a weapon switch brings the new weapon up from
  low (0.4 s); knife slash (wind up right, sweep across, recover, with torso twist) and stab (pull back, thrust);
  a small dip on landing.
- **RemotePlayers:** move direction from the interpolated motion in the player's own frame; flags → anim; the
  rising edge of SWING starts a swing; `onShot` from `Game.remoteShot` (shotgun pellets count as one blast).
- **Dev viewer:** poses sprint / aim / aim walk / strafe right / backpedal; Fire / Reload / Slash / Stab / Switch buttons.
- **Verified:** viewer frames for every action; online (two tabs in a private room) the other player saw 5 shots,
  the reload, aiming, sprint, the weapon switch, and stab / slash / stab; gun aiming unaffected by the input change.

### CH3 (2026-12-12): first-person arms
- `render/character/FirstPersonArms.ts`: an arms-only rigid-skinned mesh (`characterLayout(slim, armsOnly)`, both skin
  layers, 1 draw call) in the viewmodel camera's space, 0.5× the character's arm size (a real-size arm is 22 cm thick
  next to a real-size gun). After `Viewmodel.update` poses the gun (bob, sway, kick, reload dip, sprint, draw) the
  hands are put on it with two-bone IK, so they follow every gun motion.
- Hand points are shared with the third-person character (`handPoint`, `pistolSupport`, `holdFor` in Character.ts):
  same grip / handguard fractions per class + per-gun tweaks. In first person the fists wrap the gun (right fist
  around the lower receiver, left fist around the handguard, slightly to its left); under it they'd be off screen
  because the hip pose sits low (owner rule: the gun mustn't hide targets).
- Shoulders are anchored low and behind the camera so the forearms come in from the bottom corners; when a hand is
  out of reach the (off-screen) shoulder slides toward it. Knife: one hand (left arm collapsed). Pistols: both
  fists at the grip. Scoped snipers hide the arms with the viewmodel (flag survives a model finishing loading).
- Your look: `Game.armsLook` (set by main.ts): offline the locker's current choice, online what the room has for you
  (the server-echoed skin, or your team's outfit); recomputed only when something changes. Knife pose raised a little
  so its fist is on screen.
- Verified (screens): hip + aimed for rifles, shotgun, SMGs, bullpup, pistols, revolver, knife; holo sight aimed;
  sprint, reload, draw; slim arms; an uploaded skin's sleeves; online the arms wear the server-echoed skin.
  Cost ≈ 0.02 ms per frame.

### Held weapons pass (2026-12-12, owner: "sizing all over the place, they clip")
- Every gun keeps its real proportions: catalog length × class scale (long guns 1.2, pistols and knife 1.5), so a
  pistol < SMG < rifle < sniper; attachments and suppressors use the same scale.
- Placed by the stock: the aim frame pivots at the weapon's back end (long guns: right shoulder pocket, x 0.25 so it
  clears the head; pistols: held out in front of the chest; knife: low and forward). Looking up / down swings the
  barrel around the stock instead of the whole gun around the chest (it used to pass through the head).
- Hands: right hand at the pistol grip, left hand on the handguard, as fractions of the length from the stock
  (`HOLD` per class + `HOLD_GUN` per gun: bullpup, Hornet, Auto-12, Sixer); the left hand slides back along the
  handguard until the short blocky arm can reach. Pistols: two hands at the grip. Knife: one hand, half the pitch.
- Torso twist 0.75 rad for long guns (bladed stance). Hand grip point moved to the middle of the fist.
- Checked from 4 angles for all 15 weapons, at ±1 rad pitch, crouched, running and from 10 m.

### CH2 (2026-12-12): skins online + new main menu
- **Owner ask:** character customization in the menu; overhaul the menu to be nicer and easier for newcomers, with the
  character and skin as the central focus.
- **Menu** (`index.html`, `style.css`, `main.ts`): three columns over the map backdrop. Left = Play: **Quick Play**
  (joins the busiest room with space, or creates a room with the defaults; the subtitle says how many are on),
  **Practice**, join by code, open rooms (fold), create a room (fold). Centre = your character on a pedestal
  (`ui/Locker.ts` `CharacterStage`: own small WebGL canvas, renders only while the menu shows, drag to turn, low-ready
  pose with the head up, a spin + hop when you change skin), your name as an editable plate (pulses while empty;
  read-only in a match), a chip with your guns that opens the loadout tablet (now works from the main menu too).
  Right = Character: tiles for Team outfit, the 5 default skins, your uploads (× to remove) and Upload; Classic / Slim
  arms for uploads; drop a PNG anywhere on the menu. Top bar: logo, room + code + COPY INVITE when paused, How to play
  and Settings (modals). Bottom: a short controls strip + All controls. Pause uses the same layout (left = Resume,
  Loadout, Switch team, Restart, Leave). Stacks into one column under 1050 px.
- **Settings:** `skin` (`team` / `preset` / `upload` index) + `skinUploads` (≤ 6, canonical PNG data URLs, name,
  slim), validated on load.
- **Network:** shared `SkinChoice` + `SKIN_PRESETS` + `sanitizeSkinChoice` in `character/skin.ts`; C→S `skin` (sent on
  joining and on every change), S→C `skin` `[id, choice]` to everyone and one per player to late joiners
  (`apps/server/src/rooms/skins.ts` `SkinRelay`: validates PNG header / size, 1 change per second, memory only, dropped
  on leave). Server transport `maxPayload` raised to 32 KB (Colyseus default 4 KB is smaller than a skin).
- **Client store** `net/Skins.ts`: decodes uploads off the frame loop, owns their textures, `look(id, team)` /
  `palette(id, team)`; `RemotePlayers` re-dresses when its version changes; death cubes use the victim's real skin.
- **Verified** (two tabs, two browser profiles): Quick Play creates a room, the second Quick Play joins it; an uploaded
  slim skin and a preset reach the other player (remote character uses the relayed texture with slim arms); a
  mid-match switch to Desert Militia arrives; pause screen, How to play, Create room, and the loadout tablet from the
  main menu all checked in screenshots; typecheck clean.
