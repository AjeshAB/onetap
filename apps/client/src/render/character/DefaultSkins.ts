import * as THREE from 'three';
import { SKIN_LAYOUT, SKIN_SIZE, faceRect, type FaceName, type SkinPart } from '@blockops/shared';
import { skinFromCanvas, skinPalette, skinTexture, type Skin } from './SkinTexture.ts';

/**
 * Our own default skins (docs/design/CHARACTERS.md → Skins), painted in code into the 64 × 64 layout.
 * Owner's brief: counter-terror operators (SWAT-style, SAS-style) and a few insurgent styles, like the classic
 * tactical-shooter sides. Original designs from real-world archetypes, not copies of any game's characters.
 */
export interface DefaultSkin {
  id: string;
  name: string;
  /** The straw dummy on the practice range: nobody can wear it. */
  dummy?: boolean;
  paint: (p: Painter) => void;
}

type Layer = 0 | 1;
const SIDES: FaceName[] = ['right', 'front', 'left', 'back'];

/** Pixel painter working in part / face coordinates. Seeded noise keeps cloth from looking flat. */
export class Painter {
  private seed = 1;
  constructor(readonly g: CanvasRenderingContext2D) {}

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  private shade(hex: number, noise: number): string {
    const k = noise ? 1 + (this.rnd() * 2 - 1) * noise : 1;
    const r = Math.min(255, ((hex >> 16) & 255) * k) | 0;
    const g = Math.min(255, ((hex >> 8) & 255) * k) | 0;
    const b = Math.min(255, (hex & 255) * k) | 0;
    return `rgb(${r},${g},${b})`;
  }

  rect(x: number, y: number, w: number, h: number, hex: number, noise = 0.05) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      this.g.fillStyle = this.shade(hex, noise);
      this.g.fillRect(x + i, y + j, 1, 1);
    }
  }

  private box(part: SkinPart, layer: Layer) {
    const l = SKIN_LAYOUT[part];
    const [u, v] = layer ? l.overlay : l.base;
    return { u, v, w: l.size[0], h: l.size[1], d: l.size[2] };
  }

  /** Every face of a part. */
  fill(part: SkinPart, layer: Layer, hex: number, noise = 0.05) {
    const b = this.box(part, layer);
    for (const f of ['top', 'bottom', ...SIDES] as FaceName[]) {
      const [x, y, w, h] = faceRect(b.u, b.v, b.w, b.h, b.d, f);
      this.rect(x, y, w, h, hex, noise);
    }
  }

  /** Rows r0..r1−1 (from the top of the part) all the way round. */
  ring(part: SkinPart, layer: Layer, r0: number, r1: number, hex: number, noise = 0.05) {
    const b = this.box(part, layer);
    for (const f of SIDES) {
      const [x, y, w] = faceRect(b.u, b.v, b.w, b.h, b.d, f);
      this.rect(x, y + r0, w, r1 - r0, hex, noise);
    }
  }

  /** A rect on one face, x from the face's left edge as drawn in the skin file. */
  on(part: SkinPart, layer: Layer, face: FaceName, x: number, y: number, w: number, h: number, hex: number, noise = 0.04) {
    const b = this.box(part, layer);
    const [fx, fy] = faceRect(b.u, b.v, b.w, b.h, b.d, face);
    this.rect(fx + x, fy + y, w, h, hex, noise);
  }

  top(part: SkinPart, layer: Layer, hex: number, noise = 0.05) {
    const b = this.box(part, layer);
    const [x, y, w, h] = faceRect(b.u, b.v, b.w, b.h, b.d, 'top');
    this.rect(x, y, w, h, hex, noise);
  }

  /** Same paint on both arms / both legs. */
  limbs(kind: 'arm' | 'leg', fn: (part: SkinPart) => void) {
    fn(kind === 'arm' ? 'armR' : 'legR');
    fn(kind === 'arm' ? 'armL' : 'legL');
  }
}

// ---- shared bits -------------------------------------------------------------------------------------------------

function face(p: Painter, skin: number, eyeRow = 4, iris = 0x3b2a1e) {
  p.fill('head', 0, skin, 0.04);
  p.on('head', 0, 'front', 1, eyeRow, 2, 1, 0xf2f2f2, 0);
  p.on('head', 0, 'front', 5, eyeRow, 2, 1, 0xf2f2f2, 0);
  p.on('head', 0, 'front', 2, eyeRow, 1, 1, iris, 0);
  p.on('head', 0, 'front', 5, eyeRow, 1, 1, iris, 0);
}

function gloves(p: Painter, hex: number) {
  p.limbs('arm', (a) => {
    p.ring(a, 0, 10, 12, hex, 0.04);
    p.on(a, 0, 'bottom', 0, 0, 4, 4, hex, 0.04);
  });
}

function hands(p: Painter, skin: number) {
  p.limbs('arm', (a) => {
    p.ring(a, 0, 10, 12, skin, 0.04);
    p.on(a, 0, 'bottom', 0, 0, 4, 4, skin, 0.04);
  });
}

function boots(p: Painter, hex: number, rows = 3) {
  p.limbs('leg', (l) => {
    p.ring(l, 0, 12 - rows, 12, hex, 0.04);
    p.on(l, 0, 'bottom', 0, 0, 4, 4, 0x111111, 0.02);
    p.on(l, 0, 'front', 0, 12 - rows, 4, 1, 0x000000, 0.0);
  });
}

/** Plate-carrier style vest on the jacket layer with pouches. */
function vest(p: Painter, hex: number, pouch: number) {
  p.ring('body', 1, 1, 10, hex, 0.05);
  for (const x of [0, 3, 6]) p.on('body', 1, 'front', x, 6, 2, 3, pouch, 0.05);
  p.on('body', 1, 'front', 0, 0, 2, 1, hex, 0.05); // shoulder straps
  p.on('body', 1, 'front', 6, 0, 2, 1, hex, 0.05);
  p.on('body', 1, 'back', 0, 0, 2, 1, hex, 0.05);
  p.on('body', 1, 'back', 6, 0, 2, 1, hex, 0.05);
}

// ---- the skins ---------------------------------------------------------------------------------------------------

export const DEFAULT_SKINS: DefaultSkin[] = [
  {
    id: 'swat',
    name: 'SWAT',
    paint: (p) => {
      const navy = 0x27344d, dark = 0x1a2233, black = 0x17181b, skin = 0xc79a76;
      face(p, skin);
      // Balaclava with an eye slot, helmet on top.
      p.ring('head', 0, 0, 8, black, 0.06);
      p.top('head', 0, black);
      p.on('head', 0, 'front', 1, 3, 6, 2, skin, 0.03);
      p.on('head', 0, 'front', 1, 4, 2, 1, 0xf2f2f2, 0);
      p.on('head', 0, 'front', 5, 4, 2, 1, 0xf2f2f2, 0);
      p.on('head', 0, 'front', 2, 4, 1, 1, 0x2a3c55, 0);
      p.on('head', 0, 'front', 5, 4, 1, 1, 0x2a3c55, 0);
      p.ring('head', 1, 0, 3, navy, 0.06);
      p.top('head', 1, navy, 0.06);
      p.ring('head', 1, 2, 3, dark, 0.04);
      // Uniform + vest with a light ID panel front and back.
      p.fill('body', 0, navy, 0.06);
      vest(p, dark, 0x2d3a52);
      p.on('body', 1, 'front', 1, 2, 6, 2, 0x9fb2cf, 0.03);
      p.on('body', 1, 'back', 1, 2, 6, 3, 0x9fb2cf, 0.03);
      p.ring('body', 0, 10, 12, black, 0.04); // belt
      p.limbs('arm', (a) => p.fill(a, 0, navy, 0.06));
      p.limbs('arm', (a) => p.ring(a, 1, 0, 3, dark, 0.05)); // shoulder pads
      gloves(p, black);
      p.limbs('leg', (l) => p.fill(l, 0, 0x232d42, 0.06));
      p.limbs('leg', (l) => p.on(l, 1, 'front', 0, 5, 4, 2, 0x12161f, 0.04)); // knee pads
      p.on('legR', 1, 'right', 0, 1, 4, 3, black, 0.03); // thigh holster
      boots(p, black);
    },
  },
  {
    id: 'sas',
    name: 'SAS',
    paint: (p) => {
      const black = 0x1b1c20, char = 0x2c2e33, rubber = 0x26282c, skin = 0xd2a687;
      face(p, skin);
      // Black hood under a respirator: two round lenses and a side filter.
      p.ring('head', 0, 0, 8, black, 0.05);
      p.top('head', 0, black);
      p.on('head', 1, 'front', 0, 2, 8, 5, rubber, 0.05);
      p.on('head', 1, 'front', 1, 3, 2, 2, 0x5f7a8a, 0.03);
      p.on('head', 1, 'front', 5, 3, 2, 2, 0x5f7a8a, 0.03);
      p.on('head', 1, 'front', 1, 3, 1, 1, 0xb5d0dc, 0);
      p.on('head', 1, 'front', 5, 3, 1, 1, 0xb5d0dc, 0);
      p.on('head', 1, 'front', 3, 5, 2, 2, 0x3c4046, 0.03);
      p.on('head', 1, 'front', 5, 5, 2, 2, 0x4a4e55, 0.03); // filter canister
      p.on('head', 1, 'right', 0, 3, 8, 1, rubber, 0.03); // straps
      p.on('head', 1, 'left', 0, 3, 8, 1, rubber, 0.03);
      p.on('head', 1, 'back', 0, 3, 8, 1, rubber, 0.03);
      p.fill('body', 0, black, 0.05);
      vest(p, char, 0x383b41);
      p.ring('body', 0, 10, 12, 0x3a3128, 0.05); // brown belt
      p.limbs('arm', (a) => p.fill(a, 0, black, 0.05));
      gloves(p, 0x2b231d);
      p.limbs('leg', (l) => p.fill(l, 0, black, 0.05));
      p.limbs('leg', (l) => p.on(l, 1, 'front', 0, 5, 4, 2, char, 0.04));
      p.on('legL', 1, 'left', 0, 1, 4, 3, char, 0.03);
      boots(p, 0x101012);
    },
  },
  {
    id: 'insurgent',
    name: 'Insurgent',
    paint: (p) => {
      const knit = 0x242426, olive = 0x4f5636, khaki = 0x6e6847, skin = 0xb98463;
      face(p, skin);
      p.ring('head', 0, 0, 8, knit, 0.08);
      p.top('head', 0, knit, 0.08);
      p.on('head', 0, 'front', 1, 3, 6, 2, skin, 0.03);
      p.on('head', 0, 'front', 1, 4, 2, 1, 0xf0f0f0, 0);
      p.on('head', 0, 'front', 5, 4, 2, 1, 0xf0f0f0, 0);
      p.on('head', 0, 'front', 2, 4, 1, 1, 0x3b2a1e, 0);
      p.on('head', 0, 'front', 5, 4, 1, 1, 0x3b2a1e, 0);
      p.fill('body', 0, olive, 0.09);
      // Chest rig: three mag pouches and crossing straps.
      p.on('body', 1, 'front', 0, 5, 8, 4, khaki, 0.06);
      for (const x of [1, 3, 5]) p.on('body', 1, 'front', x, 5, 2, 3, 0x5a5439, 0.05);
      p.on('body', 1, 'front', 1, 0, 1, 5, khaki, 0.05);
      p.on('body', 1, 'front', 6, 0, 1, 5, khaki, 0.05);
      p.on('body', 1, 'back', 0, 1, 8, 2, khaki, 0.05);
      p.limbs('arm', (a) => p.fill(a, 0, olive, 0.09));
      p.limbs('arm', (a) => p.ring(a, 0, 7, 8, 0x434a2d, 0.06)); // rolled sleeves
      hands(p, skin);
      p.limbs('leg', (l) => p.fill(l, 0, 0x34445e, 0.09)); // jeans
      boots(p, 0x3d2e22, 2);
    },
  },
  {
    id: 'militia',
    name: 'Desert Militia',
    paint: (p) => {
      const skin = 0xa97957, tan = 0xa68f65, brown = 0x5e4a33;
      face(p, skin);
      // Checked headscarf wrapped over the head and lower face.
      const scarf = (part: SkinPart, r0: number, r1: number) => {
        p.ring(part, 1, r0, r1, 0xe6ddd0, 0.04);
      };
      scarf('head', 0, 3);
      p.top('head', 1, 0xe6ddd0, 0.04);
      p.on('head', 1, 'front', 0, 5, 8, 3, 0xe6ddd0, 0.04);
      p.on('head', 1, 'right', 0, 3, 8, 5, 0xe6ddd0, 0.04);
      p.on('head', 1, 'left', 0, 3, 8, 5, 0xe6ddd0, 0.04);
      p.on('head', 1, 'back', 0, 3, 8, 5, 0xe6ddd0, 0.04);
      // red check pattern
      const l = SKIN_LAYOUT.head;
      for (let y = 0; y < 16; y++) for (let x = 0; x < 32; x++) {
        if ((x + y) % 3 === 0 && (x % 2 === 0)) {
          const px = l.overlay[0] + x, py = l.overlay[1] + y;
          const a = p.g.getImageData(px, py, 1, 1).data[3]!;
          if (a > 0) p.rect(px, py, 1, 1, 0xa03a32, 0.05);
        }
      }
      p.fill('body', 0, tan, 0.08);
      p.ring('body', 1, 1, 10, brown, 0.07);
      p.on('body', 1, 'front', 3, 1, 2, 9, tan, 0.08); // open vest
      p.on('body', 1, 'front', 0, 6, 3, 3, 0x4c3b28, 0.05);
      p.ring('body', 0, 10, 12, 0x3a2d20, 0.05);
      p.limbs('arm', (a) => p.fill(a, 0, tan, 0.08));
      hands(p, skin);
      p.limbs('leg', (leg) => p.fill(leg, 0, 0x7d6c4c, 0.08));
      boots(p, 0x4a3a2a, 2);
    },
  },
  {
    id: 'street',
    name: 'Street Crew',
    paint: (p) => {
      const skin = 0xc08d6b, hood = 0x3d4046, red = 0x8e2525;
      face(p, skin);
      p.ring('head', 0, 0, 2, 0x2b1d14, 0.06); // hair
      p.top('head', 0, 0x2b1d14, 0.06);
      // Hood up, dark glasses, bandana over the mouth.
      p.top('head', 1, hood, 0.06);
      p.ring('head', 1, 0, 2, hood, 0.06);
      p.on('head', 1, 'right', 0, 0, 8, 8, hood, 0.06);
      p.on('head', 1, 'left', 0, 0, 8, 8, hood, 0.06);
      p.on('head', 1, 'back', 0, 0, 8, 8, hood, 0.06);
      p.on('head', 0, 'front', 1, 3, 6, 2, 0x111214, 0.02);
      p.on('head', 0, 'front', 1, 3, 1, 1, 0x50555c, 0);
      p.on('head', 0, 'front', 5, 3, 1, 1, 0x50555c, 0);
      p.on('head', 1, 'front', 0, 5, 8, 3, red, 0.06);
      for (const [x, y] of [[1, 5], [4, 6], [6, 5], [2, 7], [5, 7]] as const) p.on('head', 1, 'front', x, y, 1, 1, 0xe8d8d8, 0);
      p.fill('body', 0, hood, 0.06);
      p.on('body', 0, 'front', 1, 7, 6, 3, 0x35383e, 0.05); // pocket
      p.on('body', 0, 'front', 2, 0, 1, 3, 0xdddddd, 0.02); // drawstrings
      p.on('body', 0, 'front', 5, 0, 1, 3, 0xdddddd, 0.02);
      p.limbs('arm', (a) => p.fill(a, 0, hood, 0.06));
      p.limbs('arm', (a) => p.ring(a, 0, 9, 10, 0x2f3237, 0.04)); // cuffs
      hands(p, skin);
      p.limbs('leg', (l) => p.fill(l, 0, 0x262b36, 0.07));
      p.limbs('leg', (l) => {
        p.ring(l, 0, 10, 12, 0xdadada, 0.03);
        p.on(l, 0, 'front', 0, 11, 4, 1, 0x9a9a9a, 0.02);
        p.on(l, 0, 'bottom', 0, 0, 4, 4, 0x9a9a9a, 0.02);
      });
    },
  },
  {
    id: 'dummy',
    name: 'Training Dummy',
    dummy: true,
    paint: (p) => {
      // Bright yellow straw (owner), hay-bale style: long light and dark strands running down, tie bands round the
      // torso, and a target-style round bullseye on the chest and back.
      const burlap = 0xffcc3a, rope = 0xa86f28, stitch = 0x6a4a1c, tie = 0x9a5424;
      for (const part of ['head', 'body', 'armR', 'armL', 'legR', 'legL'] as SkinPart[]) p.fill(part, 0, burlap, 0.06);
      const img = p.g.getImageData(0, 0, SKIN_SIZE, SKIN_SIZE);
      for (let y = 0; y < SKIN_SIZE; y++) for (let x = 0; x < SKIN_SIZE; x++) {
        const i = (y * SKIN_SIZE + x) * 4;
        if (img.data[i + 3] === 0) continue;
        const h = ((x * 73856093) ^ (Math.floor((y + (x % 3)) / 3) * 19349663)) >>> 0;
        const k = h % 5 === 0 ? 1.1 : h % 7 === 0 ? 0.84 : 1;
        for (let c = 0; c < 3; c++) img.data[i + c] = Math.min(255, img.data[i + c]! * k);
      }
      p.g.putImageData(img, 0, 0);
      p.ring('body', 0, 1, 2, tie, 0.05);
      p.ring('body', 0, 10, 11, tie, 0.05);
      // Bullseye: rings by distance from the centre of an 8 × 8 patch (corners left as straw so it reads round).
      for (const f of ['front', 'back'] as const) {
        for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
          const r = Math.hypot(i - 3.5, j - 3.5);
          if (r >= 4) continue;
          const col = r < 1.2 ? 0xd0312d : r < 2.3 ? 0xf4f1ea : r < 3.3 ? 0xd0312d : 0xf4f1ea;
          p.on('body', 0, f, i, 2 + j, 1, 1, col, 0.03);
        }
      }
      // Stitched X eyes and a mouth.
      for (const [x, y] of [[1, 3], [2, 4], [1, 4], [2, 3], [5, 3], [6, 4], [5, 4], [6, 3]] as const) {
        if ((x + y) % 2 === 0) p.on('head', 0, 'front', x, y, 1, 1, stitch, 0);
      }
      p.on('head', 0, 'front', 2, 6, 4, 1, stitch, 0);
      p.on('head', 0, 'front', 3, 6, 1, 1, burlap, 0);
      // Rope bands at the joints.
      p.limbs('arm', (a) => { p.ring(a, 0, 5, 6, rope, 0.06); p.ring(a, 0, 11, 12, rope, 0.06); });
      p.limbs('leg', (l) => { p.ring(l, 0, 0, 1, rope, 0.06); p.ring(l, 0, 6, 7, rope, 0.06); });
      p.ring('head', 0, 7, 8, rope, 0.06);
    },
  },
];

const skins = new Map<string, Skin>();
const textures = new Map<string, THREE.Texture>();

export function defaultSkin(id: string): Skin {
  let s = skins.get(id);
  if (!s) {
    const def = DEFAULT_SKINS.find((d) => d.id === id) ?? DEFAULT_SKINS[0]!;
    const c = document.createElement('canvas');
    c.width = c.height = SKIN_SIZE;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    def.paint(new Painter(g));
    s = skinFromCanvas(c, false);
    skins.set(id, s);
  }
  return s;
}

/** Shared texture for a default skin (characters wearing the same default share it). */
export function defaultSkinTexture(id: string): THREE.Texture {
  let t = textures.get(id);
  if (!t) textures.set(id, (t = skinTexture(defaultSkin(id))));
  return t;
}

/** The outfits people wear (not the practice dummy). */
const OUTFITS = DEFAULT_SKINS.filter((d) => !d.dummy);
/** The outfit of a player without one of their own (bots): varied by id. */
export function defaultSkinFor(id: number): string {
  return OUTFITS[Math.abs(id) % OUTFITS.length]!.id;
}

const palettes = new Map<string, number[]>();
/** Death-cube colours of a default skin. */
export function defaultSkinPalette(id: string): number[] {
  let p = palettes.get(id);
  if (!p) palettes.set(id, (p = skinPalette(defaultSkin(id))));
  return p;
}
