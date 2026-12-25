# Architecture

## Repo layout

```
onetap/
├─ apps/
│  ├─ client/            Vite + TypeScript + Three.js + Rapier (browser game)
│  │  └─ src/
│  │     ├─ main.ts            boot + menu wiring
│  │     ├─ game/              Game loop, Player, Weapon, Targets, Physics wrapper
│  │     ├─ render/            Renderer (quality/DPR), MapBuilder, textures, Sky, Viewmodel, Effects
│  │     ├─ input/             keyboard/mouse + pointer lock (raw input)
│  │     ├─ audio/             procedural WebAudio SFX
│  │     └─ ui/                HUD + settings
│  │     └─ net/               Lobby/NetSession (Colyseus SDK), RemotePlayers interpolation
│  └─ server/            Colyseus game server: LobbyRoom + MatchRoom (authoritative)
├─ packages/
│  └─ shared/            Engine-agnostic code used by BOTH client and server
│     └─ src/
│        ├─ constants.ts       tick rate, player dimensions
│        ├─ movement.ts        pure movement math (accel, friction, jump, slide)
│        ├─ map.ts             MapDef / Block types
│        ├─ protocol.ts        network message formats
│        ├─ physics/           Rapier map world + PlayerBody (deterministic, client + server)
│        └─ maps/              Saffron, Afterhours, and Arena for the dev tools
└─ docs/                 vision, roadmap, TRDs, ADRs, performance and art guides
```

`@blockops/shared` is consumed as TypeScript source (`exports: ./src/index.ts`). Vite compiles it
for the client, and Node's type stripping (or a bundler later) handles it for the server. There's no build step.

## Runtime model

```
requestAnimationFrame (display rate, 60 Hz on the Air)
 ├─ mouse look applied immediately   ← lowest latency, not tied to ticks
 ├─ fixed-step simulation @ 60 Hz    ← accumulator, max 8 catch-up steps
 │    ├─ Player.tick: shared stepMovement() → PlayerBody collide (Solids.ts)
 │    ├─ Weapon.tick: fire / reload / recoil, Rapier ray-cast hitscan
 │    ├─ Targets.tick: strafing dummies, respawn
 │    └─ world.step() (updates query structures)
 ├─ interpolate render state between the last two ticks (alpha)
 ├─ render world scene → clear depth → render viewmodel scene
 └─ HUD (DOM, only writes on change) + adaptive resolution
```

### Why a fixed 60 Hz tick?

It's the same math on client and server, which is required for client-side prediction in M2. Rendering stays
smooth on 120 Hz displays through interpolation.

### Physics

- **Rapier** (`@dimforge/rapier3d-compat`, WASM inlined as base64, so no bundler config is needed).
- Map blocks become static cuboid colliders. Rotated blocks (ramps) are supported.
- The player is an upright cylinder moved by our own maths against those boxes (`physics/Solids.ts`; Rapier only finds
  the ones nearby). Map colliders must be boxes.
- **Stairs**: ledges up to 0.6 m (`MAX_STEP`) never block a player, at any angle (ADR-0002, addendum 3). Check with
  `npx tsx scripts/movement-test.ts`.
- Gravity, acceleration and friction live in `packages/shared/movement.ts`, not in Rapier.

### Rendering

- `MapBuilder` merges all blocks of the same surface type into one mesh, so the map costs **one draw call per
  surface type**. It generates world-space tiling UVs and vertex colours (block tint × fake AO).
- Textures are tiny procedural 32×32 canvases with nearest-neighbour magnification, mipmaps and anisotropy.
- Lighting is a hemisphere light plus one shadow-casting directional sun. `MeshLambertMaterial` everywhere (cheap).
- Targets, tracers, decals and particles are `InstancedMesh`es with a fixed draw-call cost.
- Bullets are traced against colliders, but their holes go on what's drawn: `Physics.land` (`game/Seen.ts`) looks for the block or model you see within
  20 cm of the collider (planks, paving, panels, crates), in about 0.02 ms. An invisible wall with nothing on it gets no hole.
- The viewmodel (gun) has its own scene and camera, so it never clips into walls and keeps a fixed FOV.

### Weapon models (arsenal prep)

- Source GLBs (Quaternius, CC0) live untouched in `assets-src/weapons/quaternius/`. `scripts/chunkify-weapons.mjs`
  bakes a chunkier version (widen + inflate along smoothed normals, scope glass recoloured) into
  `apps/client/public/models/weapons/quaternius/` (`npm run assets:weapons`).
- `render/WeaponModels.ts` loads a GLB and bakes it into **one vertex-coloured geometry** (one draw call per gun),
  normalised to muzzle −Z / up +Y / a given length. It also measures the **muzzle point** and **front-sight height**.
- `game/WeaponCatalog.ts` lists each weapon's model, length, class, optional scope zoom and per-weapon pose nudges.
  `render/Viewmodel.ts#setWeapon` derives hip/ADS poses per class from those measurements.
- `ui/Hotbar.ts`: the temporary showcase hotbar. Icons are rendered once from the models with a throwaway renderer.

### Combat (M3, see TRD-003 and NEXT.md)

```
client tick:  move (PlayerBody) → send 'in' [seq, buttons(fire/reload/mode/slot…), yaw, pitch, renderTick]
              → tickWeapon(shared, seed = shotRng(myId, seq, k)) → local ray + RemotePlayers.hitTest → predicted hitmarker
server tick:  same PlayerBody + tickWeapon with the same seed → lag-compensated ray:
              map (Rapier, map-only filter) then enemy AABB hitboxes rewound to renderTick (≤ 30 ticks, 64-tick history)
              → damage / regen / death / assist / respawn (+2 s protection) → 'hit' 'dmg' 'death' 'spawn' 'shot'
```
- Weapons are **deterministic shared code** (`packages/shared/src/weapons/`). Randomness uses an integer-only seeded PRNG,
  so spread and spray jitter match bit-for-bit.
- The client applies recoil to its own view. The server trusts the reported view angles (standard) but owns fire rate, ammo,
  spread and damage.
- Teams: Orange/Teal, no friendly fire (teammates are skipped in hit tests).
- Match flow (TDM): the server owns `phase` (`playing` → `results` 10 s → `playing`), the clock, team scores and the host.
  It sends `match` on changes and every 5 s, and clients count the clock down locally. During results, both sides tick
  neutral input, so prediction stays exact.

### Networking (M2, see ADR-0004)

```
Browser ⇄ WebSocket (msgpack) ⇄ Colyseus 0.18 (Node, tsx)
  LobbyRoom   live room list (enableRealtimeListing)
  MatchRoom   5-char code, authoritative 60 Hz PlayerBody sim per player (inputs consumed in order)
              → 30 Hz 'snap' broadcast + per-owner 'ack' [lastSeq, BodyState]
Client  →  'in' [seq, buttons, yaw, pitch] every tick; predict locally;
           on ack: setState + replay unacked inputs, fade the error out
Others  →  rendered 100 ms behind an estimated server clock, interpolated
M3 hits →  server rewinds other players to the shooter's view time (lag compensation)
```
On a ship (Meridian) the world itself moves: every input also carries its tick of the sea's clock, see ADR-0012.

## Conventions

- 1 unit = 1 metre. +Y is up. Yaw 0 looks toward −Z. Angles in maps are degrees; at runtime they're radians.
- Hot loops must not allocate. Reuse vectors and matrices, because GC pauses show up as stutters.
- Anything the server needs to agree on goes in `packages/shared` and stays free of three/DOM imports.
