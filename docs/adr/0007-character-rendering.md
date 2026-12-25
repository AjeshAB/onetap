# ADR-0007: Characters are one rigid-skinned mesh each

> Written for BLOCKOPS, the game One Tap was cut from (2026-12-25). Where it speaks of Team Deathmatch, Gun Game, Zombies, Mudline, Meridian,
> weather, grenades, attachments or guns that aren't in the game, that is history: the rest still holds.

- Status: Proposed (2026-12-12)
- Context: [CHARACTERS](../design/CHARACTERS.md), [TRD-005](../trd/TRD-005-characters.md)

## Context

Players and dummies become blocky characters wearing per-player 64 × 64 skins, with a second (overlay) layer and limbs
split at the elbows and knees: about 10 parts × 2 layers = 20 boxes per character. Today's avatar is one `Mesh` per
part (≈ 9 draw calls, more with shadows). With 20 boxes that is 20+ draw calls per player, 40+ with the shadow pass:
16 players would blow the 300 draw-call budget in [PERFORMANCE.md](../PERFORMANCE.md) on its own.

## Decision

- Each character is **one `THREE.SkinnedMesh`**: all boxes (both layers) in one `BufferGeometry`, every vertex weighted
  100% to one bone (rigid skinning, no blending). About 13 bones: root, hips, body, head, and upper/lower for each arm
  and leg. Animation sets bone rotations; the GPU moves the boxes. **1 draw call per character (+1 in the shadow pass).**
- **Two shared geometries** (classic and slim arms), built once from the skin-layout tables. Characters only differ by
  texture and bones.
- **One material per character:** `MeshLambertMaterial` with the skin as a 64 × 64 `NearestFilter` texture, no mipmaps,
  `alphaTest` 0.5 for the overlay layer. The base-layer pixels are forced opaque when the skin is loaded, so one
  material covers both layers. Lambert keeps lamp `PointLight`s and the sun working as they do for today's avatars.
- **Team markings and skin fixes are baked into the per-player texture** on load (canvas), not extra meshes.
- First-person arms reuse the same box builder (two arms only) as a small `SkinnedMesh` in the viewmodel scene.
- Hitboxes stay **axis-aligned boxes in shared code** (`rayHitPlayer`), sized to the model; they don't follow limbs.

## Consequences

- 16 players ≈ 32 draw calls including shadows; bone updates ≈ 13 matrices per character per frame (cheap).
- Every character uses the same shader program (no per-player recompiles).
- Each skin costs one small texture upload (16 KB GPU).
- Hit zones don't follow animation (a leaning torso still uses the upright box). Accepted: matches today and keeps
  the server's lag compensation simple.

## Addendum (2026-12-22): no gaps

The owner saw 1 px gaps in player models, like the ones Minecraft's "Model Gap Fix" mod removes. There were three kinds:

- **Hairlines.** With MSAA, a pixel that a face only just touches reads the skin image a little past that face's patch. An
  empty spot there cut the pixel out (sky through a shoulder), and someone else's pixel left a stray dash. Every vertex
  now carries its face's patch (`faceUv`) and `SkinMaterial.ts` clamps every read to it. **Anything that wears a skin
  uses `skinMaterial()`** and geometry with `faceUv`.
- **Notches at the joints.** Limbs are two boxes, so a bend opens a wedge. Half cylinders fill elbows, knees, neck and hips
  (`Builder.joint`). The second layer's are painted from a corner of the skin image the layout leaves empty
  (`jointRect`). Neck and hips come last in the index (`playersOnlyAt`) and zombies skip them, since they lose heads and
  legs.
- **Sky under the second layer.** It floats 1.4 to 2.8 cm off the body. `SkinGeometry.ts` adds a small wall wherever one of
  its pixels ends. That depends on the skin, so **players' geometry is now per skin**, not shared: 542 to 726 triangles for
  the default skins, 1,726 for the worst possible one, built in 0.3 to 3 ms when the skin arrives. Still one draw call.

The killcam outline goes round the plain boxes (`layout.boxes`), or every joint would show as a red line.

Measured over 576 views per distance (3 skins in both arm widths, 8 poses, 12 angles): see-through pixels inside the body
22,103 at 2 m and 3,564 at 15 m before, 0 at every distance after.
