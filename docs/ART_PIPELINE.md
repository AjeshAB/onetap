# Art & Asset Pipeline

**Style:** blocky, in the spirit of Minecraft. Flat, saturated colours, crisp pixel textures (nearest-filtered),
strong silhouettes, a bright sky and soft fog. Fallback style: clean low-poly.

## Now (M1): no external assets

- **Geometry**: maps are lists of boxes in `packages/shared/src/maps/*.ts`.
- **Textures**: 32×32 procedural canvases in `apps/client/src/render/textures.ts`, greyscale and
  tinted per block by vertex colour. Adding a surface type means adding a painter and a scale entry.
- **Lighting**: hemisphere light, one sun with shadows, and fake AO baked into vertex colours (side faces darken
  toward the bottom).
- **Audio**: procedural WebAudio in `apps/client/src/audio/Sfx.ts`.

## Next: free CC0 asset sources

| Need | Source |
|---|---|
| Guns, props, characters (blocky/low-poly) | Kenney.nl (Blocky Characters, Weapon Pack), Quaternius |
| Searchable low-poly models | poly.pizza |
| Character animations | Mixamo (free, needs Adobe login) |
| Textures / HDRIs | ambientCG, Poly Haven |
| SFX | Kenney audio packs, freesound.org (check licences) |

Keep a `CREDITS.md` with the source and licence of every asset.

## Later (M5): maps from a real editor + baked lighting

Option A (recommended for FPS maps): **TrenchBroom** (a brush-based Quake-style editor).
Blocky by nature and fast for blocking out a layout. Export to `.map` and convert to our block list or to glTF.

Option B: **Blender**. Model or kit-bash a map from Kenney pieces, then **bake lightmaps**:
1. Second UV channel (Smart UV Project, margin 0.02).
2. Cycles → Bake → Diffuse (Direct + Indirect, no colour) into a 2048² image. The RX 9070 XT makes this fast.
3. Export glTF (`.glb`). In three.js, set `material.lightMap` with `geometry.uv1`.
4. Compress textures to KTX2 (`gltf-transform etc1s`).

With baked GI the blocky scenes look much richer, and the runtime cost stays at zero.

## Budgets per asset

- Character: ≤ 3k tris, 1 material, ≤ 512² texture
- Weapon viewmodel: ≤ 2k tris
- Map: ≤ 150k tris, ≤ 8 materials, lightmap ≤ 2× 2048²
