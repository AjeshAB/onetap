import type { MapDef } from './map.ts';

/**
 * Baked acoustics ("sound map", docs/design/ACOUSTICS.md).
 *
 * `scripts/bake-acoustics.ts` (`npm run bake:sound`) traces rays from a 3D grid of points through the map and
 * stores, per point, what a sound there sounds like: how much it reverberates, for how long, how much louder a
 * tight space makes it, and how hard the surroundings are. The client samples the grid at the listener and at each
 * sound's source (trilinear) to drive the reverb sends; no rays at runtime except one occlusion ray per remote sound.
 *
 * Files: `/maps/<mapId>.sound.json` (AcousticsHeader) + `/maps/<mapId>.sound.bin` (Uint8, 4 bytes per point,
 * x fastest, then z, then y).
 */
export interface AcousticsHeader {
  /** Changes when the map's collidable geometry does: a stale bake is ignored. */
  signature: string;
  /** Grid origin (m) and spacing. */
  origin: [number, number, number];
  step: [number, number, number];
  /** Points along x, y, z. */
  n: [number, number, number];
}

/** What a point sounds like. */
export interface AcousticEnv {
  /** Reverb send 0 (open field) … 1 (a hard, closed room). */
  wet: number;
  /** Reverb decay, seconds (≈ RT60). */
  decay: number;
  /** Extra loudness from a tight, enclosed space, dB. */
  boost: number;
  /** How hard the surroundings are, 0 (earth, sandbags) … 1 (concrete, stone). Brightens the reverb. */
  hard: number;
}

export const ACOUSTIC_DECAY_MAX = 2.5;
export const ACOUSTIC_BOOST_MAX = 4;

/** Outside, in the open (and the fallback before a bake has loaded). */
export const OPEN_AIR: AcousticEnv = { wet: 0.05, decay: 0.35, boost: 0, hard: 0.3 };

/** Signature of a map's collidable geometry (the bake and the client must agree). */
export function acousticsSignature(map: MapDef): string {
  let h = 0;
  let n = 0;
  for (const b of map.blocks) {
    if (b.noCollide) continue;
    n++;
    for (const v of [...b.p, ...b.s, ...(b.r ?? [0, 0, 0])]) h = (Math.imul(h, 31) + Math.round(v * 100)) >>> 0;
  }
  return `${n}:${h}`;
}

/** Trilinear sample of a baked grid. Writes into `out` (no allocation). Outside the grid: open air. */
export function sampleAcoustics(head: AcousticsHeader, data: Uint8Array, x: number, y: number, z: number, out: AcousticEnv): AcousticEnv {
  const [nx, ny, nz] = head.n;
  const gx = (x - head.origin[0]) / head.step[0];
  const gy = (y - head.origin[1]) / head.step[1];
  const gz = (z - head.origin[2]) / head.step[2];
  if (gx < 0 || gy < 0 || gz < 0 || gx > nx - 1 || gy > ny - 1 || gz > nz - 1) return Object.assign(out, OPEN_AIR);
  const x0 = Math.min(nx - 2, Math.floor(gx)), y0 = Math.min(ny - 2, Math.floor(gy)), z0 = Math.min(nz - 2, Math.floor(gz));
  const fx = gx - x0, fy = gy - y0, fz = gz - z0;
  let w = 0, d = 0, b = 0, hd = 0;
  for (let k = 0; k < 8; k++) {
    const dx = k & 1, dy = (k >> 1) & 1, dz = (k >> 2) & 1;
    const wt = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
    const i = (((y0 + dy) * nz + (z0 + dz)) * nx + (x0 + dx)) * 4;
    w += data[i]! * wt;
    d += data[i + 1]! * wt;
    b += data[i + 2]! * wt;
    hd += data[i + 3]! * wt;
  }
  out.wet = w / 255;
  out.decay = (d / 255) * ACOUSTIC_DECAY_MAX;
  out.boost = (b / 255) * ACOUSTIC_BOOST_MAX;
  out.hard = hd / 255;
  return out;
}
