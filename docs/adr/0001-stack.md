# ADR-0001 — Browser stack: Three.js + Rapier + Colyseus, TypeScript monorepo

- **Status:** Accepted
- **Date:** 2026-12-11

## Context
We want a multiplayer FPS that friends can play from a link, self-hosted. It has to hold 60 fps on a MacBook Air M4.
The team has little 3D-modelling or Three.js experience.

## Options considered
1. **Three.js + Rapier + Colyseus (TS)**: browser-native, one language everywhere.
2. Godot 4 native + headless server: a real editor and UDP, but players must download builds and the web export is weak.
3. PlayCanvas / Babylon.js: viable, smaller FPS ecosystem, no decisive win.
4. Unity WebGL / Unreal: heavy downloads and poor Mac browser performance.
5. Rust/Bevy → WASM: fast but slow to develop with.

## Decision
Option 1. Vite for the client, npm workspaces, `@blockops/shared` for code that client and server must agree on.

## Consequences
- We write our own game loop, controller and netcode, which means full control and more work.
- No visual editor at first. Maps are code or come from external tools (TrenchBroom/Blender).
- WebSocket/TCP transport to start with.
