import { ATTACHMENTS } from '@blockops/shared';

/**
 * Reticle customization (owner, 2026-12-12, Bodycam-style): shape + colour per optic, purely cosmetic (your view only).
 * The HUD draws it at the aim point (SVG).
 */
export type ReticleShape = 'dot' | 'circle' | 'cross' | 'x' | 'brackets' | 'tdot' | 'chevron';
export type ReticleColor = 'red' | 'blue' | 'purple' | 'green';

export interface ReticleChoice {
  shape: ReticleShape;
  color: ReticleColor;
}

export const RETICLE_SHAPES: { id: ReticleShape; name: string }[] = [
  { id: 'dot', name: 'Dot' },
  { id: 'circle', name: 'Circle Dot' },
  { id: 'cross', name: 'Cross' },
  { id: 'x', name: 'X' },
  { id: 'brackets', name: '> <' },
  { id: 'tdot', name: 'T-Dot' },
  { id: 'chevron', name: 'Chevron' },
];

export const RETICLE_COLORS: { id: ReticleColor; name: string; hex: number }[] = [
  { id: 'red', name: 'Red', hex: 0xff2a1f },
  { id: 'blue', name: 'Blue', hex: 0x3d8bff },
  { id: 'purple', name: 'Purple', hex: 0xb45cff },
  { id: 'green', name: 'Green', hex: 0x3dff6a },
];

export const colorHex = (c: ReticleColor) => RETICLE_COLORS.find((x) => x.id === c)?.hex ?? 0xff2a1f;
export const isReticleShape = (s: unknown): s is ReticleShape => RETICLE_SHAPES.some((x) => x.id === s);
export const isReticleColor = (c: unknown): c is ReticleColor => RETICLE_COLORS.some((x) => x.id === c);

/**
 * SVG for a reticle, centred in a `size`×`size` box (y down). `scale` multiplies the 1080p-pixel geometry
 * (1 = in-game size on a 1080p screen).
 */
export function reticleSvg(shape: ReticleShape, color: ReticleColor, size: number, scale = 1, glow = true): string {
  const c = '#' + colorHex(color).toString(16).padStart(6, '0');
  const k = scale;
  const o = size / 2;
  const P = (x: number, y: number) => `${(o + x * k).toFixed(2)},${(o + y * k).toFixed(2)}`;
  const line = (x1: number, y1: number, x2: number, y2: number) => `M${P(x1, y1)}L${P(x2, y2)}`;
  const w = (2 * k).toFixed(2);
  const dot = (r: number) => `<circle cx="${o}" cy="${o}" r="${(r * k).toFixed(2)}" fill="${c}"/>`;
  let body = '';
  switch (shape) {
    case 'dot':
      body = dot(2.4);
      break;
    case 'circle':
      body = dot(1.9) + `<circle cx="${o}" cy="${o}" r="${(15 * k).toFixed(2)}" fill="none" stroke="${c}" stroke-width="${w}"/>`;
      break;
    case 'cross':
      body = `<path d="${line(-12, 0, -3, 0)}${line(3, 0, 12, 0)}${line(0, -12, 0, -3)}${line(0, 3, 0, 12)}" stroke="${c}" stroke-width="${w}" fill="none"/>`;
      break;
    case 'x': {
      const a = 8.5, b = 2.1;
      body = `<path d="${line(-a, -a, -b, -b)}${line(a, a, b, b)}${line(-a, a, -b, b)}${line(a, -a, b, -b)}" stroke="${c}" stroke-width="${w}" fill="none"/>`;
      break;
    }
    case 'brackets':
      body = `<path d="M${P(-14, -6)}L${P(-5, 0)}L${P(-14, 6)}M${P(14, -6)}L${P(5, 0)}L${P(14, 6)}" stroke="${c}" stroke-width="${w}" fill="none" stroke-linejoin="round"/>`;
      break;
    case 'tdot':
      body = dot(1.9) + `<path d="${line(-15, 0, -6, 0)}${line(6, 0, 15, 0)}${line(0, 6, 0, 15)}" stroke="${c}" stroke-width="${w}" fill="none"/>`;
      break;
    case 'chevron':
      body = `<path d="M${P(-9, 9)}L${P(0, 0)}L${P(9, 9)}" stroke="${c}" stroke-width="${w}" fill="none" stroke-linejoin="round"/>`;
      break;
  }
  const filter = glow ? ` style="filter: drop-shadow(0 0 ${(2 * k).toFixed(1)}px ${c})"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"${filter}>${body}</svg>`;
}

/** Saved reticles, whatever they are: only sights that exist, with shapes and colours that do. */
export function cleanReticles(raw: unknown): Record<string, ReticleChoice> {
  const out: Record<string, ReticleChoice> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const id of Object.keys(ATTACHMENTS)) {
    const r = Object.hasOwn(raw, id) ? (raw as Record<string, Partial<ReticleChoice> | null>)[id] : null;
    if (ATTACHMENTS[id]!.slot === 'optic' && isReticleShape(r?.shape) && isReticleColor(r?.color)) out[id] = { shape: r.shape, color: r.color };
  }
  return out;
}
