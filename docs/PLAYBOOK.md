# The One Tap playbook

How the game gets built: the habits, tools and hard-won lessons from building BLOCKOPS, the game One Tap was cut from. Read it before
changing gameplay, adding to a map or adding sound. The design docs in [docs/design/](design/) say **what** the game is. This says
**how** to change it without breaking it.

---

## 1. How a change goes

**The owner decides feel.** Gameplay numbers, looks and sounds are the owner's call
([CLAUDE.md](../CLAUDE.md)). Propose, show, let them play it. Never quietly change a tuned number.

**Pin down the words before building.** The owner isn't a game designer, a musician or a 3D artist, and the same word
can mean different things. Three examples from v1.5:
- "The main chord" meant the melody, not the pad. That cost two wasted attempts (a piano on the pad, then on the riff).
- "Block the path before it diverges" meant the dead end past the fork, not the tunnel door.
- "The brown thingy" meant the earth fill under the sandbags.

When a request is ambiguous, draw it. A 10-line ASCII map or a labelled screenshot settles it in one message. When the
owner lacks the vocabulary, teach it in a short table (music: riff, pad, drone, melody, break, half time),
so the next request is precise.

**Prototype on a branch when it's big or uncertain.** `prototype/<name>`, pushed, and the dev server runs whatever is
checked out. Main stays shippable. Merge with `--ff-only` once the owner signs off.

**Make A/B toggles for subjective calls.** A checkbox on the dev page (Thump, Piano/Organ) beats describing a change.
The owner flips it while it plays and decides in seconds. Default the toggle to the new thing.

**Check it yourself before reporting.** Typecheck, the relevant sim, and a screenshot. Then say plainly what was and
wasn't verified ("measured offline, not listened to", "posed in a screenshot, not bought in a live game").

---

## 2. Making a map

### Where things live

A map is a file of blocks in `packages/shared/src/maps/`, listed in `maps/index.ts`. Saffron authors one half and mirrors it, so one edit
changes both. A map needs `ffa` spawns (`scripts/ffa-spawns.ts` proposes them), `oneTapWalls` above its edge, and a clean
`npx tsx scripts/onetap-reach.ts <map>`: it walks and jumps everywhere a player could and fails if there is a way out, or a place
you get into and not out of.

### Colliders and visuals are separate

- **Gameplay is the box.** A blocker is a collider box in the shared layout. The server, the client's movement
  prediction and the bots' grid all read the same box.
- **The look is built on the client,** and must stay **inside** the box (or close to it). Otherwise players get
  snagged on nothing, or walk through what they see.
- **Moving a blocker means moving its box,** then rerunning `onetap-reach` and `bot-bench`.

### Dead ends and readability

- **Something that blocks forever should look permanent and unclimbable.**
- **Keep fixed things level with their surroundings.**

---

## 3. Baking light

Maps are drawn **unlit × a baked lightmap**: no realtime shadows. `npm run bake:maps` (`scripts/bake-lightmap.ts`)
traces sun, sky and lamp light into an atlas, `apps/client/public/maps/<map>.light.webp` + `.light.json`.

```
npx tsx scripts/bake-lightmap.ts saffron
```

**When to rebake:**
- **After any change to a baked map's blocks:** a stale bake no longer fits the blocks.
- **After moving or changing a lamp.** The atlas `signature` is built from the block faces only, so a moved lamp
  doesn't invalidate the old bake. It loads happily and lights the old spot.
  **Rebake by hand after touching lights**, then look at the spot.

**Flicker and gaps:** `npx tsx scripts/map-seams.ts <map>` lists faces in the same place, openings to the sky and slits. A map
with `seamless: true` (Afterhours) is drawn as one skin instead of overlapping boxes (`packages/shared/src/skin.ts`), which
removes the flicker. Rebake after switching it on. In the map viewer's console, `mapview.holes(points)` finds pinholes and
`mapview.dots(points)` finds light strips too thin to draw cleanly far away. (The gap check skips small dressing, the flicker check doesn't.)

**Dressing a map:** look at Saffron first. One plain shape in two or three flat colours, few big parts, and ask whether the thing would be there
in real life. The owner rejected a detailed pass on Afterhours outright; the plain wall panels are the right level of detail.

**Club maps** (`club` in the map file): after changing blocks or speakers also run `npm run bake:music` (a minute), or the
music stays off with a warning in the console. After a new render of a song run `scripts/club-mono.py` (puts it in the game) and
`scripts/music-fx.py` (its lights). After changing how songs are picked run `npx tsx scripts/club-dj.ts`, which plays thousands of matches through
it. All in [design/MUSIC_AFTERHOURS.md](design/MUSIC_AFTERHOURS.md).

**Water:** dig the hole with blocks and add a `water` entry to the map file (where, how high, how windy, what colour). Mirror, waves, ripples from
bullets and feet, splashes and sounds follow by themselves. No bake depends on it. Fields, limits and cost: [design/WATER.md](design/WATER.md).

**A prop made of small blocks inside one hidden collider comes out black:** the bake finds them inside something. Give the collider `noShade`
. If the look is a mesh and not blocks, leave `noShade` off: then the collider throws its shadow.

---

## 4. Adding objects without hurting the frame rate

**The budget is about 300 draw calls a frame** ([PERFORMANCE.md](PERFORMANCE.md)). Every separate mesh is a draw call.

### Pick the right tool

| The thing | Use | Draw calls |
|---|---|---|
| Never moves, built once | `ModelBuilder` (merges per material), or `mergeByMaterial(group)` on a finished group | one per material |
| Many copies of one shape that move separately | `THREE.InstancedMesh`, `setMatrixAt` | one per material |
| Many copies spread over the map | `InstancedMesh` **in chunks** (24 m), so off-screen chunks are culled | a few, nearby only |

- **Instanced meshes are culled by one bounding sphere.** After moving instances, call `computeBoundingSphere()` (only
  while animating), or the group gets culled where it used to be.

### Per frame

- **Don't allocate in per-frame code.** Keep `Vector3`, `Quaternion` and `Matrix4` scratch objects outside the loop
.
- **Animate only while something changes.**
- **Measure, don't guess.** Draw calls for a view, from the browser console of a running game:

```js
const R = blockops.renderer.gl;
R.info.autoReset = false; R.info.reset(); R.render(blockops.scene, blockops.camera);
R.info.render.calls;
R.info.autoReset = true;
```

---

## 5. Models that read right

**Anything in first person (hands, guns, knives, reloads, swings) has a guide of its own: [ANIMATION.md](ANIMATION.md).**

- **Nothing floats.** Fill down to the lowest point under a piece.
- **No two faces flush (z-fighting).** Drop one by a hair (1 to 2 cm).
- **Match the surroundings, not the textbook.** A new piece that looks or lights differently stands out as wrong.
- **Fidelity should match the map's.** "Too high fid" meant too much detail for this blocky world. Few, big pieces.
- **Sell the action with motion and sound together.**

---

## 6. Sound and music

### Music

All music is synthesised live (`apps/client/src/audio/MenuMusic.ts`): NES-style pulse waves, a triangle wave and noise,
scheduled 0.25 s ahead. A theme is data (BPM, chords, sections, a melody), and a step function per style plays it.

Words for talking about it with the owner:

| Term | Meaning |
|---|---|
| Riff | the driving repeated pattern in front |
| Chords, progression | the harmony changing each bar |
| Pad | the soft held chords behind |
| Drone | the low held note under a bar |
| Melody, motif, lead | the tune on top |
| Arpeggio | chord notes one at a time |
| Break | a contrasting section |
| Half time | drums at half speed, same tempo: feels slower |
| Stabs | short chord hits |
| Accents | the heavy hits of the riff |
| BPM | speed |

### Recorded sounds

Guns, knives, steps and water are recordings. A script cuts each family out of the originals (`gun-shots.py`, `gun-foley.py`, `water-takes.py`), so a change is a line in the script and a new run. Owner: recordings over synthesis for anything real ("toony"), and nothing made up under them for shots.

- **Licence first** (owner: "ensure that we attribute their work and make sure it is licensed to allow our use"). Open the sound's own page and read the licence there: CC0
  only. Read the description too: skip mixes of sounds nobody names and anything made from somebody else's.
- **Then the credit:** CREDITS.md (what, who, licence, link, what for), the License.txt next to the originals in `assets-src/audio/`, and the one that ships in `public/audio/`.
- **Match levels to what was there** ([ACOUSTICS.md](design/ACOUSTICS.md)), and check ten shots in a row as well as one.

- **Filters and panners: set them, don't ramp them.** While a filter's frequency or a panner's place is on a ramp (`setTargetAtTime`), the audio thread works it out for every sample. Small steps ten times a second can't be heard on noise.

### Loudness

Render offline and measure; don't trust ears on laptop speakers.

```js
const ctx = new OfflineAudioContext(1, 22050 * secs, 22050);  // drive the step function directly, then
const buf = await ctx.startRendering();                        // peak and RMS of buf.getChannelData(0)
```

Keep the menu music in the background. See
[ACOUSTICS.md](design/ACOUSTICS.md) and the sound-preference notes: no shrill synth, nothing crackly.

---

## 7. Testing

| Kind | How |
|---|---|
| Typecheck | `npm run typecheck`, every change |
| The rules | `npx tsx scripts/onetap-rules-test.ts`, `sensitivity-test.ts`, `keybinds-test.ts`, `movement-test.ts`, `attachments-test.ts` (no server needed) |
| A match online | `npx tsx scripts/onetap-test.ts`, `warmup-test.ts`, `cheats-test.ts`, `spectator-test.ts`, `spectator-smooth-test.ts`, `attachments-online-test.ts` against the dev server, in private rooms of their own |
| Spawns and bots getting down | `npx tsx scripts/onetap-spawn-test.ts` (its own server) |
| Bots | `npx tsx scripts/bot-soak.ts [seconds] [skill] [map]`, `bot-bench.ts`, `fly-soak.ts` |
| Inputs, tick rate | `npx tsx scripts/input-rate.ts [seeds]`, `server-tickrate.ts` (alone: other work on the computer slows it) |
| Replays | `npx tsx scripts/replay-test.ts`; in Chrome `node scripts/replay/check.mjs <outDir> [map] [secs] [players]`, `after.mjs`, `flows.mjs` |
| A map | `npx tsx scripts/map-audit.ts <map>`, `map-seams.ts afterhours`, `map-metrics.ts <map>`, `onetap-reach.ts <map>` |
| Frame time | `node scripts/perf/perf.mjs match <url>` ([PERFORMANCE.md](PERFORMANCE.md)) |

Saffron has some known, small finds in `map-audit` and `map-seams` (props sunk on purpose, faces in the same place in the same colour).

---

## 8. Seeing what you built

`scripts/shots/cdp.mjs` drives a headless Chrome against the dev server and saves screenshots:

```
node scripts/shots/cdp.mjs http://localhost:5174/ <outDir> <steps>.json
```

**Hands, guns and knives:** `scripts/hands/hands.mjs` films any move as a contact sheet, checks how fast it goes and plays it in a private
room ([ANIMATION.md](ANIMATION.md#9-the-tools)).

**Card and loading pictures** are made by `python scripts/shots/cards.py [name]` (dev server on; under a minute). It
poses characters in the real map through `studio.js`, adds the light shafts, and writes every size. A new map gets a
new entry in `SCENES`. The recipe is at the top of the file; the owner's standard is the Afterhours card.

---

## 9. Releasing

Every build that goes to the playtest server is a release. The steps are at the top of
[CHANGELOG.md](../CHANGELOG.md):
1. **Bump the versions:** `npm version X.Y.Z --workspaces --include-workspace-root --no-git-tag-version`.
2. **Changelog:** move Unreleased into a new section, add the table row, and point the row at the last code commit.
3. **Commit, tag, push:** an annotated `vX.Y.Z` tag, pushed.
Changelog lines are for players: plain words, what changed in the game, no file names.

---

## 10. Gotchas

- **Other sessions edit this repo.** Stage explicit paths, never `git add -A`. Pull before releasing.
- **Multi-line code edits from a shell:** heredoc quoting breaks on mixed quotes. Write a small Python patch script
  that asserts each old snippet occurs exactly once and replaces it, preserving CRLF/LF.
- **Write files with `newline=''`** in Python on Windows, or LF files silently become CRLF.
- **`git revert` then `--amend` in one command:** if the revert fails, the amend rewrites the previous commit instead.
  Run them separately and check the log.
- **Anything that first appears mid-match must already be in the scene, hidden, at load**, or the game stops while its
  shader is built ([PERFORMANCE.md](PERFORMANCE.md)).
- **The lightmap won't warn you about moved lamps**.
