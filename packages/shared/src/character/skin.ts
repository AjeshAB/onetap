import { PLAYER } from '../constants.ts';

/**
 * Minecraft-format skins (docs/design/CHARACTERS.md): the 64 × 64 skin layout, the character's proportions and
 * the checks the server runs on uploaded skins. No DOM / three.js: the client builds meshes from these tables.
 *
 * The character is 32 px tall and stands 1.8 m, so 1 px = 0.05625 m.
 */
export const SKIN_SIZE = 64;
export const SKIN_PX = PLAYER.standHeight / 32;
/** Uploaded skins (canonical 64 × 64 PNG) larger than this are refused. */
export const SKIN_MAX_BYTES = 16 * 1024;
/** Limbs are split into two halves this many px from their top (elbow / knee). */
export const JOINT_SPLIT = 6;

export type SkinPart = 'head' | 'body' | 'armR' | 'armL' | 'legR' | 'legL';
export const SKIN_PARTS: readonly SkinPart[] = ['head', 'body', 'armR', 'armL', 'legR', 'legL'];

export interface PartLayout {
  /** Box size in px: width (x), height (y), depth (z). Arms use `slimW` for slim skins. */
  size: readonly [number, number, number];
  slimW?: number;
  /** Texture origin (u, v) of the base layer and the second (overlay) layer. */
  base: readonly [number, number];
  overlay: readonly [number, number];
  /** The overlay box grows by this many px on every side. */
  inflate: number;
}

/** "R" / "L" are the character's own right / left. */
export const SKIN_LAYOUT: Record<SkinPart, PartLayout> = {
  head: { size: [8, 8, 8], base: [0, 0], overlay: [32, 0], inflate: 0.5 },
  body: { size: [8, 12, 4], base: [16, 16], overlay: [16, 32], inflate: 0.25 },
  armR: { size: [4, 12, 4], slimW: 3, base: [40, 16], overlay: [40, 32], inflate: 0.25 },
  armL: { size: [4, 12, 4], slimW: 3, base: [32, 48], overlay: [48, 48], inflate: 0.25 },
  legR: { size: [4, 12, 4], base: [0, 16], overlay: [0, 32], inflate: 0.25 },
  legL: { size: [4, 12, 4], base: [16, 48], overlay: [0, 48], inflate: 0.25 },
};

export type FaceName = 'top' | 'bottom' | 'right' | 'front' | 'left' | 'back';

/** Texture rect [x, y, w, h] (px, y down) of one face of a box unwrapped from (u, v) with size w × h × d. */
export function faceRect(u: number, v: number, w: number, h: number, d: number, face: FaceName): [number, number, number, number] {
  switch (face) {
    case 'top': return [u + d, v, w, d];
    case 'bottom': return [u + d + w, v, w, d];
    case 'right': return [u, v + d, d, h];
    case 'front': return [u + d, v + d, w, h];
    case 'left': return [u + d + w, v + d, d, h];
    case 'back': return [u + 2 * d + w, v + d, w, h];
  }
}

export function partWidth(part: SkinPart, slim: boolean): number {
  const l = SKIN_LAYOUT[part];
  return slim && l.slimW ? l.slimW : l.size[0];
}

/**
 * Slim ("3 px arm") skins leave the last 2 columns of the right arm's texture strip empty (x 54–55, y 20–31).
 * `rgba` is a 64 × 64 RGBA image.
 */
export function guessSlim(rgba: ArrayLike<number>): boolean {
  for (let y = 20; y < 32; y++) {
    for (let x = 54; x < 56; x++) if (rgba[(y * SKIN_SIZE + x) * 4 + 3]! !== 0) return false;
  }
  return true;
}

/**
 * Character joints and hitbox heights (metres, standing). Hitboxes in combat.ts use these so what you see is what
 * you hit.
 */
export const CHARACTER = {
  /** Top of the legs (hips) and of the body (shoulders / neck). */
  hips: 12 * SKIN_PX,
  shoulders: 24 * SKIN_PX,
  headSize: 8 * SKIN_PX,
  /** Top of the stomach hit zone. */
  stomachTop: 0.95,
  /**
   * Crouched pose (hips low and back, torso leaning 0.6 rad, head over the feet): hips and shoulder height.
   * The client's pose in render/character/Character.ts (CROUCH) produces these numbers.
   */
  crouchHips: 0.3,
  crouchShoulders: 0.3 + 12 * SKIN_PX * Math.cos(0.6),
};

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Server-side check of an uploaded skin: a PNG of the canonical 64 × 64 size within the byte cap.
 * Returns an error message, or null if it's fine. (Clients decode it; the browser's PNG decoder is the safety net.)
 */
export function validateSkinPng(bytes: Uint8Array): string | null {
  if (bytes.length > SKIN_MAX_BYTES) return 'skin file too big';
  if (bytes.length < 33) return 'not a PNG';
  for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIG[i]) return 'not a PNG';
  const be32 = (o: number) => ((bytes[o]! << 24) | (bytes[o + 1]! << 16) | (bytes[o + 2]! << 8) | bytes[o + 3]!) >>> 0;
  if (String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!) !== 'IHDR') return 'not a PNG';
  if (be32(16) !== SKIN_SIZE || be32(20) !== SKIN_SIZE) return 'skin must be 64 × 64';
  return null;
}

/**
 * What a player wears (docs/design/CHARACTERS.md → Skins):
 *  null            = their team side's default outfit (Teal operators, Orange insurgents)
 *  { preset }      = one of our default skins
 *  { png, slim }   = their own uploaded skin (canonical 64 × 64 PNG)
 * Network: C→S `skin` SkinChoice; S→C `skin` [playerId, SkinChoice] to everyone, plus one per player on join.
 */
export type SkinChoice = { preset: string } | { png: Uint8Array; slim: boolean } | null;

/** Our default skins a player can pick (ids match the client's DefaultSkins). */
export const SKIN_PRESETS = ['swat', 'sas', 'insurgent', 'militia', 'street'] as const;

/** Seconds between skin changes a player may send (server rate limit). */
export const SKIN_CHANGE_COOLDOWN = 1;

/** Validate a skin message from the network. Returns undefined if it must be rejected. */
export function sanitizeSkinChoice(m: unknown): SkinChoice | undefined {
  if (m === null) return null;
  if (typeof m !== 'object' || m === undefined) return undefined;
  const o = m as Record<string, unknown>;
  if (typeof o.preset === 'string') return (SKIN_PRESETS as readonly string[]).includes(o.preset) ? { preset: o.preset } : undefined;
  const png = o.png;
  const bytes = png instanceof Uint8Array ? png : ArrayBuffer.isView(png) ? new Uint8Array((png as ArrayBufferView).buffer, (png as ArrayBufferView).byteOffset, (png as ArrayBufferView).byteLength) : null;
  if (!bytes || validateSkinPng(bytes) !== null) return undefined;
  return { png: bytes, slim: o.slim === true };
}
