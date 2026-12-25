import * as THREE from 'three';
import { JOINT_SPLIT, SKIN_LAYOUT, SKIN_PX, SKIN_SIZE, faceRect, partWidth, type FaceName, type SkinPart } from '@blockops/shared';

/**
 * The character mesh (ADR-0007): every box of both skin layers in one geometry, each vertex bound 100% to one bone.
 * Built once per arm width and shared by every character. Bind pose: standing, arms hanging, facing −Z, feet at 0.
 * Units in this file are skin pixels until `SKIN_PX` scales them to metres.
 */
export const BONE = {
  root: 0,
  pelvis: 1,
  body: 2,
  head: 3,
  armRU: 4,
  armRL: 5,
  armLU: 6,
  armLL: 7,
  legRU: 8,
  legRL: 9,
  legLU: 10,
  legLL: 11,
} as const;
export const BONE_COUNT = 12;

type V3 = [number, number, number];
/** A patch of the skin image: x, y, w, h (px, y down). A negative size runs backwards. */
export type Rect = [number, number, number, number];
type Corners = [V3, V3, V3, V3];

/** One face of the second layer: its corners, the same corners on the body under it (skin px), and its patch. */
export interface ShellFace {
  outer: Corners;
  inner: Corners;
  rect: Rect;
  bone: number;
  /** The limb goes on past this edge (elbow, knee): not an end. */
  openTop: boolean;
  openBottom: boolean;
}

export interface CharacterLayout {
  geometry: THREE.BufferGeometry;
  /** Bone positions relative to their parent (metres) and parent indices (−1 = none). */
  bonePos: THREE.Vector3[];
  parent: number[];
  /** Upper-limb (joint → elbow / knee) and lower-limb (elbow / knee → hand grip / sole) lengths, metres. */
  arm: { upper: number; lower: number; grip: number };
  leg: { upper: number; lower: number };
  /** Where the parts only players have start in the geometry's index (they're last): neck and hips.  */
  playersOnlyAt: number;
  /** Just the boxes, no elbows or knees: what the killcam's outline goes round. */
  boxes: THREE.BufferGeometry;
  /** The second layer's faces (SkinGeometry.ts gives them edges). */
  shells: ShellFace[];
  slim: boolean;
}

/** Faces stop this far (skin px) short of the edge of their patch, so rounding never reads the pixel next door. */
const EDGE = 0.02;
/** The elbow / knee pieces are this much (skin px) narrower than the limb they sit in: never level with its sides. */
const JOINT_IN = 0.03;
/** Flat strips round the half circle of an elbow, knee or neck. */
const JOINT_STRIPS = 6;
/** How far it goes on into its own part (px), so you can't look in between the two at a slant. */
const JOINT_LAP = 0.4;

/**
 * Where the skin image keeps the second layer's elbows and knees: one row of pixels round each limb, in a corner the
 * 64 x 64 layout leaves empty (x 56-63, y 16-23). `skinTexture` fills it in.
 */
export function jointRect(part: SkinPart, slim: boolean, face: FaceName): Rect {
  const k = LIMBS.indexOf(part), w = partWidth(part, slim), d = SKIN_LAYOUT[part].size[2];
  const x = 56, y = 16 + k * 2;
  switch (face) {
    case 'right': return [x, y, d, 1];
    case 'front': return [x + d, y, w, 1];
    case 'left': return [x, y + 1, d, 1];
    default: return [x + d, y + 1, w, 1];
  }
}
export const LIMBS: readonly SkinPart[] = ['armR', 'armL', 'legR', 'legL'];

export class Builder {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  /** Per vertex: the part of the image its face may read, u0 v0 u1 v1 (SkinMaterial.ts). */
  face: number[] = [];
  idx: number[] = [];
  skin: number[] = [];
  shells: ShellFace[] = [];

  private vertex(p: V3, n: V3, x: number, y: number, [rx, ry, rw, rh]: Rect, bone: number) {
    const x0 = Math.min(rx, rx + rw) + EDGE, x1 = Math.max(rx, rx + rw) - EDGE;
    const y0 = Math.min(ry, ry + rh) + EDGE, y1 = Math.max(ry, ry + rh) - EDGE;
    this.pos.push(p[0] * SKIN_PX, p[1] * SKIN_PX, p[2] * SKIN_PX);
    this.nrm.push(...n);
    this.uv.push(Math.min(x1, Math.max(x0, x)) / SKIN_SIZE, 1 - Math.min(y1, Math.max(y0, y)) / SKIN_SIZE);
    this.face.push(x0 / SKIN_SIZE, 1 - y1 / SKIN_SIZE, x1 / SKIN_SIZE, 1 - y0 / SKIN_SIZE);
    this.skin.push(bone);
  }

  /** One textured quad. Corners in order: texture top-left, top-right, bottom-right, bottom-left. */
  quad(c: Corners, n: V3, rect: Rect, bone: number) {
    const base = this.pos.length / 3;
    const [x, y, w, h] = rect;
    const uvs: [number, number][] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    for (let i = 0; i < 4; i++) this.vertex(c[i]!, n, uvs[i]![0], uvs[i]![1], rect, bone);
    this.idx.push(base, base + 3, base + 2, base, base + 2, base + 1);
  }

  /**
   * A thin wall painted with one run of pixels: it goes along the wall's first edge (corner 0 to 1), through the middle
   * of the pixels. `down`: the run goes down the image, not across. A negative size runs backwards.
   */
  strip(c: Corners, n: V3, rect: Rect, down: boolean, bone: number) {
    const base = this.pos.length / 3;
    const [x, y, w, h] = rect;
    const a: [number, number] = down ? [x + w / 2, y] : [x, y + h / 2], z: [number, number] = down ? [x + w / 2, y + h] : [x + w, y + h / 2];
    [a, z, z, a].forEach((p, i) => this.vertex(c[i]!, n, p[0], p[1], rect, bone));
    this.idx.push(base, base + 3, base + 2, base, base + 2, base + 1);
  }

  /**
   * The inside of an elbow, knee or neck: half a cylinder round the hinge, on one part and reaching into the next one
   * (`up`: above it, else below). Straight, it's hidden in there. Bent, it fills the wedge that opens between the two
   * boxes, which you could see through. `row` gives the one row of the image each side is painted with.
   */
  joint(x0: number, x1: number, y: number, z: number, r: number, row: (f: FaceName) => Rect, bone: number, up = false, lap = JOINT_LAP) {
    const s = up ? 1 : -1;
    const first = lap ? -1 : 0, last = JOINT_STRIPS - first; // (one more point at each end for the lap)
    const at = (i: number, x: number): V3 => {
      if (i < 0 || i > JOINT_STRIPS) return [x, y - s * lap, z + (i < 0 ? -1 : 1) * (r - JOINT_IN)];
      const a = (i / JOINT_STRIPS) * Math.PI;
      return [x, y + s * Math.sin(a) * r, z - Math.cos(a) * r];
    };
    const [bx, by, bw, bh] = row('back');
    for (let i = first; i < last; i++) {
      const a = (Math.min(JOINT_STRIPS, Math.max(0, i + 0.5)) / JOINT_STRIPS) * Math.PI;
      const rect: Rect = i < JOINT_STRIPS / 2 ? row('front') : [bx + bw, by, -bw, bh]; // (going round, the back is mirrored)
      const top = up ? i + 1 : i, bottom = up ? i : i + 1;
      this.quad([at(top, x1), at(top, x0), at(bottom, x0), at(bottom, x1)], [0, s * Math.sin(a), -Math.cos(a)], rect, bone);
    }
    for (const [x, n, f] of [[x1, 1, 'right'], [x0, -1, 'left']] as const) {
      const base = this.pos.length / 3, rect = row(f), [rx, ry, rw, rh] = rect;
      for (let i = first; i <= last; i++) {
        const p = at(i, x), k = (p[2] - (z - r)) / (2 * r); // 0 at the front, 1 at the back
        this.vertex(p, [n, 0, 0], rx + rw * (n > 0 ? 1 - k : k), ry + rh / 2, rect, bone);
      }
      for (let i = 1; i < last - first; i++) {
        if (n > 0 !== up) this.idx.push(base, base + i + 1, base + i);
        else this.idx.push(base, base + i, base + i + 1);
      }
    }
  }

  /**
   * A box (or one half of a split limb: texture rows r0..r1 of its side faces). `grow` inflates it (overlay layer),
   * except across the split line, so the two halves of a limb never overlap.
   */
  box(min: V3, max: V3, tex: readonly [number, number], size: readonly [number, number, number], r0: number, r1: number, bone: number, grow: number, caps: boolean) {
    const [w, h, d] = size;
    const [u, v] = tex;
    const corners = (f: FaceName, g: number): Corners => {
      const x0 = min[0] - g, x1 = max[0] + g;
      const z0 = min[2] - g, z1 = max[2] + g;
      const y1 = max[1] + (r0 === 0 ? g : 0);
      const y0 = min[1] - (r1 === h ? g : 0);
      switch (f) {
        case 'front': return [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]];
        case 'back': return [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]];
        case 'right': return [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]];
        case 'left': return [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]];
        case 'top': return [[x1, y1, z1], [x0, y1, z1], [x0, y1, z0], [x1, y1, z0]];
        case 'bottom': return [[x1, y0, z0], [x0, y0, z0], [x0, y0, z1], [x1, y0, z1]];
      }
    };
    const add = (f: FaceName, rect: Rect) => {
      this.quad(corners(f, grow), NORMAL[f], rect, bone);
      if (!grow) return;
      const isSide = f !== 'top' && f !== 'bottom';
      this.shells.push({ outer: corners(f, grow), inner: corners(f, 0), rect, bone, openTop: isSide && r0 > 0, openBottom: isSide && r1 < h });
    };
    for (const f of ['front', 'back', 'right', 'left'] as const) {
      const [fx, fy, fw] = faceRect(u, v, w, h, d, f);
      add(f, [fx, fy + r0, fw, r1 - r0]);
    }
    // Ends: the real top / bottom faces, or (base layer only) a cap at the split coloured like the row beside it.
    const [fx, fy, fw] = faceRect(u, v, w, h, d, 'front');
    if (r0 === 0) add('top', faceRect(u, v, w, h, d, 'top'));
    else if (caps) add('top', [fx, fy + r0 + 0.25, fw, 0.5]);
    if (r1 === h) add('bottom', faceRect(u, v, w, h, d, 'bottom'));
    else if (caps) add('bottom', [fx, fy + r1 - 0.75, fw, 0.5]);
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('faceUv', new THREE.Float32BufferAttribute(this.face, 4));
    const si: number[] = [], sw: number[] = [];
    for (const b of this.skin) si.push(b, 0, 0, 0), sw.push(1, 0, 0, 0);
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

const NORMAL: Record<FaceName, V3> = { front: [0, 0, -1], back: [0, 0, 1], right: [1, 0, 0], left: [-1, 0, 0], top: [0, 1, 0], bottom: [0, -1, 0] };

const cache = new Map<string, CharacterLayout>();

/**
 * Shared layout for classic (4 px) or slim (3 px) arms. `armsOnly` builds just the two arms (first-person arms): same
 * bones and texture mapping, no head / body / legs.
 */
export function characterLayout(slim: boolean, armsOnly = false): CharacterLayout {
  const key = `${slim}|${armsOnly}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const aw = partWidth('armR', slim);
  const b = new Builder();
  const S = JOINT_SPLIT;

  const part = (name: SkinPart, min: V3, max: V3, upperBone: number, lowerBone?: number) => {
    const l = SKIN_LAYOUT[name];
    const size: [number, number, number] = [partWidth(name, slim), l.size[1], l.size[2]];
    for (const layer of [0, 1] as const) {
      const tex = layer ? l.overlay : l.base;
      const grow = layer ? l.inflate : 0;
      if (lowerBone === undefined) {
        b.box(min, max, tex, size, 0, size[1], upperBone, grow, false);
      } else {
        const ySplit = max[1] - S;
        b.box([min[0], ySplit, min[2]], max, tex, size, 0, S, upperBone, grow, layer === 0);
        b.box(min, [max[0], ySplit, max[2]], tex, size, S, size[1], lowerBone, grow, layer === 0);
      }
    }
  };
  if (!armsOnly) {
    part('head', [-4, 24, -4], [4, 32, 4], BONE.head);
    part('body', [-4, 12, -2], [4, 24, 2], BONE.body);
  }
  part('armR', [4, 12, -2], [4 + aw, 24, 2], BONE.armRU, BONE.armRL);
  part('armL', [-4 - aw, 12, -2], [-4, 24, 2], BONE.armLU, BONE.armLL);
  if (!armsOnly) {
    part('legR', [0, 0, -2], [4, 12, 2], BONE.legRU, BONE.legRL);
    part('legL', [-4, 0, -2], [0, 12, 2], BONE.legLU, BONE.legLL);
  }

  // Elbows and knees, both layers (after everything else: VoxelHead.ts counts on the head coming first).
  const joint = (name: SkinPart, x0: number, top: number, bone: number) => {
    const l = SKIN_LAYOUT[name], w = partWidth(name, slim), [, h, d] = l.size;
    const r = d / 2, g = l.inflate;
    const row = (f: FaceName): Rect => {
      const [x, y, fw] = faceRect(l.base[0], l.base[1], w, h, d, f);
      return [x, y + S - 1, fw, 1]; // the upper half's last row
    };
    b.joint(x0 + JOINT_IN, x0 + w - JOINT_IN, top - S, 0, r, row, bone);
    b.joint(x0 - g + JOINT_IN, x0 + w + g - JOINT_IN, top - S, 0, r + g, (f) => jointRect(name, slim, f), bone);
  };
  const jointsAt = b.idx.length;
  joint('armR', 4, 24, BONE.armRU);
  joint('armL', -4 - aw, 24, BONE.armLU);
  if (!armsOnly) {
    joint('legR', 0, 12, BONE.legRU);
    joint('legL', -4, 12, BONE.legLU);
  }
  const playersOnlyAt = b.idx.length;
  if (!armsOnly) {
    // The hips: they stay put under the belt while the legs swing (closed on top, just below the tops of the legs).
    for (const [name, x0] of [['legR', 0], ['legL', -4]] as const) {
      const l = SKIN_LAYOUT[name], [w, h, d] = l.size, y = 12 - JOINT_IN, a = x0 + JOINT_IN, z = x0 + w - JOINT_IN;
      const rect = (f: FaceName) => faceRect(l.base[0], l.base[1], w, h, d, f);
      b.joint(a, z, y, 0, d / 2, (f) => [rect(f)[0], rect(f)[1], rect(f)[2], 1], BONE.pelvis, false, 0);
      b.quad([[z, y, d / 2], [a, y, d / 2], [a, y, -d / 2], [z, y, -d / 2]], [0, 1, 0], rect('top'), BONE.pelvis);
    }
    // The neck, in the colours of the head's underside. A little narrower than the head, which can be turned on it.
    b.joint(-3.5, 3.5, 24, 0, 2, (f) => (f === 'front' ? [16, 2, 8, 1] : f === 'back' ? [24, 5, -8, 1] : [18, 4, 4, 1]), BONE.body, true);
  }

  // Bone pivots (px, world in bind pose): shoulders 2 px below the arm tops, elbows / knees at the split.
  const ax = 4 + aw / 2;
  const world: V3[] = [];
  world[BONE.root] = [0, 0, 0];
  world[BONE.pelvis] = [0, 12, 0];
  world[BONE.body] = [0, 12, 0];
  world[BONE.head] = [0, 24, 0];
  world[BONE.armRU] = [ax, 22, 0];
  world[BONE.armRL] = [ax, 24 - S, 0];
  world[BONE.armLU] = [-ax, 22, 0];
  world[BONE.armLL] = [-ax, 24 - S, 0];
  world[BONE.legRU] = [2, 12, 0];
  world[BONE.legRL] = [2, 12 - S, 0];
  world[BONE.legLU] = [-2, 12, 0];
  world[BONE.legLL] = [-2, 12 - S, 0];
  const parent = [-1, BONE.root, BONE.pelvis, BONE.body, BONE.body, BONE.armRU, BONE.body, BONE.armLU, BONE.pelvis, BONE.legRU, BONE.pelvis, BONE.legLU];
  const bonePos = world.map((p, i) => {
    const q = parent[i]! < 0 ? [0, 0, 0] : world[parent[i]!]!;
    return new THREE.Vector3(p[0] - q[0], p[1] - q[1], p[2] - q[2]).multiplyScalar(SKIN_PX);
  });

  const geometry = b.geometry();
  const boxes = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(geometry.attributes)) boxes.setAttribute(name, a);
  boxes.setIndex(b.idx.slice(0, jointsAt));

  const layout: CharacterLayout = {
    geometry,
    boxes,
    bonePos,
    parent,
    // Grip point: the middle of the fist (the last 1.5 px of the arm).
    arm: { upper: (22 - (24 - S)) * SKIN_PX, lower: (24 - S - 12) * SKIN_PX, grip: (24 - S - 12.75) * SKIN_PX },
    leg: { upper: S * SKIN_PX, lower: (12 - S) * SKIN_PX },
    playersOnlyAt,
    shells: b.shells,
    slim,
  };
  cache.set(key, layout);
  return layout;
}
