import * as THREE from 'three';
import { SKIN_SIZE } from '@blockops/shared';
import { Builder, characterLayout, type Rect, type ShellFace } from './CharacterGeometry.ts';

/**
 * The body for one skin: the shared character geometry, plus edges for its second layer. That layer (hats, jackets,
 * pads) hangs a little off the body, 1.4 cm to 2.8 cm, with nothing in between: seen from the side a pad was a thin line
 * in the air with a strip of sky under it, about a pixel wide at 5 m. So wherever one of its pixels ends, a small wall in
 * that pixel's colour goes down to the body. Built once per skin (about a millisecond), still one draw call.
 */
const cache = new WeakMap<THREE.Texture, Map<string, THREE.BufferGeometry>>();

export function skinGeometry(tex: THREE.Texture, slim: boolean, armsOnly = false): THREE.BufferGeometry {
  let mine = cache.get(tex);
  if (!mine) {
    cache.set(tex, (mine = new Map()));
    const drop = () => {
      tex.removeEventListener('dispose', drop);
      for (const g of cache.get(tex)?.values() ?? []) g.dispose();
      cache.delete(tex);
    };
    tex.addEventListener('dispose', drop); // (an uploaded skin, replaced or gone with its player)
  }
  const key = `${slim}|${armsOnly}`;
  let g = mine.get(key);
  if (!g) mine.set(key, (g = build(tex, slim, armsOnly)));
  return g;
}

function build(tex: THREE.Texture, slim: boolean, armsOnly: boolean): THREE.BufferGeometry {
  const { geometry: body, shells } = characterLayout(slim, armsOnly);
  const g = (tex.image as HTMLCanvasElement).getContext?.('2d', { willReadFrequently: true });
  if (!g) return body;
  const px = g.getImageData(0, 0, SKIN_SIZE, SKIN_SIZE).data;
  const b = new Builder();
  for (const s of shells) edges(b, s, (x, y) => px[(y * SKIN_SIZE + x) * 4 + 3]! >= 128);
  return joined(body, b.geometry());
}

/** Walls round every painted patch of one face, a straight run of pixels at a time. */
function edges(b: Builder, s: ShellFace, painted: (x: number, y: number) => boolean) {
  const [x, y, w, h] = s.rect;
  // A corner of a pixel, on the layer or on the body right under it.
  const at = (c: ShellFace['outer'], i: number, j: number): [number, number, number] => {
    const u = i / w, v = j / h, [tl, tr, , bl] = c;
    return [0, 1, 2].map((k) => tl[k]! + (tr[k]! - tl[k]!) * u + (bl[k]! - tl[k]!) * v) as [number, number, number];
  };
  /** From corner a to corner b (px), facing `n`; `rect`: the pixels it's painted with. */
  const wall = (ai: number, aj: number, bi: number, bj: number, n: [number, number, number], rect: Rect, down: boolean) =>
    b.strip([at(s.inner, ai, aj), at(s.inner, bi, bj), at(s.outer, bi, bj), at(s.outer, ai, aj)], n, rect, down, s.bone);
  const right = unit(s.outer[0], s.outer[1]), down = unit(s.outer[0], s.outer[3]);
  const left = right.map((k) => -k) as typeof right, up = down.map((k) => -k) as typeof down;
  const on = (i: number, j: number) => i >= 0 && i < w && (j >= 0 || s.openTop) && (j < h || s.openBottom) && painted(x + i, y + j);
  for (let j = 0; j < h; j++) {
    for (const side of [-1, 1]) {
      for (let i = 0, from = -1; i <= w; i++) {
        const end = i < w && on(i, j) && !on(i, j + side);
        if (end && from < 0) from = i;
        if (end || from < 0) continue;
        const e = side < 0 ? j : j + 1, rect: Rect = [x + from, y + j, i - from, 1];
        if (side < 0) wall(from, e, i, e, up, rect, false);
        else wall(i, e, from, e, down, [x + i, y + j, from - i, 1], false);
        from = -1;
      }
    }
  }
  for (let i = 0; i < w; i++) {
    for (const side of [-1, 1]) {
      for (let j = 0, from = -1; j <= h; j++) {
        const end = j < h && on(i, j) && !on(i + side, j);
        if (end && from < 0) from = j;
        if (end || from < 0) continue;
        const e = side < 0 ? i : i + 1;
        if (side > 0) wall(e, from, e, j, right, [x + i, y + from, 1, j - from], true);
        else wall(e, j, e, from, left, [x + i, y + j, 1, from - j], true);
        from = -1;
      }
    }
  }
}

function unit(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  const v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as [number, number, number];
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function joined(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', 'faceUv', 'skinIndex', 'skinWeight']) {
    const p = a.getAttribute(name) as THREE.BufferAttribute, q = b.getAttribute(name) as THREE.BufferAttribute;
    const arr = new (p.array.constructor as Float32ArrayConstructor)(p.array.length + q.array.length);
    arr.set(p.array);
    arr.set(q.array, p.array.length);
    out.setAttribute(name, new THREE.BufferAttribute(arr, p.itemSize));
  }
  const n = a.getAttribute('position').count;
  out.setIndex([...a.index!.array, ...Array.from(b.index!.array, (i) => i + n)]);
  out.computeBoundingSphere();
  return out;
}
