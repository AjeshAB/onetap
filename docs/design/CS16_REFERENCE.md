# Counter-Strike 1.6 / Condition Zero weapon reference

**Owner decision (2026-12-12):** BlockOps guns should *feel like CS 1.6 / Condition Zero* (CZ uses the 1.6 weapon code).
The numbers and formulas below come from the CS 1.6 game logic as reverse-engineered in
[ReGameDLL_CS](https://github.com/rehlds/ReGameDLL_CS) (`regamedll/dlls/weapons.h`, `wpn_shared/wpn_*.cpp`, `player.cpp`,
`weapons.cpp`, `cbase.cpp`) and the Half-Life SDK (`pm_shared.c`). We use the values (facts) and re-implement the logic in our
own code (`packages/shared/src/weapons/WeaponState.ts`, `combat.ts`); no source was copied.

## BlockOps balance pass (owner, 2026-12-12) — read this first

CS numbers are the starting point, but **blocky heads are big and easy to hit**, so the cast is more forgiving:

- **Headshot ×2.5 for every gun** (CS: ×4). AK/M4 need 2 headshots; nothing one-taps except the two rules below.
- **Ground rules:** **AWP kills in one hit anywhere** (zones: legs ×1 so a leg hit also kills; chest/stomach already do).
  **Scout kills with one headshot** (zones: head ×4 → 255) and two body shots.
- **Weak-vs-armor guns get buffed** by raising their armor ratio so pistols need ~5–6 body shots and SMGs ~6–7
  (AK, M4, AWP, Scout unchanged). Shotguns: tune when ported.
- **Knife slash 40** (3 slashes through armor); stab 65 and the ×3 backstab stay CS.
- **Suppressors (R4, Whisper):** a bit less damage and better accuracy (R4 30 dmg / standing spread 0.016; Whisper 30 dmg /
  ~15% tighter spread). CS's silenced M4A1/USP were less accurate, which the owner reversed. Attach times stay CS (2 s / 3 s).
- **Only guns that exist both in CS and in our asset pack are ported** (owner: "the intersection is fine"):
  Long Pump, Sawn-Off and the three revolvers are dropped, as are the spare CS guns (FAMAS, SG 552, UMP45).

Per-gun balance values to use in M4 (body shots to kill at ~10 m, kevlar + helmet):

| Ours (CS) | Armor ratio CS → ours | Zone overrides | Head / body hits at ~10 m |
|---|---|---|---|
| KV-47 (AK-47) ✅ | 1.55 | — | 2 / 4 |
| R4 (M4A1) | 1.4 | — | 2 / 5 |
| ~~KV-47 Folder (Galil)~~ (cut) | 1.55 | — | 2 / 5 |
| BX Bullpup (AUG) | 1.4 | — | 2 / 5 |
| Longbow (AWP) | 1.95 | legs ×1 | 1 / 1 anywhere |
| Sparrow (Scout) | 1.7 | head ×4 | 1 / 2 |
| ~~Hunter (G3SG1)~~ (cut) | 1.65 | head ×1.45 | 2 / 2 |
| ~~Tactical (SG 550)~~ (cut) | 1.45 | head ×1.9 | 2 / 3 |
| Breacher (M3), Auto-12 (XM1014) | — → **2** (pellets ignore armor) | — | 1 / 1 up close if most pellets hit |
| Buzz-5 (MP5) | — (1) → **1.55** | — | 4 / 6 |
| Hornet (P90) | 1.5 → **1.8** | — | 3 / 6 |
| Service (P228) ✅ | 1.25 → **1.5** | — | 2–3 / 5–6 |
| Whisper (USP) | — (1) → **1.4** | — | 3 / 6 |
| G-18 (Glock-18) | 1.05 → **1.8** | — | 3 / 6 |
| Hand Cannon (Desert Eagle) | 1.5 | — | 2 / 3 |
| Knives (all four) ✅ | 1.7 | — | slash 3, stab 2, backstab 1 |
| **Sixer** (ours, no CS gun) | 1.5 | one headshot kills | 1 / 2 · 80 dmg, 92 rpm, 6 rounds, one-round reload (0.35 + 0.45 s/round), firing cancels |

All of the above are implemented (✅ = in the game since M3; the rest since the loadout update the same day).

## Owner choices for the port

| Topic | CS 1.6 | BlockOps (decided 2026-12-12) |
|---|---|---|
| Headshot | ×4 | ~~×4~~ → **×2.5** after the balance pass (AWP/Scout rules above) |
| Armor | bought (kevlar + helmet) | **Everyone always has kevlar + helmet** (doesn't deplete). Legs unarmored. |
| Recoil / spread | KickBack + accuracy model | **Ported exactly** (seeded RNG, identical on client and server) |
| Movement | weapon max speed, no sprint | **Weapon speed (CS numbers) + our Shift sprint (≈1.35×)** |
| ADS | none (only scoped guns zoom) | Kept: RMB zooms (adsFov) and multiplies spread by `adsSpreadMul` (0.85) |
| Fire modes | none (FAMAS/Glock burst only) | Kept: `V` auto/semi on rifles |
| Health regen | none | Kept (casual, owner's earlier decision) |

## Units

1 CS unit = **0.025 m** (72-unit player = 1.8 m). So 500 units (range step) = **12.5 m**, 140 u/s = 3.5 m/s,
170 u/s = 4.25 m/s, 250 u/s = 6.25 m/s. KickBack/punch angles are degrees.

## Damage

- **Hit groups** (TraceAttack): head ×4, chest ×1, stomach ×1.25, arms ×1, legs ×0.75. Our zones by hit height:
  legs below the hips (0.8 m, lower when crouched), stomach the next 0.25 m, chest up to the shoulders (1.38 m), head cube above.
- **Range falloff** (FireBullets3): `damage = int(damage × rangeMod ^ (distance_units / 500))`. Shotgun pellets use their own falloff
  (`(1 − trace fraction) × 20`, no range modifier).
- **Armor** (TakeDamage, ARMOR_RATIO = 0.5, ARMOR_BONUS = 0.5): health damage = `damage × 0.5 × weaponArmorRatio` (≤ 1) for armored
  hit groups (head needs the helmet; legs are never armored). Armor points deplete in CS. We keep armor full for simplicity.

## Weapons (CS name → our name)

Cycle = seconds between shots (RPM = 60 / cycle). Speed = max speed in units/s (250 = knife).

| CS | Ours | Dmg | Armor ratio | Range mod | Cycle | Mag | Reload | Speed |
|---|---|---|---|---|---|---|---|---|
| AK-47 | **KV-47** ✅ | 36 | 1.55 | 0.98 | 0.0955 | 30 | 2.45 | 221 |
| M4A1 (unsil.) | R4 Carbine | 32 (sil. 33) | 1.4 | 0.97 (sil. 0.95) | 0.0875 | 30 | 3.05 | 230 |
| Galil | ~~KV-47 Folder~~ (cut) | 30 | 1.55 | 0.98 | 0.0875 | 35 | 2.45 | 240 |
| AUG | BX Bullpup | 32 | 1.4 | 0.96 | 0.0825 (zoomed 0.135) | 30 | 3.3 | 240 |
| FAMAS | (spare) | 30 (burst 34) | 1.4 | 0.96 | 0.0825 (burst 0.55) | 25 | 3.3 | 240 |
| SG 552 | (spare) | 33 | 1.4 | 0.955 | 0.0825 (zoomed 0.135) | 30 | 3.0 | 235 / 200 |
| AWP | Longbow | 115 | 1.95 | 0.99 | 1.45 | 10 | 2.5 | 210 / 150 |
| Scout | Sparrow | 75 | 1.7 | 0.98 | 1.25 | 10 | 2.0 | 260 / 220 |
| G3SG1 | ~~Hunter~~ (cut) | 80 | 1.65 | 0.98 | 0.25 | 20 | 3.5 | 210 / 150 |
| SG 550 | ~~Tactical~~ (cut) | 70 | 1.45 | 0.98 | 0.25 | 30 | 3.35 | 210 / 150 |
| M3 Super 90 | Breacher | 9 × 20 | — | pellet falloff | 0.875 | 8 | shell by shell | 230 |
| XM1014 | Auto-12 | 6 × 20 | — | pellet falloff | 0.25 | 7 | shell by shell | 240 |
| MP5 Navy | Buzz-5 | 26 | — | 0.84 | 0.075 | 30 | 2.63 | 250 |
| P90 | Hornet | 21 | 1.5 | 0.885 | 0.066 | 50 | 3.4 | 245 |
| UMP45 | (spare) | 30 | — | 0.82 | — | 25 | 3.5 | 250 |
| P228 | **Service** ✅ | 32 | 1.25 | 0.8 | 0.15 | 13 | 2.7 | 250 |
| USP | Whisper | 34 (sil. 30) | — | 0.79 | 0.15 | 12 | 2.7 | 250 |
| Glock-18 | G-18 | 25 | 1.05 | 0.75 | 0.15 (burst 0.5) | 20 | 2.2 | 250 |
| Desert Eagle | Hand Cannon | 54 | 1.5 | 0.81 | 0.225 | 7 | 2.2 | 250 |
| Knife | **Butterfly, Combat Knife, Tanto, Tomahawk** ✅ | slash 15 / stab 65 | 1.7 | — | slash 0.4 / stab 1.1 | — | — | 250 |

Knife reach (owner, 2026-12-13): CS's 48 / 32 units (1.2 / 0.8 m) are measured from the eye and felt like "I need to be inside the enemy". Ours: slash 1.9 m, stab 1.5 m to the body surface, plus a 0.35 m hit volume around the aim line (`KNIFE.hitPad`, like CS's hull trace). Players: slash hits from ~2.1 m centre to centre, stab ~1.6–1.8 m, even 17° off target. Tunable in F4 → Knives.

Not ported (no CS equivalent; owner: intersection only): Long Pump, Sawn-Off, Sixer / Classic / Snub revolvers.

## Accuracy and spread

Spread is a CS "vecSpread": per shot `x = U(−.5,.5) + U(−.5,.5)`, same for `y`, direction = forward + x·spread·right + y·spread·up.
Branches are checked air → moving (speed > threshold) → ducking → standing. Spread uses the accuracy *before* the shot.

**Shot-count weapons** (rifles/SMGs): after each shot `acc = shots^pow / div + base` (capped); `div` is integer division for
the AK (so bullets 1–5 stay at `base`, then it jumps to the cap). Initial accuracy (deploy/reload) and spread terms:

| Weapon | init | base | div | pow | cap | air | moving (threshold) | standing |
|---|---|---|---|---|---|---|---|---|
| AK-47 | 0.2 | 0.35 | 200 (int) | 3 | 1.25 | 0.04 + 0.4·acc | 0.04 + 0.07·acc (140 u/s) | 0.0275·acc |
| M4A1 | 0.2 | 0.3 | 220 | 3 | 1.0 | 0.035 + 0.4·acc | 0.035 + 0.07·acc (140) | 0.02·acc (sil. 0.025) |
| Galil | 0.2 | 0.35 | 200 | 3 | 1.25 | 0.04 + 0.3·acc | 0.04 + 0.07·acc (140) | 0.0375·acc |
| FAMAS | 0.2 | 0.3 | 215 | 3 | 1.0 | 0.03 + 0.3·acc | 0.03 + 0.07·acc (140) | 0.02·acc (+0.01 non-burst) |
| AUG | 0.2 | 0.3 | 215 | 3 | 1.0 | 0.035 + 0.4·acc | 0.035 + 0.07·acc (140) | 0.02·acc |
| SG 552 | 0.2 | 0.3 | 220 | 3 | 1.0 | 0.035 + 0.45·acc | 0.035 + 0.075·acc (140) | 0.02·acc |
| MP5 Navy | 0.0 | 0.45 | 220.1 | 2 | 0.75 | 0.2·acc | (none) | 0.04·acc |
| P90 | 0.2 | 0.45 | 175 (int) | 2 | 1.0 | 0.3·acc | 0.115·acc (170) | 0.045·acc |

Shots-fired decay on trigger release: cap at 15, wait 0.4 s, then −1 every 0.0225 s (we also reset accuracy to `init` when it
reaches 0, as ReGameDLL's fix does). Pistols reset the shot count on release.

**Time-based weapons** (pistols): on each shot `acc −= (recover − timeSinceLastShot) × rate`, clamped; spread uses `(1 − acc)`.

| Weapon | init | recover | rate | min | max | air | moving (any) | duck | stand |
|---|---|---|---|---|---|---|---|---|---|
| P228 | 0.9 | 0.325 | 0.3 | 0.6 | 0.9 | 1.5 | 0.255 | 0.075 | 0.15 |
| USP | 0.92 | 0.3 | 0.275 | 0.6 | 0.92 | 1.2 (sil. 1.3) | 0.225 (0.25) | 0.08 (0.125) | 0.1 (0.15) |
| Glock-18 | 0.9 | 0.325 | 0.275 | 0.6 | 0.9 | 1.0 (burst 1.2) | 0.165 (0.185) | 0.075 (0.095) | 0.1 (0.3) |
| Desert Eagle | 0.9 | 0.4 | 0.35 | 0.55 | 0.9 | 1.5 | 0.25 | 0.115 | 0.13 |

**Snipers:** AWP air 0.85, moving 0.25 (>140) / 0.1 (>10), duck 0, stand 0.001, +0.08 unscoped. Scout air 0.2, moving 0.075 (>170),
duck 0, stand 0.007, +0.025 unscoped. G3SG1/SG550 use time-based accuracy (`(dt·0.3)+0.55` / `(dt·0.35)+0.65`, cap 0.98) and
spread × (1 − acc). **Shotguns:** fixed cone 0.0675 (M3, 9 pellets) / 0.0725 (XM1014, 6 pellets).

## Recoil (view punch)

Bullets go where `view + punch` points; the camera shows the punch too. The punch decays each tick like HL's
`PM_DropPunchAngle`: `len −= (10 + len·0.5) · dt` (degrees). After each shot (vanilla KickBack):

```
up  = shots == 1 ? up_base  : shots·up_modifier  + up_base
lat = shots == 1 ? lat_base : shots·lat_modifier + lat_base
punch.up = min(punch.up + up, up_max)
punch.side += ±lat toward the current direction, clamped to ±lat_max
flip direction with chance 1/(direction_change + 1)
```

KickBack args (up_base, lat_base, up_mod, lat_mod, up_max, lat_max, dir_change), checked in this order:

| Weapon | order | moving (any speed) | air | duck | stand |
|---|---|---|---|---|---|
| AK-47 | move, air, duck, stand | 1.5, .45, .225, .05, 6.5, 2.5, 7 | 2, 1, .5, .35, 9, 6, 5 | .9, .35, .15, .025, 5.5, 1.5, 9 | 1, .375, .175, .0375, 5.75, 1.75, 8 |
| M4A1 / Galil | move, air, duck, stand | 1, .45, .28, .045, 3.75, 3, 7 | 1.2, .5, .23, .15, 5.5, 3.5, 6 | .6, .3, .2, .0125, 3.25, 2, 7 | .65, .35, .25, .015, 3.5, 2.25, 7 |
| FAMAS / AUG | move, air, duck, stand | 1, .45, .275, .05, 4, 2.5, 7 | 1.25, .45, .22, .18, 5.5, 4, 5 | .575, .325, .2, .011, 3.25, 2, 8 | .625, .375, .25, .0125, 3.5, 2.25, 8 |
| SG 552 | move, air, duck, stand | 1, .45, .28, .04, 4.25, 2.5, 7 | 1.25, .45, .22, .18, 6, 4, 5 | .6, .35, .2, .0125, 3.7, 2, 10 | .625, .375, .25, .0125, 4, 2.25, 9 |
| MP5 Navy | air, move, duck, stand | .5, .275, .2, .03, 3, 2, 10 | .9, .475, .35, .0425, 5, 3, 6 | .225, .15, .1, .015, 2, 1, 10 | .25, .175, .125, .02, 2.25, 1.25, 10 |
| P90 | air, move, duck, stand | .45, .3, .2, .0275, 4, 2.25, 7 | .9, .45, .35, .04, 5.25, 3.5, 4 | .275, .2, .125, .02, 3, 1, 9 | .3, .225, .125, .02, 3.25, 1.25, 8 |

Pistols (vanilla): fixed punch up 2° per shot (P228, USP, Deagle); Glock none. AWP/Scout: punch 2° up. G3SG1/SG550: up
`rand(0.75, 1.75) + punch·0.25`, side `rand(−0.75, 0.75)`. M3: up rand 4–6 (air 8–11); XM1014: up rand 3–5 (air 7–10).

## Knife

Swing 15 damage, 48 units (1.2 m), 0.4 s (0.35 s on a miss). Stab 65 damage, 32 units (0.8 m), 1.1 s (1.0 s on a miss).
Backstab: if attacker and victim face the same way (dot > 0.8), damage ×3. Armor ratio 1.7. Speed 250.

## What this means in our game (after the balance pass, kevlar + helmet on everyone)

| | Head | Chest | Stomach | Legs |
|---|---|---|---|---|
| KV-47 (AK) at 15 m | 68 (2 shots) | 27 (4 shots) | 34 (3) | 26 (4) |
| Service (P228) at 5 m / 30 m | 54 / 34 (2 / 3) | 22 / 14 (5 / 8) | 27 / 17 | 22 / 14 |
| Knife | slash 85 / stab 138 | slash 34 (3) / stab 55 (2), backstab 166 | | |
