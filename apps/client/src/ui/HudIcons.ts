import type * as THREE from 'three';
import { SKIN_LAYOUT, faceRect } from '@blockops/shared';

/**
 * Shared HUD parts (docs/design/HUD.md → One visual language): player heads from skins and the glyph set.
 * Weapon silhouettes live in WeaponIcons.ts (they need the 3D models).
 */

const heads = new WeakMap<THREE.Texture, string>();

/**
 * A player's head: the 8 × 8 front face of their skin with the hat layer on top, as a tiny PNG data URL (cached per
 * skin texture). Show it with `image-rendering: pixelated`.
 */
export function headUrl(tex: THREE.Texture): string {
  let url = heads.get(tex);
  if (url) return url;
  const src = tex.image as CanvasImageSource | undefined;
  const c = document.createElement('canvas');
  c.width = c.height = 8;
  const g = c.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  if (src) {
    const l = SKIN_LAYOUT.head;
    for (const uv of [l.base, l.overlay]) {
      const [sx, sy, sw, sh] = faceRect(uv[0], uv[1], l.size[0], l.size[1], l.size[2], 'front');
      g.drawImage(src, sx, sy, sw, sh, 0, 0, 8, 8);
    }
  }
  url = c.toDataURL('image/png');
  heads.set(tex, url);
  return url;
}

/** 24 × 24 line glyphs (stroke = currentColor), for the feed, killcam and weapon HUD. */
const GLYPHS = {
  headshot: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  wallbang: '<path d="M3 5h18v14H3zM3 12h18M9 5v7M15 12v7"/><path d="M1 9l22 6" stroke-dasharray="2 2"/>',
  noscope: '<circle cx="12" cy="12" r="8"/><path d="M6 6l12 12"/>',
  fire: '<path d="M12 3c2 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-4 3-6 1 2 2 3 3 3-1-3 0-6 0-8z"/>',
  fall: '<path d="M12 3v14M6 11l6 6 6-6M4 21h16"/>',
  skull: '<path d="M5 11a7 7 0 1 1 14 0v4h-3v3H8v-3H5z"/><circle cx="9" cy="11" r="1.5"/><circle cx="15" cy="11" r="1.5"/>',
  join: '<path d="M10 4h9v16h-9M3 12h11M10 8l4 4-4 4"/>',
  leave: '<path d="M14 4H5v16h9M10 12h11M17 8l4 4-4 4"/>',
  swap: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
  crown: '<path d="M3 8l4 4 5-6 5 6 4-4-2 10H5z"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  light: '<path d="M3 9h7l4-4v14l-4-4H3z"/><path d="M17 8l4-2M17 12h4M17 16l4 2"/>',
} as const;
export type GlyphName = keyof typeof GLYPHS;

export function glyph(name: GlyphName, cls = 'glyph'): string {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[name]}</svg>`;
}

/**
 * Health colour (docs/design/HUD.md → Health): green above 70 %, yellow at 50 %, amber at 30 %, red below 20 %,
 * blended in between. Returns a CSS rgb() string; callers cache by rounded fraction.
 */
// Palette (owner 2026-12-14: monotone, red only when it matters): off-white while healthy, warming to red as it drops.
const HP_STOPS: [number, number, number, number][] = [
  [0, 216, 66, 58],
  [0.25, 216, 66, 58],
  [0.45, 236, 122, 112],
  [0.6, 236, 235, 232],
  [1, 236, 235, 232],
];
export function hpColor(f: number): string {
  f = Math.max(0, Math.min(1, f));
  for (let i = 1; i < HP_STOPS.length; i++) {
    const b = HP_STOPS[i]!;
    if (f <= b[0]) {
      const a = HP_STOPS[i - 1]!;
      const t = (f - a[0]) / (b[0] - a[0]);
      return `rgb(${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)},${Math.round(a[3] + (b[3] - a[3]) * t)})`;
    }
  }
  return 'rgb(236,235,232)';
}
