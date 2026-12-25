import type { Block, MapDef } from './map.ts';

/**
 * The outer surface of a map made of boxes (maps with `seamless` set).
 *
 * Drawing every box's six sides has three faults where boxes meet: two sides in the same place flicker (z-fighting), a
 * wall made of several boxes shows a line at every joint, and the parts inside other boxes are drawn and baked for
 * nothing. Here each plane is worked out once: whatever another box covers is cut away, where two boxes share a plane the
 * one authored LAST owns it, and neighbouring pieces with the same look become one rectangle. No two results overlap, so
 * nothing can flicker.
 *
 * Each result is a thin box with one drawn side (the rest are `buried`), so the lightmap, the bake and MapBuilder treat it
 * like any other block. Collision, bots, sound and the minimap keep using the real blocks.
 */

/** In-plane axes per face axis, as in LM_FACES. */
const UV: [0 | 1 | 2, 0 | 1 | 2][] = [[2, 1], [0, 2], [0, 1]];
const THICK = 0.02;
/** Block coordinates are rounded to this (m), so edges that should meet do. */
export const SNAP = 1e4;
export const snap = (v: number) => Math.round(v * SNAP) / SNAP;

interface Box { b: Block; lo: [number, number, number]; hi: [number, number, number] }

const cache = new WeakMap<Block[], Block[]>();

/** The boxes that get drawn: a map's visible blocks, or its surface if it is `seamless`. */
export function drawnBlocks(map: MapDef): Block[] {
  if (!map.seamless) return map.blocks.filter((b) => !b.hidden);
  let hit = cache.get(map.blocks);
  if (!hit) cache.set(map.blocks, (hit = skin(map.blocks)));
  return hit;
}

function skin(blocks: Block[]): Block[] {
  const out: Block[] = [];
  const boxes: Box[] = [];
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const b of blocks) {
    if (b.hidden) continue;
    if (b.r) { out.push(b); continue; } // rotated boxes are drawn as they are
    const lo = b.p.map((p, a) => snap(p - b.s[a]! / 2)) as [number, number, number];
    const hi = b.p.map((p, a) => snap(p + b.s[a]! / 2)) as [number, number, number];
    boxes.push({ b, lo, hi });
    for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a]!, lo[a]!); max[a] = Math.max(max[a]!, hi[a]!); }
  }
  for (let f = 0; f < 6; f++) {
    const ax = f >> 1, plus = !(f & 1);
    const [u, v] = UV[ax]!;
    const planes = new Map<number, number[]>();
    boxes.forEach((k, i) => {
      if (((k.b.buried ?? 0) >> f) & 1) return;
      const c = plus ? k.hi[ax]! : k.lo[ax]!;
      // Never seen: the outside of the map's own outline, and undersides at or below the ground with nothing under them
      if (c === (plus ? max[ax] : min[ax]) && ax !== 1) return;
      if (f === 3 && c <= 0.01 && !boxes.some((o) => o.hi[1] < c - 0.02 && o.lo[0] < k.hi[0] && o.hi[0] > k.lo[0] && o.lo[2] < k.hi[2] && o.hi[2] > k.lo[2])) return;
      const l = planes.get(c);
      if (l) l.push(i); else planes.set(c, [i]);
    });
    for (const [c, owners] of planes) {
      const just = plus ? c + 1e-3 : c - 1e-3; // just outside the face
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const i of owners) {
        const k = boxes[i]!;
        u0 = Math.min(u0, k.lo[u]!); u1 = Math.max(u1, k.hi[u]!); v0 = Math.min(v0, k.lo[v]!); v1 = Math.max(v1, k.hi[v]!);
      }
      const covers = boxes.filter((k) => k.lo[ax]! < just && k.hi[ax]! > just && k.lo[u]! < u1 && k.hi[u]! > u0 && k.lo[v]! < v1 && k.hi[v]! > v0);
      const cuts = (a: number, lo: number, hi: number) => {
        const s = new Set<number>();
        for (const i of owners) { s.add(boxes[i]!.lo[a]!); s.add(boxes[i]!.hi[a]!); }
        for (const k of covers) { s.add(k.lo[a]!); s.add(k.hi[a]!); }
        return [...s].filter((x) => x >= lo && x <= hi).sort((p, q) => p - q);
      };
      const us = cuts(u, u0, u1), vs = cuts(v, v0, v1);
      const nu = us.length - 1, nv = vs.length - 1;
      const ui = new Map(us.map((x, i) => [x, i])), vi = new Map(vs.map((x, i) => [x, i]));
      const clamp = (m: Map<number, number>, x: number, n: number, e: number[]) => m.get(x) ?? (x < e[0]! ? 0 : n);
      const cell = new Int32Array(nu * nv); // 0 = nothing, else a look id
      const looks: Block[] = [];
      const lookId = new Map<string, number>();
      const fill = (k: Box, id: number) => {
        const a0 = clamp(ui, k.lo[u]!, nu, us), a1 = clamp(ui, k.hi[u]!, nu, us), b0 = clamp(vi, k.lo[v]!, nv, vs), b1 = clamp(vi, k.hi[v]!, nv, vs);
        for (let j = b0; j < b1; j++) for (let i = a0; i < a1; i++) cell[j * nu + i] = id;
      };
      for (const i of owners) {
        const b = boxes[i]!.b, key = `${b.surface}|${b.color}|${b.beat ?? 0}`;
        let id = lookId.get(key);
        if (!id) { looks.push(b); lookId.set(key, (id = looks.length)); }
        fill(boxes[i]!, id);
      }
      for (const k of covers) fill(k, 0);
      // Biggest rectangle first, until every piece is used
      for (;;) {
        let best = 0, bi = 0, bj = 0, bw = 0, bh = 0;
        for (let j = 0; j < nv; j++)
          for (let i = 0; i < nu; i++) {
            const id = cell[j * nu + i]!;
            if (!id || (i > 0 && cell[j * nu + i - 1] === id && j > 0 && cell[(j - 1) * nu + i] === id && cell[(j - 1) * nu + i - 1] === id)) continue;
            let w = nu;
            for (let jj = j; jj < nv; jj++) {
              let n = 0;
              while (n < w && i + n < nu && cell[jj * nu + i + n] === id) n++;
              if (!n) break;
              w = Math.min(w, n);
              const area = (us[i + w]! - us[i]!) * (vs[jj + 1]! - vs[j]!);
              if (area > best) { best = area; bi = i; bj = j; bw = w; bh = jj - j + 1; }
            }
          }
        if (!best) break;
        const src = looks[cell[bj * nu + bi]! - 1]!;
        for (let j = bj; j < bj + bh; j++) for (let i = bi; i < bi + bw; i++) cell[j * nu + i] = 0;
        const p: [number, number, number] = [0, 0, 0], s: [number, number, number] = [0, 0, 0];
        p[ax] = plus ? c - THICK / 2 : c + THICK / 2; s[ax] = THICK;
        p[u] = (us[bi]! + us[bi + bw]!) / 2; s[u] = us[bi + bw]! - us[bi]!;
        p[v] = (vs[bj]! + vs[bj + bh]!) / 2; s[v] = vs[bj + bh]! - vs[bj]!;
        const piece: Block = { p, s, surface: src.surface, color: src.color, noCollide: true, buried: 63 & ~(1 << f) };
        if (src.beat) piece.beat = src.beat;
        out.push(piece);
      }
    }
  }
  return out;
}
