/**
 * Finds what shows as flicker, clipping or gaps on a map built from blocks. Run it after every layout edit.
 *   npx tsx scripts/map-seams.ts afterhours
 *
 * 1. Flicker (z-fighting): two drawn faces that look the same way, in the same plane (within 6 mm), over the same spot,
 *    where neither is buried in another block.
 * 2. Slits: gaps between two blocks narrower than 15 cm and deeper than 10 cm that you could look into from somewhere
 *    you can be.
 * 3. Leaks: a way for the eye to get from the rooms and streets into the inside of the building or out of the map. The
 *    open sky is not a leak: SKY closes the outdoor areas with an imaginary lid first.
 * Exact, not sampled: it works on the grid made by every block's edges. Rotated blocks are skipped.
 */
import { drawnBlocks, mapAt, mapById, type Block } from '@blockops/shared';

type Box = [x0: number, x1: number, y0: number, y1: number, z0: number, z1: number];
/** Imaginary lids over the outdoor areas (and the open side of a terrace). */
const SKY: Record<string, Box[]> = {
  afterhours: [
    [-39, 31, 5.5, 5.6, -27.3, -21.2], [-39, 31, 5.5, 5.6, 21.2, 27.3], [-39, -27.8, 5.5, 5.6, -21.4, 21.4], [-39, 31, 4.7, 5.6, -27.3, -27.2], [-39, 31, 4.7, 5.6, 27.2, 27.3],
    [-38.1, -38, -1.4, 5.6, -27.3, 27.3],
  ],
};
/** Places the leak search starts from. */
const INSIDE: Record<string, [number, number, number][]> = { afterhours: [[0, 1.5, -32.5]] };

const id = process.argv[2] ?? 'afterhours';
const map = mapAt(mapById(id).def, null);
const drawn = drawnBlocks(map).filter((b) => !b.r);
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const box = (b: Block): Box => [r4(b.p[0] - b.s[0] / 2), r4(b.p[0] + b.s[0] / 2), r4(b.p[1] - b.s[1] / 2), r4(b.p[1] + b.s[1] / 2), r4(b.p[2] - b.s[2] / 2), r4(b.p[2] + b.s[2] / 2)];
const boxes = drawn.map(box);
const at = (b: Box) => `x ${b[0]}..${b[1]}  y ${b[2]}..${b[3]}  z ${b[4]}..${b[5]}`;
const tint = (b: Block) => `${b.surface} #${b.color.toString(16).padStart(6, '0')}`;
let bad = 0;

// ── 1. Flicker ──
{
  type Face = { i: number; ax: number; sgn: number; c: number; u0: number; u1: number; v0: number; v1: number };
  const faces: Face[] = [];
  boxes.forEach((b, i) => {
    for (let f = 0; f < 6; f++) {
      if (((drawn[i]!.buried ?? 0) >> f) & 1) continue;
      const ax = f >> 1, sgn = f & 1 ? -1 : 1, u = ax === 0 ? 1 : 0, v = ax === 2 ? 1 : 2;
      faces.push({ i, ax, sgn, c: b[ax * 2 + (sgn > 0 ? 1 : 0)]!, u0: b[u * 2]!, u1: b[u * 2 + 1]!, v0: b[v * 2]!, v1: b[v * 2 + 1]! });
    }
  });
  const list: string[] = [];
  for (let a = 0; a < faces.length; a++)
    for (let b = a + 1; b < faces.length; b++) {
      const A = faces[a]!, B = faces[b]!;
      if (A.ax !== B.ax || A.sgn !== B.sgn || Math.abs(A.c - B.c) > 0.006 || A.i === B.i) continue;
      const u0 = Math.max(A.u0, B.u0), u1 = Math.min(A.u1, B.u1), v0 = Math.max(A.v0, B.v0), v1 = Math.min(A.v1, B.v1);
      if (u1 - u0 < 1e-3 || v1 - v0 < 1e-3) continue;
      // The part of the overlap that no block covers
      const out = Math.max(A.c * A.sgn, B.c * B.sgn) * A.sgn + A.sgn * 1e-3;
      const u = A.ax === 0 ? 1 : 0, v = A.ax === 2 ? 1 : 2;
      const cover = boxes.filter((k) => k[A.ax * 2]! < out && k[A.ax * 2 + 1]! > out && k[u * 2]! < u1 && k[u * 2 + 1]! > u0 && k[v * 2]! < v1 && k[v * 2 + 1]! > v0);
      const us = [...new Set([u0, u1, ...cover.flatMap((k) => [k[u * 2]!, k[u * 2 + 1]!])])].filter((x) => x >= u0 && x <= u1).sort((p, q) => p - q);
      const vs = [...new Set([v0, v1, ...cover.flatMap((k) => [k[v * 2]!, k[v * 2 + 1]!])])].filter((x) => x >= v0 && x <= v1).sort((p, q) => p - q);
      let area = 0;
      for (let i = 0; i + 1 < us.length; i++)
        for (let j = 0; j + 1 < vs.length; j++) {
          const mu = (us[i]! + us[i + 1]!) / 2, mv = (vs[j]! + vs[j + 1]!) / 2;
          if (!cover.some((k) => k[u * 2]! < mu && k[u * 2 + 1]! > mu && k[v * 2]! < mv && k[v * 2 + 1]! > mv)) area += (us[i + 1]! - us[i]!) * (vs[j + 1]! - vs[j]!);
        }
      if (area < 1e-3) continue;
      list.push(`  ${area.toFixed(2)} m² on ${'xyz'[A.ax]} ${A.c}, ${'xyz'[u]} ${u0}..${u1}, ${'xyz'[v]} ${v0}..${v1}: ${tint(drawn[A.i]!)} with ${tint(drawn[B.i]!)}`);
    }
  console.log(`Flicker: ${list.length} pairs of faces in the same place`);
  for (const l of list.slice(0, 60)) console.log(l);
  bad += list.length;
}

// ── The grid made by every edge ──
const lids = SKY[id] ?? [];
// (Small dressing, like a locker's door or a case's edges, is left out here: it closes nothing, and its edges would make
// the grid far too fine.)
const shell = drawnBlocks({ ...map, blocks: map.blocks.filter((b) => !b.noCollide || Math.max(...b.s) >= 1.7) }).filter((b) => !b.r).map(box);
const solid = [...shell, ...lids, ...map.blocks.filter((b) => b.glass).map(box)]; // (a window is closed by its glass)
const edges = [0, 1, 2].map((a) => {
  const s = [...new Set(solid.flatMap((b) => [b[a * 2]!, b[a * 2 + 1]!]))].sort((p, q) => p - q);
  return [s[0]! - 5, ...s, s[s.length - 1]! + 5];
});
const [X, Y, Z] = edges as [number[], number[], number[]];
const nx = X.length - 1, ny = Y.length - 1, nz = Z.length - 1;
const cell = (i: number, j: number, k: number) => (j * nz + k) * nx + i;
const full = new Uint8Array(nx * ny * nz);
const idx = edges.map((e) => new Map(e.map((v, i) => [v, i])));
for (const b of solid)
  for (let j = idx[1]!.get(b[2])!; j < idx[1]!.get(b[3])!; j++)
    for (let k = idx[2]!.get(b[4])!; k < idx[2]!.get(b[5])!; k++)
      for (let i = idx[0]!.get(b[0])!; i < idx[0]!.get(b[1])!; i++) full[cell(i, j, k)] = 1;

// ── 3. Leaks: flood from the start points; reaching the grid's edge means the envelope is open somewhere ──
const seen = new Uint8Array(full.length);
if (INSIDE[id]) {
  const find = (e: number[], v: number) => e.findIndex((x, i) => x <= v && (e[i + 1] ?? Infinity) > v);
  const from = new Int32Array(full.length).fill(-1);
  const q: number[] = [];
  for (const p of INSIDE[id]!) { const c = cell(find(X, p[0]), find(Y, p[1]), find(Z, p[2])); seen[c] = 1; q.push(c); }
  let out = -1;
  for (let h = 0; h < q.length && out < 0; h++) {
    const c = q[h]!, i = c % nx, k = Math.floor(c / nx) % nz, j = Math.floor(c / nx / nz);
    for (const [di, dj, dk] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
      const a = i + di, b = j + dj, d = k + dk;
      if (a < 0 || b < 0 || d < 0 || a >= nx || b >= ny || d >= nz) { out = c; break; }
      const m = cell(a, b, d);
      if (full[m] || seen[m]) continue;
      seen[m] = 1; from[m] = c; q.push(m);
    }
  }
  if (out < 0) console.log('Leaks: none, every room and street is closed');
  else {
    bad++;
    const path: number[] = [];
    for (let c = out; c >= 0; c = from[c]!) path.push(c);
    const size = (c: number): Box => { const i = c % nx, k = Math.floor(c / nx) % nz, j = Math.floor(c / nx / nz); return [X[i]!, X[i + 1]!, Y[j]!, Y[j + 1]!, Z[k]!, Z[k + 1]!]; };
    console.log(`Leaks: there is a way out. The last ${Math.min(14, path.length)} steps of it:`);
    for (const c of path.slice(0, 14).reverse()) console.log(`  ${at(size(c))}`);
  }
} else seen.fill(1);

// ── 2. Slits ──
{
  const list = new Map<string, number>();
  const dims = [nx, ny, nz];
  for (let j = 1; j < ny - 1; j++)
    for (let k = 1; k < nz - 1; k++)
      for (let i = 1; i < nx - 1; i++) {
        if (full[cell(i, j, k)] || !seen[cell(i, j, k)]) continue;
        const pos = [i, j, k];
        for (let a = 0; a < 3; a++) {
          // Only from the slit's first cell along this axis
          const step = (n: number) => cell(a === 0 ? n : i, a === 1 ? n : j, a === 2 ? n : k);
          if (!full[step(pos[a]! - 1)]) continue;
          let n = pos[a]!;
          while (n < dims[a]! - 1 && !full[step(n)]) n++;
          if (!full[step(n)]) continue;
          const w = edges[a]![n]! - edges[a]![pos[a]!]!;
          if (w > 0.15) continue;
          const o = [0, 1, 2].filter((v) => v !== a);
          // A groove 10 cm deep or less is a detail, not a gap: how far do both of its sides go on, along each other axis?
          const goes = (v: number) => {
            let len = 0;
            for (const dir of [1, -1])
              for (let t = dir > 0 ? pos[v]! : pos[v]! - 1; t >= 0 && t < dims[v]!; t += dir) {
                const c = [...pos], d = [...pos], e = [...pos];
                c[v] = d[v] = e[v] = t; d[a] = pos[a]! - 1; e[a] = n;
                if (full[cell(c[0]!, c[1]!, c[2]!)] || !full[cell(d[0]!, d[1]!, d[2]!)] || !full[cell(e[0]!, e[1]!, e[2]!)]) break;
                len += edges[v]![t + 1]! - edges[v]![t]!;
              }
            return len;
          };
          if (Math.min(goes(o[0]!), goes(o[1]!)) <= 0.1) continue;
          const area = o.reduce((s, v) => s * (edges[v]![pos[v]! + 1]! - edges[v]![pos[v]!]!), 1);
          const key = `${(w * 100).toFixed(1)} cm between ${'xyz'[a]} ${edges[a]![pos[a]!]} and ${edges[a]![n]}`;
          list.set(key, (list.get(key) ?? 0) + area);
        }
      }
  const rows = [...list].filter(([, m]) => m > 1e-4).sort((a, b) => b[1] - a[1]);
  console.log(`Slits: ${rows.length}`);
  for (const [k, m] of rows.slice(0, 40)) console.log(`  ${k}, ${m.toFixed(2)} m²`);
  bad += rows.length;
}
console.log(bad ? `\n${bad} problem(s)` : '\nPASS');
process.exit(bad ? 1 : 0);
