import * as THREE from 'three';
import { JOINT_SPLIT, SKIN_LAYOUT, SKIN_PARTS, SKIN_SIZE, faceRect, guessSlim, partWidth, type FaceName, type SkinPart } from '@blockops/shared';
import { LIMBS, jointRect } from './CharacterGeometry.ts';

/**
 * Skin images (docs/design/CHARACTERS.md → Skins): decode an uploaded PNG, normalise it to the 64 × 64 layout
 * (old 64 × 32 skins converted, HD skins scaled down), force the base layer opaque, guess the arm width,
 * and turn it into a texture. Everything here runs once per skin, never per frame.
 */
export interface Skin {
  /** Normalised 64 × 64 image (what gets uploaded and drawn). */
  canvas: HTMLCanvasElement;
  slim: boolean;
}

export class SkinError extends Error {}

const FACES: FaceName[] = ['top', 'bottom', 'right', 'front', 'left', 'back'];

function newCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = SKIN_SIZE;
  return c;
}

/** Decode a skin file (PNG). Throws SkinError with a message for the player on anything unusable. */
export async function decodeSkin(blob: Blob): Promise<Skin> {
  if (blob.type && blob.type !== 'image/png') throw new SkinError('Skins must be PNG files');
  if (blob.size > 2 * 1024 * 1024) throw new SkinError('That file is too big for a skin');
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(blob);
  } catch {
    throw new SkinError("Couldn't read that image");
  }
  const { width: w, height: h } = bmp;
  const legacy = h * 2 === w;
  if (w % SKIN_SIZE !== 0 || w > 1024 || !(h === w || legacy)) {
    bmp.close();
    throw new SkinError(`Skins are 64 × 64 (or 64 × 32) pixels; this one is ${w} × ${h}`);
  }
  const c = newCanvas();
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingEnabled = false; // HD skins: nearest-neighbour down to 64 px
  g.drawImage(bmp, 0, 0, SKIN_SIZE, legacy ? SKIN_SIZE / 2 : SKIN_SIZE);
  bmp.close();
  if (legacy) convertLegacy(g);
  const data = g.getImageData(0, 0, SKIN_SIZE, SKIN_SIZE);
  return { canvas: c, slim: guessSlim(data.data) };
}

/** Make a skin from an already-drawn 64 × 64 canvas (our default skins). */
export function skinFromCanvas(canvas: HTMLCanvasElement, slim = false): Skin {
  return { canvas, slim };
}

/**
 * Old 64 × 32 skins: the left arm and leg mirror the right ones, and old skins often fill the hat area with solid
 * colour (it was ignored back then), so a fully opaque hat is cleared.
 */
function convertLegacy(g: CanvasRenderingContext2D) {
  const hat = g.getImageData(32, 0, 32, 16).data;
  let opaque = true;
  for (let i = 3; i < hat.length; i += 4) if (hat[i] !== 255) { opaque = false; break; }
  if (opaque) g.clearRect(32, 0, 32, 16);
  mirrorLimb(g, 'legR', 'legL');
  mirrorLimb(g, 'armR', 'armL');
}

function mirrorLimb(g: CanvasRenderingContext2D, from: SkinPart, to: SkinPart) {
  const [w, h, d] = SKIN_LAYOUT[from].size;
  const [su, sv] = SKIN_LAYOUT[from].base;
  const [du, dv] = SKIN_LAYOUT[to].base;
  // Each face is flipped left-right; the outer and inner sides swap.
  const src: Record<FaceName, FaceName> = { top: 'top', bottom: 'bottom', front: 'front', back: 'back', right: 'left', left: 'right' };
  for (const face of FACES) {
    const [sx, sy, fw, fh] = faceRect(su, sv, w, h, d, src[face]);
    const [dx, dy] = faceRect(du, dv, w, h, d, face);
    g.save();
    g.translate(dx + fw, dy);
    g.scale(-1, 1);
    g.drawImage(g.canvas, sx, sy, fw, fh, 0, 0, fw, fh);
    g.restore();
  }
}

/** Texture for a character: base layer forced opaque (like the original format). Nearest filtering, no mipmaps. */
export function skinTexture(skin: Skin): THREE.CanvasTexture {
  const c = newCanvas();
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(skin.canvas, 0, 0);
  const img = g.getImageData(0, 0, SKIN_SIZE, SKIN_SIZE);
  for (const part of SKIN_PARTS) {
    const l = SKIN_LAYOUT[part];
    const w = partWidth(part, skin.slim);
    for (const face of FACES) {
      const [x0, y0, fw, fh] = faceRect(l.base[0], l.base[1], w, l.size[1], l.size[2], face);
      for (let y = y0; y < y0 + fh; y++) for (let x = x0; x < x0 + fw; x++) img.data[(y * SKIN_SIZE + x) * 4 + 3] = 255;
    }
  }
  paintJoints(img.data, skin.slim);
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * The second layer's elbows and knees (CharacterGeometry's `jointRect`): the last row above the joint, where the sleeve
 * or trouser leg carries on past it. Where it ends near the joint they stay clear, or a short sleeve would bulge.
 */
function paintJoints(px: Uint8ClampedArray, slim: boolean) {
  const S = JOINT_SPLIT;
  for (const part of LIMBS) {
    const l = SKIN_LAYOUT[part], w = partWidth(part, slim);
    for (const face of ['right', 'front', 'left', 'back'] as const) {
      const [sx, sy, fw] = faceRect(l.overlay[0], l.overlay[1], w, l.size[1], l.size[2], face);
      const [dx, dy] = jointRect(part, slim, face);
      for (let x = 0; x < fw; x++) {
        const at = (row: number) => ((sy + row) * SKIN_SIZE + sx + x) * 4;
        const to = (dy * SKIN_SIZE + dx + x) * 4, from = at(S - 1);
        let solid = true;
        for (let r = S - 1; r <= S + 2; r++) if (px[at(r) + 3]! < 128) solid = false;
        for (let k = 0; k < 3; k++) px[to + k] = px[from + k]!;
        px[to + 3] = solid ? 255 : 0;
      }
    }
  }
}

/**
 * A few representative colours of a skin (average of each part's front + back, overlay where opaque) for the death
 * cube burst. Cheap: runs once per skin.
 */
export function skinPalette(skin: Skin): number[] {
  const g = skin.canvas.getContext('2d', { willReadFrequently: true })!;
  const img = g.getImageData(0, 0, SKIN_SIZE, SKIN_SIZE).data;
  const out: number[] = [];
  for (const part of SKIN_PARTS) {
    const l = SKIN_LAYOUT[part];
    const w = partWidth(part, skin.slim);
    let r = 0, gg = 0, b = 0, n = 0;
    for (const face of ['front', 'back'] as const) {
      const [x0, y0, fw, fh] = faceRect(l.base[0], l.base[1], w, l.size[1], l.size[2], face);
      const [ox0, oy0] = faceRect(l.overlay[0], l.overlay[1], w, l.size[1], l.size[2], face);
      for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
        let i = ((oy0 + y) * SKIN_SIZE + ox0 + x) * 4;
        if (img[i + 3]! < 128) i = ((y0 + y) * SKIN_SIZE + x0 + x) * 4;
        r += img[i]!; gg += img[i + 1]!; b += img[i + 2]!; n++;
      }
    }
    out.push(((r / n) << 16) | ((gg / n) << 8) | (b / n));
  }
  return out;
}

/** Canonical PNG bytes for upload / saving. */
export async function skinPng(skin: Skin): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((res) => skin.canvas.toBlob(res, 'image/png'));
  if (!blob) throw new SkinError("Couldn't encode the skin");
  return new Uint8Array(await blob.arrayBuffer());
}
