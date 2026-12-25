import * as THREE from 'three';
import type { Surface } from '@blockops/shared';

/**
 * Procedural pixel-art textures (no asset files needed). Greyscale-ish so each
 * block's vertex colour tints them — one texture serves every colour of a surface.
 * Nearest-filtered for the crisp blocky look, with mipmaps + anisotropy so the
 * floor doesn't shimmer at distance.
 */

const SIZE = 32;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

type Painter = (ctx: CanvasRenderingContext2D, r: () => number) => void;

const shade = (v: number) => {
  const c = Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${c},${c},${c})`;
};

function noise(ctx: CanvasRenderingContext2D, r: () => number, base: number, amp: number) {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      ctx.fillStyle = shade(base + (r() - 0.5) * amp);
      ctx.fillRect(x, y, 1, 1);
    }
}

type PixelSurface = 'tile' | 'brick' | 'concrete' | 'crate' | 'metal' | 'grass';
/** The pixel look has six textures; the newer surface kinds borrow the closest one. */
const PIXEL_ALIAS: Record<Surface, PixelSurface> = {
  tile: 'tile', brick: 'brick', concrete: 'concrete', crate: 'crate', metal: 'metal', grass: 'grass',
  sand: 'grass', plaster: 'concrete', stone: 'tile', wood: 'crate', flat: 'grass',
  glow: 'grass',
};

const painters: Record<PixelSurface, Painter> = {
  tile(ctx, r) {
    noise(ctx, r, 236, 14);
    ctx.fillStyle = shade(196);
    ctx.fillRect(0, 0, SIZE, 1);
    ctx.fillRect(0, 0, 1, SIZE);
    ctx.fillRect(0, SIZE / 2, SIZE, 1);
    ctx.fillRect(SIZE / 2, 0, 1, SIZE);
  },
  brick(ctx, r) {
    noise(ctx, r, 200, 10);
    const bh = 8;
    for (let row = 0; row < SIZE / bh; row++) {
      const off = row % 2 ? 8 : 0;
      for (let col = -1; col < 2; col++) {
        const x0 = col * 16 + off;
        const v = 225 + (r() - 0.5) * 30;
        for (let y = row * bh + 1; y < row * bh + bh; y++)
          for (let x = x0 + 1; x < x0 + 16; x++) {
            if (x < 0 || x >= SIZE) continue;
            ctx.fillStyle = shade(v + (r() - 0.5) * 18);
            ctx.fillRect(x, y, 1, 1);
          }
      }
    }
  },
  concrete(ctx, r) {
    noise(ctx, r, 225, 22);
    for (let i = 0; i < 10; i++) {
      ctx.fillStyle = shade(195 + r() * 20);
      ctx.fillRect(Math.floor(r() * SIZE), Math.floor(r() * SIZE), 2, 1);
    }
  },
  crate(ctx, r) {
    // Planks
    for (let y = 0; y < SIZE; y++) {
      const plank = Math.floor(y / 6);
      for (let x = 0; x < SIZE; x++) {
        const v = 215 + ((plank * 37) % 20) - 10 + (r() - 0.5) * 16 + (y % 6 === 0 ? -40 : 0);
        ctx.fillStyle = shade(v);
        ctx.fillRect(x, y, 1, 1);
      }
    }
    // Frame + diagonal brace
    ctx.fillStyle = shade(150);
    ctx.fillRect(0, 0, SIZE, 3);
    ctx.fillRect(0, SIZE - 3, SIZE, 3);
    ctx.fillRect(0, 0, 3, SIZE);
    ctx.fillRect(SIZE - 3, 0, 3, SIZE);
    for (let i = 3; i < SIZE - 3; i++) ctx.fillRect(i, i - 1, 1, 3);
    ctx.fillStyle = shade(110);
    for (const [x, y] of [[1, 1], [SIZE - 2, 1], [1, SIZE - 2], [SIZE - 2, SIZE - 2]]) ctx.fillRect(x!, y!, 1, 1);
  },
  metal(ctx, r) {
    noise(ctx, r, 225, 8);
    ctx.fillStyle = shade(180);
    ctx.fillRect(0, 0, SIZE, 1);
    ctx.fillRect(0, 0, 1, SIZE);
    for (let y = 4; y < SIZE; y += 8)
      for (let x = 4; x < SIZE; x += 8) {
        ctx.fillStyle = shade(250);
        ctx.fillRect(x, y, 2, 1);
        ctx.fillStyle = shade(185);
        ctx.fillRect(x, y + 1, 2, 1);
      }
  },
  grass(ctx, r) {
    noise(ctx, r, 220, 40);
  },
};

const cache = new Map<Surface, THREE.Texture>();

export function surfaceTexture(kind: Surface, anisotropy: number): THREE.Texture {
  const surface = PIXEL_ALIAS[kind];
  const hit = cache.get(surface);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d')!;
  painters[surface](ctx, rng(surface.length * 7919 + surface.charCodeAt(0)));
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  cache.set(surface, tex);
  return tex;
}

/** Metres covered by one texture repeat, per surface. Crates map once per face instead. */
export const SURFACE_SCALE: Record<Surface, number | 'face'> = {
  tile: 2,
  brick: 2,
  concrete: 2,
  crate: 'face',
  metal: 1,
  grass: 4,
  sand: 4,
  plaster: 2,
  stone: 2,
  wood: 'face',
  flat: 4,
  glow: 4,
};

// ───────────── Toon look: minimal 16-px textures ─────────────
// Mostly one flat tone with a few bold, simple marks (a slab joint, a plank line, a couple of specks).
// Near-white so the block's own colour stays clean; nearest-filtered so the marks read as chunky pixels.

const M = 16;
const BASE = 246;
type Mark = (ctx: CanvasRenderingContext2D, r: () => number) => void;
const px = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, v: number) => {
  ctx.fillStyle = shade(v);
  ctx.fillRect(x, y, w, h);
};
const minimalMarks: Record<Surface, Mark> = {
  flat() {},
  glow() {},
  grass() {},
  metal() {},
  crate() {},
  sand(ctx) {
    // A few grains and two short ripples
    for (const [x, y] of [[2, 3], [11, 1], [6, 9], [14, 12], [9, 14]]) px(ctx, x!, y!, 1, 1, 226);
    for (const [x, y] of [[5, 5], [13, 7], [1, 12]]) px(ctx, x!, y!, 1, 1, 255);
    px(ctx, 3, 7, 3, 1, 234);
    px(ctx, 10, 4, 2, 1, 234);
  },
  plaster(ctx) {
    // A WALL, not a floor: 64 px over 8 m, laid out by height (the bottom canvas row is ground level).
    // Painted base band, a storey line at 3.2 m, and a few large one-off marks so nothing repeats close up.
    const row = (metres: number) => 64 - Math.round(metres * 8); // canvas y of a height above the ground
    // Faint patches of older render (big stepped shapes)
    for (const [x, y, w, h] of [[4, 6, 14, 5], [8, 11, 7, 3], [38, 20, 18, 6], [44, 26, 9, 3], [20, 44, 12, 4], [52, 46, 10, 5]])
      px(ctx, x!, y!, w!, h!, 240);
    // Storey line
    px(ctx, 0, row(3.2), 64, 1, 228);
    // Base band with a darker top edge
    px(ctx, 0, row(0.6), 64, 5, 222);
    px(ctx, 0, row(0.6), 64, 1, 206);
    // Two places where the render has come away and the masonry shows
    const masonry = (x0: number, y0: number, rows: number[][]) => {
      rows.forEach((r, j) => {
        for (let k = r[0]!; k < r[1]!; k++) {
          const x = x0 + k * 4 + (j % 2 ? 2 : 0);
          px(ctx, x, y0 + j * 2, 4, 2, 214);
          px(ctx, x, y0 + j * 2, 3, 1, 230);
        }
      });
    };
    masonry(26, row(2.3), [[1, 3], [0, 3], [0, 4], [1, 3]]);
    masonry(50, row(5.6), [[0, 2], [0, 3], [1, 3]]);
    // Two cracks (stair-stepped hairlines)
    for (let k = 0; k < 6; k++) px(ctx, 10 + k, row(1.9) + k + (k > 2 ? 1 : 0), 1, 2, 226);
    for (let k = 0; k < 5; k++) px(ctx, 58 - k, row(4.6) + k * 2, 1, 2, 228);
  },
  concrete(ctx) {
    // Poured panels: one seam each way, bolt-hole specks
    px(ctx, 0, 0, M, 1, 222);
    px(ctx, 0, 0, 1, M, 228);
    for (const [x, y] of [[3, 3], [12, 3], [3, 12], [12, 12]]) px(ctx, x!, y!, 1, 1, 226);
  },
  stone(ctx) {
    // Four paving slabs with a joint, each a hair different
    px(ctx, 0, 0, 8, 8, 248);
    px(ctx, 8, 0, 8, 8, 240);
    px(ctx, 0, 8, 8, 8, 241);
    px(ctx, 8, 8, 8, 8, 247);
    px(ctx, 0, 0, M, 1, 214);
    px(ctx, 0, 8, M, 1, 214);
    px(ctx, 0, 0, 1, M, 214);
    px(ctx, 8, 0, 1, M, 214);
    px(ctx, 5, 4, 1, 1, 228);
    px(ctx, 12, 12, 1, 1, 228);
  },
  tile(ctx) {
    px(ctx, 0, 0, M, 1, 216);
    px(ctx, 0, 0, 1, M, 216);
  },
  brick(ctx) {
    // Four courses of big bricks, alternate rows offset
    for (let row = 0; row < 4; row++) {
      px(ctx, 0, row * 4, M, 1, 210);
      const off = row % 2 ? 4 : 0;
      px(ctx, off, row * 4, 1, 4, 210);
      px(ctx, off + 8, row * 4, 1, 4, 210);
    }
    px(ctx, 2, 2, 5, 2, 238);
    px(ctx, 13, 9, 3, 2, 252);
    px(ctx, 6, 13, 5, 2, 238);
  },
  wood(ctx) {
    // Four planks, a couple of grain dashes and one knot
    for (let x = 0; x < M; x += 4) px(ctx, x, 0, 1, M, 206);
    px(ctx, 4, 0, 4, M, 238);
    px(ctx, 2, 3, 1, 4, 230);
    px(ctx, 10, 9, 1, 5, 230);
    px(ctx, 14, 2, 1, 3, 232);
    px(ctx, 6, 11, 1, 1, 214);
  },
};

/** Metres covered by one repeat of a minimal texture. */
export const MINIMAL_SCALE: Record<Surface, number> = {
  flat: 4, grass: 4, metal: 4, crate: 2, sand: 2.5, plaster: 8, concrete: 3, stone: 2, tile: 2, brick: 2, wood: 1.6,
  glow: 4,
};
/** Canvas size for surfaces that need more room than the default 16 px. */
const MINIMAL_SIZE: Partial<Record<Surface, number>> = { plaster: 64 };

const minimalCache = new Map<Surface, THREE.Texture>();

export function minimalTexture(surface: Surface, anisotropy: number): THREE.Texture {
  const hit = minimalCache.get(surface);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  const size = MINIMAL_SIZE[surface] ?? M;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  px(ctx, 0, 0, size, size, BASE);
  minimalMarks[surface](ctx, rng(surface.length * 7919 + surface.charCodeAt(0)));
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  minimalCache.set(surface, tex);
  return tex;
}
