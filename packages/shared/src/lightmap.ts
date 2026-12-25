import type { Block, MapDef } from './map.ts';
import { drawnBlocks } from './skin.ts';

/**
 * Lightmap atlas layout for a baked map.
 *
 * The bake script (scripts/bake-lightmap.ts) and the client's MapBuilder both call
 * `lightmapLayout`, so they agree on where every block face lives in the atlas
 * without shipping any UV data. Changing a map's blocks changes the layout:
 * re-run `npm run bake:maps` (the client checks `signature` and falls back to
 * live lighting if the baked file is stale).
 */

/** Face order + in-plane axes. MapBuilder builds its quads in this same order. */
export const LM_FACES: { n: [number, number, number]; u: 0 | 1 | 2; v: 0 | 1 | 2 }[] = [
  { n: [1, 0, 0], u: 2, v: 1 },
  { n: [-1, 0, 0], u: 2, v: 1 },
  { n: [0, 1, 0], u: 0, v: 2 },
  { n: [0, -1, 0], u: 0, v: 2 },
  { n: [0, 0, 1], u: 0, v: 1 },
  { n: [0, 0, -1], u: 0, v: 1 },
];

/** A face's texels in the atlas, NOT counting the 1-texel border around it. */
export interface LmRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LmLayout {
  width: number;
  height: number;
  /** The blocks that are drawn (see `drawnBlocks`), in the order they are drawn. */
  drawn: Block[];
  /** Rect for face `f` of drawn block `i` is `rects[i * 6 + f]`. */
  rects: LmRect[];
  /** Changes whenever the layout does. */
  signature: string;
}

const ATLAS_WIDTH = 2048;

/** Texel count of one face. Undersides at or below ground level are never seen, so they get one texel. */
function faceTexels(b: Block, f: number, density: number): [number, number] {
  const face = LM_FACES[f]!;
  if (b.buried !== undefined) {
    if ((b.buried >> f) & 1) return [1, 1];
  } else if (face.n[1] < 0 && !b.r && b.p[1] - b.s[1] / 2 <= 0.01) return [1, 1];
  return [Math.max(1, Math.ceil(b.s[face.u] * density)), Math.max(1, Math.ceil(b.s[face.v] * density))];
}

export function lightmapLayout(map: MapDef, density: number): LmLayout {
  const drawn = drawnBlocks(map);
  const items: { i: number; w: number; h: number }[] = [];
  drawn.forEach((b, bi) => {
    for (let f = 0; f < 6; f++) {
      const [w, h] = faceTexels(b, f, density);
      items.push({ i: bi * 6 + f, w, h });
    }
  });
  // Shelf packing, tallest first (index breaks ties so the order is stable everywhere).
  const order = [...items].sort((a, b) => b.h - a.h || a.i - b.i);
  const rects: LmRect[] = new Array(items.length);
  let x = 0;
  let y = 0;
  let shelf = 0;
  for (const it of order) {
    const w = it.w + 2;
    const h = it.h + 2;
    if (w > ATLAS_WIDTH) throw new Error(`lightmap: a ${it.w}-texel face does not fit; lower the density`);
    if (x + w > ATLAS_WIDTH) {
      x = 0;
      y += shelf;
      shelf = 0;
    }
    rects[it.i] = { x: x + 1, y: y + 1, w: it.w, h: it.h };
    x += w;
    shelf = Math.max(shelf, h);
  }
  let height = 64;
  while (height < y + shelf) height *= 2;
  let sum = 0;
  for (const r of rects) sum = (Math.imul(sum, 31) + r.x * 7 + r.y * 13 + r.w * 17 + r.h * 19) >>> 0;
  return { width: ATLAS_WIDTH, height, drawn, rects, signature: `${ATLAS_WIDTH}x${height}:${rects.length}:${sum}` };
}

/** What the bake writes next to the lightmap image (`<file>.light.json`). */
export interface LightmapMeta {
  signature: string;
  /** The image stores light / range, so values above 1 survive 8 bits. */
  range: number;
  /** Linear RGB, already scaled by intensity. Used by the client to light model props per vertex. */
  sun: [number, number, number];
  sunDir: [number, number, number];
  sky: [number, number, number];
  ground: [number, number, number];
  /** Share of ambient light that survives full occlusion. */
  aoFloor: number;
  /** Per prop, in `map.props` order: [sun visibility 0..1, ambient openness 0..1, then lamp light r, g, b]. */
  props: number[][];
  /** Clubs: where `<file>.fog.webp` lies. Point (i, j) is at x0 + i * step, z0 + j * step. */
  fog?: { x0: number; z0: number; step: number; nx: number; nz: number };
  /** Clubs: the light left when the power is out is (`<file>.night.webp`)² × this linear colour. */
  night?: [number, number, number];
  /** Clubs, per speaker cone in `club.woofers` order: linear light r, g, b, then the share of it that moves with the music. */
  woofers?: number[][];
}
