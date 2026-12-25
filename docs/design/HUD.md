# HUD, kill feed, streaks and killcam (plan)

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

Status: **plan approved by the owner** (2026-12-13): all recommendations in section 11 accepted; weapon HUD vertical;
HUD minimal by default and immersive in Zombies (section 2b). Owner direction: health bottom-left with your head as its icon;
a CS-style weapon HUD bottom-right (minimal but rich); a minimap top-right; a kill / event log with icons (heads,
weapon silhouettes, headshot, grenades, fire, knife) instead of text; kill-streak announcements (CS / Valorant style);
and a killcam in the same visual language. Mockup: `docs/design/hud-mockup.html` (open in a browser; tabs: in play, just switched, killcam, Zombies).

## 1. One visual language

Everything on the HUD is built from the same five parts, so the feed, the killcam and the weapon HUD read as one system.

| Part | What it is | Made from |
|---|---|---|
| **Player head** | the 8 × 8 face of the player's skin plus the hat layer, drawn pixel-sharp (nearest-neighbour), with a 1 px team-colour frame | the skin we already hold for every player (`net/Skins.ts`): one small canvas per player, cached, redrawn only when they change skin |
| **Weapon silhouette** | flat white side view of the real model, facing right (CS-style) | `WeaponIcons.ts` already renders side views of the real models; add a "silhouette" variant (flat white, alpha only), cached per gun + attachments |
| **Glyphs** | 24 px icons for things that aren't guns: headshot, wallbang, through smoke, while blind, no-scope, frag, molotov / fire, flash, smoke, knife, fall, skull (suicide), join, leave, team switch, crown (top player), shield (spawn protection) | inline SVG, `currentColor`, same set as the tablet's `ICON` |
| **Panel** | dark translucent plate `rgba(14,17,23,0.6)`, 4 px radius, no border; "you" rows get the amber outline (`--accent` `#f0c24b`) | CSS tokens on `:root` |
| **Numbers** | tabular figures, heavy weight, the same font as the current HUD | existing |

Team colours stay as today; enemy names in the feed use their team colour, your own name is amber.

## 2. Layout

```
┌──────────────────────────────────────────────────────────────┐
│                     [ 42  ·  12:31  ·  38 ]   (score + timer) │ ┌───────┐
│                                                               │ │minimap│
│                                                               │ └───────┘
│                                                               │  kill feed
│                     STREAK BANNER (centre, upper third)       │  (5 rows)
│                                                               │
│                              +                                │
│                                                               │
│ event log (joins / leaves /                                   │
│ team switches, later chat)                                    │
│ [head] ████████████░░░ 76                    weapon HUD ──────┤
└──────────────────────────────────────────────────────────────┘
```

**Kill feed recommendation: top-right, directly under the minimap.** That's where CS, Valorant and CoD players look
for it, and kills are time-critical. Joins, leaves and team switches go **bottom-left above the health bar**
(Minecraft-style), which later becomes the chat. Kills stay readable during a fight because system messages never
push them away. If you'd rather have one log, it goes under the minimap.

## 2b. Minimal by default, immersive in Zombies

Owner: the HUD stays minimal, and in Zombies players should be immersed. Rules for every mode:

- **No big plates.** Only the feed / log rows and the health bar sit on small translucent chips. Everything else is
  text and silhouettes with a shadow.
- **Things appear when they matter, then fade:** the weapon list only on switch; feed rows 6 s; event rows 8 s;
  banners 1.5 s.
- **Health dims** to 50 % opacity when full and you haven't been hit for 5 s.

**Zombies profile (immersive):**

| Element | Zombies |
|---|---|
| Minimap, score + timer | off (round number top-left, points top-right, small) |
| Health | hidden when full; fades in when hurt; at low HP a red edge vignette + heartbeat does the talking |
| Weapon HUD | ammo number only, faint; silhouette + name only on switch / wall-buy |
| Kill feed | off; only team events in the log (down, revived, joined, left) |
| Streak banners | off (maybe round-end only) |
| Hitmarkers / damage numbers | subtle hitmarker only |

The profile is a per-mode setting (`hud: 'full' | 'immersive'`), so a later "minimal HUD" option for TDM is just a
switch.

## 3. Health (bottom-left)

- **Head icon** at the left corner of the bar (your skin's face, ~44 px). It flashes red for 0.15 s when you're hit
  and shows a small shield glyph while spawn-protected.
- **Bar** ~260 × 14 px, segmented every 25 HP (faint ticks) so "two body shots left" can be read at a glance.
- **Colour follows the HP, blended smoothly:** green (> 70 %) → yellow (50 %) → amber (30 %) → red (< 20 %, slow pulse).
  Regen re-colours it on the way back up.
- **Damage chip:** a white sliver shows the damage you just took and drains after 0.4 s (fighting-game style), so you
  can read how much a hit took.
- **Regen:** after the 3 s regen delay a soft light sweep runs along the bar while it refills (25 HP/s), so you can tell
  it's regenerating rather than frozen.
- **Number** to the right of the bar (`76`), plus `/150` only when the room's max HP isn't 100.

## 4. Weapon HUD — Valorant layout (owner 2026-12-13)

Replaces the earlier fixed column. Split the way Valorant does it:

- **Right edge, ~30 % up, vertical:** primary, secondary, knife as white silhouettes with their key (1 / 2 / 3).
  The one in hand is fully bright with an amber key; the others are faded. Always shown, no names.
- **Bottom centre:** the grenades as Valorant-style ability tiles (keys 4 / 5 / 6 under them, one white pip per
  grenade carried, `∞` in practice; used-up tiles dim; the one in hand gets an amber border). The ammo sits to their
  right: magazine big, size small behind a divider (`24 | 30`), reload as a thin bar under it, fire mode and
  attachment glyphs below. Grenade in hand: `2 LEFT` and `COOK`.
- Health stays bottom-left (owner).

## 5. Minimap (top-right)

- ~180 px square, rounded corners, player-centred and **rotating with your view** (CoD / Valorant). Fixed north-up is
  the alternative.
- **Map image:** a top-down orthographic render of the baked map made once at load (the map viewer tool already does
  top-down), tinted to match the HUD, with walls drawn darker. No per-frame map rendering: the image is just drawn rotated
  on a 2D canvas.
- **Markers:** you (amber arrow, centre), teammates (team-colour arrows, always), enemies **only when spotted**: a
  red dot for 2 s when they fire an unsuppressed gun (CoD-style; suppressors keep you off it), and while a teammate can
  see them (optional, later). Smoke clouds as grey discs, fires as orange discs, live grenades as small dots.
- **Zoomed in (owner):** shows only ~60 m around you (was 40, owner: too zoomed in), never the whole map, so it helps you find your way without
  giving the map away. Redrawn at 30 Hz, no allocations.
- Match score + timer stay top-centre as now.

## 6. Kill feed (top-right, under the minimap)

One row per kill, newest on top, 5 rows max, each row fades out after 6 s:

```
[head] Killer  (+ [head] Assister)   ═╦▶  [⊕ head] [⇶ wall] [☁ smoke] [✺ blind] [◎ no-scope]   [head] Victim
```

- **Weapon** as its silhouette (with a suppressor drawn on if it had one). Grenades: frag / molotov fire glyph /
  (flash only shows as an assist modifier). Knife: knife silhouette. Fall: fall glyph. Self-kill (own frag or fire):
  skull, killer side left empty.
- **Modifiers, CS-style, in this order:** headshot, wallbang, through smoke, killer was blind, no-scope (snipers).
- **Your rows:** amber outline (you killed) or a red tint (you died). The rest are plain.
- **Assists:** `+ [head] Name` small, after the killer.
- **Streak lines** are also posted to the feed for everyone (see 7): `[head] Name  🔥 UNSTOPPABLE`, and
  `[head] A  ended  [head] B's 7-kill streak`.

**Event log (bottom-left, above health):** `[head] Name joined`, `left`, `switched to Blue`, `is now host`,
`restarted the match`. Icon + head + text. 4 rows, fades after 8 s. Built from roster changes the client already
receives (no protocol change).

**Chat (owner 2026-12-13):** `/` opens a box under the log, above health; Enter sends (empty = cancel), Esc cancels.
Lines show as `[head] Name  text` in the same rows (10 s, 6 rows max), with a soft blip. The server relays to the
whole room: one line, ≤ 120 characters, at most 3 lines per 3 s per player. Practice: shows locally.

## 7. Kill streaks and multi-kills

Two separate counters, **both decided by the server** so everyone sees the same thing:

- **Multi-kill** (kills each within 4 s of the last one): DOUBLE KILL, TRIPLE KILL, QUAD KILL, RAMPAGE (5+).
  Shown to the killer only (big centre banner).
- **Streak** (kills without dying), announced **to everyone** in the feed and with a smaller banner for the killer:

| Kills | Name | Note |
|---|---|---|
| 3 | KILLING SPREE | |
| 5 | ON FIRE | (RAMPAGE is taken by the 5-kill multi-kill) |
| 7 | **UNSTOPPABLE** | |
| 10 | DOMINATING | |
| 15 | GODLIKE | |
| 20 | LEGENDARY | |

- **Shutdown:** ending a streak of 5+ gives the killer "SHUTDOWN" plus a feed line.
- **First blood:** the first kill of a match.
- **Revenge, headshot, knifed, longshot** stay as the small skill pop-ups under the crosshair (they're personal).
- **Banner:** the name with a glyph, a short punch-in (scale 1.2 → 1, 0.15 s), held 1.5 s. Synth stinger sounds from
  `Sfx` (no voice lines for now; an announcer voice pack could come later).

## 8. Killcam and death screen

Today: the camera stays where you died and turns to look at your killer, plus a text card. The new version keeps the
live look-at and wraps it in the same visual language:

- **Killer card (bottom-centre):**
  - killer's head (big, ~64 px) with team frame, name, and their streak if they're on one
  - the weapon silhouette with its attachments and the kill's modifiers (headshot / wallbang / through smoke / blind)
  - **their HP left** as the same health bar (green → red), plus distance (`23 m`)
- **Damage summary (CS-style), two lines:**
  - `Taken: 100 in 3 hits from Killer (1 head)`
  - `Given: 64 in 2 hits to Killer`

  The server sends this to the victim with the death (it already applies every hit, so it just keeps a small
  per-life log).
- **Camera:** a slight zoom toward the killer (FOV −20 %). The killer gets a red outline (stays ~2 px at any
  distance) and a translucent red silhouette where walls hide them (owner: no tint on the skin).
- **Footer:** a respawn ring with the seconds, and the key hints `B` loadout and `Tab` scores.
- **Killed by a grenade / fire / fall:** the card shows the glyph instead of a gun. A self-kill gets a skull and "You
  blew yourself up" / "You burned".
- **Later option (bigger): replay killcam:** replay the last ~4 s from the killer's point of view, using the snapshot
  history the client already buffers for interpolation. Phase H6, only if you want it.

## 9. What has to change under the hood

| Need | Change |
|---|---|
| Heads for anyone | `Skins.ts`: `faceCanvas(id)` cached per skin (8 × 8 + hat → scaled in CSS with `image-rendering: pixelated`) |
| Weapon silhouettes | `WeaponIcons.ts`: `weaponSilhouette(id, att?)`, flat white, cached as a data URL |
| Kill modifiers | `DeathMsg` gets `flags` (bit set: wallbang, smoke, blind, noscope), `killerHp`, `dist`, `streak`, `ended` (victim's streak that just ended); the server already knows all of these at the moment of the kill (wallbang: the shot passed through a wall; smoke: `smokeBlocks` on the shot line; blind: killer's flash timer; no-scope: sniper unscoped) |
| Damage summary | server keeps a per-life damage log (hits, damage, heads, by attacker), sent to the victim on death (`'dmglog'`) |
| Streaks / multi-kills | server counters per player, reset on death / match restart; announced in `DeathMsg` |
| Event log | client-side diff of `'roster'` (joined / left / team / host) |
| Enemy pings on the minimap | from the `'shot'` events the client already gets (unsuppressed only) |
| Minimap image | top-down render of the map once at load (reuse `mapview.ts` approach) |

Performance: every DOM element is updated only when its value changes (like today), silhouettes and heads are cached
images, the minimap is one 2D canvas at 30 Hz. No per-frame allocations. Target stays 60 fps on the M4 Air.

## 10. Phases

| Phase | Contents |
|---|---|
| **H1** | Design tokens, head canvases, weapon silhouettes, glyph set |
| **H2** | Health bar (bottom-left) + weapon HUD (bottom-right), replacing the current numbers |
| **H3** | Kill feed with icons + event log + streaks / multi-kills / first blood / shutdown (server + protocol) |
| **H4** | Killcam card + damage summary |
| **H5** | Minimap |
| H6 (optional) | Replay killcam from the killer's view |

## 11. Owner decisions (2026-12-13)

1. Kill feed under the minimap; joins / leaves / team switches above health (later chat). **Approved.**
2. Minimap rotates with your view, zoomed in (only the area around you, not the whole map); enemies show for 2 s when
   they fire unsuppressed. **Approved.**
3. Streaks 3 / 5 / 7 / 10 / 15 / 20 (Killing Spree, On Fire, Unstoppable, Dominating, Godlike, Legendary), plus First
   Blood and Shutdown, announced to everyone; multi-kills shown to the killer only. **Approved.**
4. Cook ring stays at the crosshair. **Approved.**
5. Replay killcam: later (H6), live look-at for now. **Approved.**
6. Weapon HUD vertical; minimal HUD; immersive Zombies profile. **Owner direction.**
