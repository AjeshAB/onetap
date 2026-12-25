# Attachments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players can fit sights, suppressors, lasers and lights to One Tap's guns again, and everyone in the match sees them.

**Architecture:** The rules are pure code in `packages/shared`, run by client and server. The server owns which parts are applied and shares them in the roster. The client's rendering, sounds and MODIFY screen are taken from the old branch, cut down to the parts below.

**Tech Stack:** TypeScript, three.js, Colyseus; tests are `npx tsx scripts/*-test.ts`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-25-attachments-design.md`

**Old code:** local branch `one-tap`. Read a file with `git show "one-tap:<path>"`. "Port" means: take what the listed parts need, leave out grips, Holo Hood, 2×, Twins, grenades, Zombies, Gun Game, weather and the sea.

## Global Constraints

- Part ids: `reddot-b` (Micro Dot), `suppressor`, `laser-a` (Red), `laser-b` (Blue), `flashlight-a` (Flashlight), `flashlight-b` (Compact Light).
- Numbers and mount points are the old ones, unchanged. Read `docs/PLAYBOOK.md` and `docs/ANIMATION.md` before Tasks 3 to 6.
- 60 fps on a MacBook Air M4: at most 300 draw calls, 4 ms CPU a frame, 30 shader programs. No allocation per frame or tick.
- `packages/shared` has no three.js or DOM imports.
- Work on branch `attachments`. Stage explicit paths; leave out `README.md` and `docs/DEPLOY_EC2.md`. Not a release: no version bump, no push.
- Every task ends with `npm run typecheck` passing and a commit.

## Review Focus

1. New gun and its parts picked while alive, past the 10 s: the gun in hand keeps its own parts until the respawn. (Task 2)
2. Damaged or older saved choices, or junk sent to the server: ignored, the rest kept, nothing crashes. (Tasks 1, 2)
3. Laser pointed at the sky, a wall at arm's length, or while reloading: the beam stays on its gun and never crosses the screen. (Task 6)
4. Switching weapons or parts quickly while models load: never two sights, or a part of the previous gun. (Task 3)
5. `T` already bound to something else by the player: that binding stays, the new action starts without a key. (Task 4)

---

### Task 1: The rules

**Files:** Create `packages/shared/src/weapons/attachments.ts`; modify `weapons/defs.ts`, `weapons/WeaponState.ts`, `index.ts`; test `scripts/attachments-test.ts`.

**Produces:**
```ts
export type AttSlot = 'optic' | 'barrel' | 'rail';
export type AttachmentSet = Partial<Record<AttSlot, string>>;
export type GunAttachments = Record<string, AttachmentSet>;            // by gun id
export interface WeaponMods { suppressed: boolean[]; optic: string[]; rail: string[] } // by loadout slot; '' = none
export const ATTACHMENTS: Record<string, { id: string; name: string; slot: AttSlot; hipSpreadMul?: number; color?: number; light?: boolean; desc: string }>;
export function cleanAttachments(raw: unknown): GunAttachments;        // only known guns, and parts that fit them
export function modsFor(loadout: WeaponDef[], att: GunAttachments): WeaponMods;
export function sameMods(a: WeaponMods, b: WeaponMods): boolean;
export function effectiveGun(def: GunDef, suppressed: boolean): GunDef; // defs.ts; cached, no allocation after the first call
export function createWeaponState(loadout: WeaponDef[], mods?: WeaponMods): WeaponState; // + suppressed, optic, rail, railOn
// GunDef gains slots?: Partial<Record<AttSlot, readonly string[]>> and suppressor?: { damage; rangeMod?; spread? }; WeaponInput gains railOn?: boolean
```

- [ ] **Step 1: Failing test**, with these checks:
```ts
const fits = (g: GunDef) => [g.slots?.optic, g.slots?.barrel, g.slots?.rail].map((l) => (l ?? []).join()).join(' | ');
for (const g of [LONGBOW, SPARROW]) check(fits(g) === ' |  | laser-a,laser-b,flashlight-a,flashlight-b', `${g.name}: rail only`);
for (const g of [SERVICE, WHISPER, G18]) check(fits(g) === 'reddot-b | suppressor | laser-a,laser-b,flashlight-b', `${g.name}: all three`);
for (const g of [HANDCANNON, SIXER]) check(fits(g) === 'reddot-b |  | laser-a,laser-b,flashlight-b', `${g.name}: no suppressor`);
check([SERVICE, WHISPER, G18].map((g) => effectiveGun(g, true).damage).join() === '28,30,22', 'suppressed damage');
check(effectiveGun(SERVICE, false) === SERVICE && effectiveGun(SERVICE, true) === effectiveGun(SERVICE, true), 'cached');
check(oneTapKills(effectiveGun(G18, true), 'head', false), 'a suppressed headshot still kills');
// spread(gun, { rail, railOn, ads, suppressed }): currentSpread standing still on the ground
check(near(spread(LONGBOW, { rail: 'laser-a', railOn: true, ads: 0 }), 0.8 * spread(LONGBOW, { ads: 0 })), 'laser: 20% tighter unscoped');
check(spread(LONGBOW, { rail: 'laser-a', railOn: false, ads: 0 }) === spread(LONGBOW, { ads: 0 }), 'laser off: nothing');
check(spread(LONGBOW, { rail: 'laser-a', railOn: true, ads: 1 }) === spread(LONGBOW, { ads: 1 }), 'laser scoped in: nothing');
check(spread(SIXER, { rail: 'flashlight-b', railOn: true, ads: 0 }) === spread(SIXER, { ads: 0 }), 'a light changes nothing');
check(spread(WHISPER, { suppressed: true, ads: 0 }) < spread(WHISPER, { ads: 0 }), 'the Whisper gets more accurate');
check(spread(SERVICE, { suppressed: true, ads: 0 }) === spread(SERVICE, { ads: 0 }), 'the Service does not');
for (const junk of [null, 7, 'x', [], { kv47: { rail: 'laser-a' } }, { longbow: null }, { longbow: { optic: 'reddot-b', rail: ['laser-a'] } }, JSON.parse('{"__proto__":{"rail":"laser-a"}}')])
  check(Object.values(cleanAttachments(junk)).every((a) => !Object.keys(a).length), `junk: ${JSON.stringify(junk)}`);
check(JSON.stringify(cleanAttachments({ service: { optic: 'holo-b', rail: 'laser-b' } })) === '{"service":{"rail":"laser-b"}}', 'a part that is gone goes, the rest stays');
```
- [ ] **Step 2:** `npx tsx scripts/attachments-test.ts`. Expected: fails on the missing exports.
- [ ] **Step 3: Implement.** Port the values from the old `attachments.ts` and `defs.ts`. The laser's factor applies as `1 - 0.2 * (1 - ads)`, after `unscoped`. `railOn` missing from the input means on.
- [ ] **Step 4:** Run it with `onetap-rules`, `movement` and `keybinds` tests in parallel. Expected: no FAIL line.
- [ ] **Step 5:** Commit `Attachments: the rules`.

### Task 2: The server

**Files:** Modify `packages/shared/src/protocol.ts`, `apps/server/src/rooms/MatchRoom.ts`; test `scripts/attachments-online-test.ts`.

**Consumes:** Task 1. **Produces:**
```ts
// client → server 'attach' GunAttachments (all guns; also join option `att`); server → client 'mods' WeaponMods
BTN.LIGHT = 16384;  PF.SUPPRESSED = 512; PF.LASER = 1024; PF.LIGHT = 2048;  SPEC_F.RAIL_ON = 128;
// InputExtras gains railOn?: boolean (missing = on); decodeInput puts it in weapon.railOn
// SpawnMsg and RosterEntry gain mods?: WeaponMods  (what is applied; optional so older replays still read)
// join option botParts?: boolean  (dev server only, like 'tune': bots get random parts, for looks and speed)
```

- [ ] **Step 1: Failing test** in a private room, two clients, same shape as `warmup-test.ts`:
  - joins with `att: { longbow: { rail: 'laser-a' } }`: its spawn `mods.rail[0]` and the other's roster entry say `laser-a`; the other's snapshots carry `PF.LASER`; after an input without `BTN.LIGHT` they don't.
  - within 10 s, not fired: `attach` with `service.barrel` answers `mods` with `suppressed[1] === true`.
  - after firing: `attach` changing the sight answers at once; changing the rail changes nothing until the next spawn.
  - after firing: `loadout` Sparrow plus `attach { longbow: laser-a, sparrow: flashlight-a }`: the roster still shows Longbow with `laser-a`; after the respawn, Sparrow with `flashlight-a`.
  - `attach` with `null`, `'x'`, `{ longbow: 5 }` and a 200 kB string: still connected, no parts.
- [ ] **Step 2:** Run against the dev server. Expected: FAIL lines for the missing `mods`.
- [ ] **Step 3: Implement.** The player keeps `att = cleanAttachments(raw)`; every new weapon state gets `modsFor(loadout, att)`. `attach` applies the sight always, the rest only if `canSwapNow(p)`; if anything changed it sends `mods` and the roster. A respawn that changes parts sends the roster too. Bullets use `effectiveGun`. `HEAR_SUPPRESSED = 25`.
- [ ] **Step 4:** Run it with `onetap`, `warmup`, `spectator` and `cheats` tests in parallel. Expected: all exit 0.
- [ ] **Step 5:** Commit `Attachments: the server applies and shares them`.

### Task 3: The parts on the guns

**Files:** Create `apps/client/src/render/Optics.ts`, `Sights.ts` (Micro Dot only), `Reticles.ts`; modify `game/WeaponCatalog.ts`, `render/ProcModels.ts`, `WeaponModels.ts`, `ScopeLens.ts`, `Viewmodel.ts`, `character/Character.ts`; restore `scripts/fix-attachments.mjs`, `scripts/convert-ugp.mjs` and their sources in `assets-src/weapons`, cut to the shipped parts.
Models, in `apps/client/public/models/weapons/attachments/`: `laser-a`, `laser-b`, `flashlight-b`; `grey/` `laser-a`, `laser-b`, `flashlight-a`, `flashlight-b`; `ugp/silencer-2`.

**Produces:**
```ts
Viewmodel.setWeapon(v: WeaponVisual, suppressed?: boolean, optic?: string | null, rail?: string | null)
Viewmodel.setOptic(id: string | null): Promise<void>; setRail(id: string | null): Promise<void>; setSuppressed(on: boolean): Promise<void>
Viewmodel.setReticle(r: ReticleChoice | null): void; hasOptic: boolean; railEmitter(out: THREE.Vector3): boolean
Character.setParts(optic: string | null, rail: string | null, suppressed: boolean): void; railEmitter(out: THREE.Vector3, dir: THREE.Vector3): boolean
interface ReticleChoice { shape: ReticleShape; color: ReticleColor }
```

- [ ] **Step 1:** Port. The snipers keep today's `ScopeLens`; the Micro Dot's glass uses its frame copy, so there is one copy a frame at most. A finished load is dropped when gun or part has changed since.
- [ ] **Step 2: Failing check, then fix:** a page script calls `setWeapon` and `setOptic` for all seven guns 50 times without waiting, then waits for the loads. Expected: exactly one sight, one rail part and one suppressor at most, all belonging to the last call.
- [ ] **Step 3: Look:** screenshots of every gun with every part, in hand, aimed and on another player, beside the same shots from `one-tap`. Expected: same place, size and colours; the dot is on the crosshair.
- [ ] **Step 4:** Commit `Attachments: the parts on the guns`.

### Task 4: Settings, the key and your own gun

**Files:** Modify `ui/settings.ts`, `input/keybinds.ts`, `game/Weapon.ts`, `game/Game.ts`, `net/Net.ts`, `audio/Sfx.ts`, `audio/GunShots.ts`, `ui/Hud.ts`, `main.ts`, `index.html` (help); test `scripts/keybinds-test.ts`, `scripts/attachments-test.ts`.

**Consumes:** Tasks 1 to 3. **Produces:** action `'light'` (group `FIGHT`, label `Laser / light`, keys `['KeyT', '']`) and:
```ts
Settings.attachments: GunAttachments; Settings.reticles: Record<string, ReticleChoice>
export function cleanReticles(raw: unknown): Record<string, ReticleChoice>; // Reticles.ts
Game.attachmentsFor(gunId: string): AttachmentSet
Game.pickAttachment(gunId: string, slot: AttSlot, id: string | null): void
Game.reticleFor(opticId: string): ReticleChoice | null               // default { shape: 'dot', color: 'red' }
Game.pickReticle(opticId: string, r: Partial<ReticleChoice>): void
```

- [ ] **Step 1: Failing tests:** `defaultBinds().light` is `KeyT`; `cleanBinds` of a save without `light` where chat has `KeyT` leaves chat alone and gives `light` `['', '']`; `cleanReticles({ 'reddot-b': { shape: 'star', color: 'red' } })` is `{}`.
- [ ] **Step 2:** Run both. Expected: FAIL on those.
- [ ] **Step 3: Implement.** `loadSettings` stops deleting `attachments` and `reticles` and cleans them. Port from the old `Game.ts`: the switch, the aimed dot in the HUD, the crosshair following the new spread, no flash and a fainter tracer when suppressed, `screw` sound and the SUPPRESSOR ON / OFF toast. Suppressed shots use the `<gun>_quiet` takes, which are still in the sound file. Practice applies every part at once.
- [ ] **Step 4:** Run both. Expected: no FAIL line. In practice: `T` toggles, and still does after being changed in CONTROLS.
- [ ] **Step 5:** Commit `Attachments: your own gun, saved choices, T`.

### Task 5: The MODIFY screen

**Files:** Modify `ui/LoadoutPanel.ts`, `ui/WeaponIcons.ts`, `ui/gunStats.ts`, `style.css`, `main.ts`.

**Consumes:** Task 4's `Game` methods, through the panel's host object. **Produces:** `attachmentIcon(id: string, gunId?: string): Promise<string>`, `weaponPreview(id: string, att: AttachmentSet): Promise<{ url: string; markers: Partial<Record<AttSlot, [number, number]>> }>`.

- [ ] **Step 1:** Port the old view: the MODIFY button in a gun's details, the preview with a marker per slot, option cards with NONE first, the changed stat bars, shape and colour under the Micro Dot. A gun shows only slots it has. Knives have no button. The view's own keys are listed in `TABLET_KEYS`.
- [ ] **Step 2: Browser check** at 1440×900 and 1024×640, by mouse and by keyboard only. Expected: each gun offers exactly the spec's table; a choice survives a reload; Esc goes back one view at a time; nothing is cut off; no console errors.
- [ ] **Step 3:** Commit `Attachments: MODIFY on the LOADOUT tab`.

### Task 6: Beams, lights and other players

**Files:** Create `render/Beams.ts`; modify `render/ShotLights.ts`, `game/Game.ts`, `net/RemotePlayers.ts`, `render/Warm.ts`.

**Consumes:** `PF.*`, `RosterEntry.mods`, both `railEmitter`s. **Produces:** `setFlashlight(i: number, pos: THREE.Vector3 | null, dir?: THREE.Vector3)` for `i < 4` (0 is yours), `RemotePlayers.forEachRail(cb)`, `RemotePlayers.suppressedOf(id: number): boolean`.

- [ ] **Step 1:** Port. The cone goes into today's `ShotLights` shader term as the same program, and is skipped when no light is on. The nearest three other lights are drawn. A beam ends at the first wall or player. Dead or hidden players have none. Other players' suppressed shots are quiet and carry 40 m.
- [ ] **Step 2: Check** in a room with `botParts`, by screenshot: aimed at the sky, at a wall 0.3 m away, reloading, sprinting, aiming, switching weapon, after death; Saffron and Afterhours, with water and club fog. Expected: the beam starts at the part and never crosses the view; lights fall on maps and players.
- [ ] **Step 3:** Commit `Attachments: beams, lights and other players' parts`.

### Task 7: Watching and replays

**Files:** Modify `replay/format.ts`, the replay recorder and player, `game/Game.ts`; test `scripts/replay-test.ts`, `scripts/spectator-test.ts`.

**Produces:** `OWN.RAIL_ON = 128`; `KeyFrame.mods?: WeaponMods`; `'mods'` in `RECORDED`. `REPLAY_FORMAT` stays 2.

- [ ] **Step 1: Failing tests:** a chunk with `mods` in its key frame and a `mods` message gives both back; a chunk without either still reads; the spectator's state carries `SPEC_F.RAIL_ON` and follows the switch.
- [ ] **Step 2:** Run both. Expected: FAIL on those.
- [ ] **Step 3: Implement.** In first person, watchers and replays show the watched player's parts, never your saved ones. Missing `mods` means none.
- [ ] **Step 4:** Run both, then `node scripts/replay/check.mjs`, and play a replay recorded on `main`. Expected: all pass, and the old replay plays without parts.
- [ ] **Step 5:** Commit `Attachments: spectating and replays`.

### Task 8: Speed and documents

**Files:** Modify `scripts/perf/perf.mjs` (`--parts` sets `botParts`), `docs/PERFORMANCE.md`, `docs/design/WEAPONS.md`, `docs/NEXT.md`, `docs/ROADMAP.md`, `CREDITS.md`, `CHANGELOG.md` (Unreleased); create `docs/adr/0017-attachments-return.md`; restore `docs/adr/0006-attachments-rendering.md`.

- [ ] **Step 1: Measure** `perf.mjs match <url> 25` on both maps, on `main`, then on the branch without and with `--parts`. One run at a time, so they don't disturb each other. Expected: no late frames, inside the budgets above. Over budget: draw fewer of others' lights before anything else, and tell the owner.
- [ ] **Step 2: Measure** `perf.mjs stalls`. Expected: no new frame over 25 ms when a part first appears.
- [ ] **Step 3:** Write the documents. Record which Mac was measured. An M4 Air has not been, unless it was.
- [ ] **Step 4:** Run typecheck, `npm run build` and every `scripts/*-test.ts`; independent ones in parallel. Expected: all exit 0.
- [ ] **Step 5:** Commit `Attachments: measured and written down`.
