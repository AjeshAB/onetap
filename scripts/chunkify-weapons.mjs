#!/usr/bin/env node
/**
 * Bakes a chunkier, toy-like look into weapon GLBs (no runtime cost):
 *   1. widen:  scale the gun's thickness axis (side-to-side) by a factor
 *   3. rearGlass (optional, after 1–2): reshape a scope's rear glass into a bigger window on the eyepiece face (owner:
 *      the models' window is tiny; the lens shader shows the zoomed view through it while aiming in). Gun space at the
 *      in-game `length` (barrel −Z, up +Y, centred — WeaponCatalog's space): centre x/y, half width/height, z.
 *   2. fatten: push every vertex outward along its smoothed normal by `fatten × gun length`
 *              (like Blender's Shrink/Fatten), so thin parts — barrel, sights, stock —
 *              get proportionally much thicker while big parts barely change.
 * Vertices are welded by position across all primitives first, so the mesh never cracks.
 *
 * Sources (untouched originals): assets-src/weapons/quaternius/*.glb
 * Output (served to the game):   apps/client/public/models/weapons/quaternius/*.glb
 *
 * Usage: node scripts/chunkify-weapons.mjs            (all models in CONFIG)
 *        node scripts/chunkify-weapons.mjs sniper-c
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'assets-src/weapons/quaternius');
const OUT = join(ROOT, 'apps/client/public/models/weapons/quaternius');

/** Per-model settings. widen = thickness scale, fatten = outward offset as a fraction of gun length. */
const DEFAULT = { widen: 1.35, fatten: 0.008 };
/** Short guns need a bigger relative offset to read as chunky as the rifles. */
const SHORT = { widen: 1.35, fatten: 0.014 };
/** Pistols: no extra width, only slightly rounded/chunked edges. */
const PISTOL = { widen: 1.0, fatten: 0.006 };
/** Scope lenses ship near-black; give them a readable glassy blue (linear RGB). */
const GLASS_COLOR = [0.18, 0.42, 0.75, 1];

// Owner tuning 2026-12-12: pistols: no widening (never thinner than the original).
const CONFIG = {
  // Longbow + Sparrow: rear scope glass on the eyepiece face, 60% of its size (owner 2026-12-13: the models' own window
  // is too tiny, 85% looked weird; see rearGlass). The lens shader only draws the oval inside this rectangle.
  'sniper-c': { ...DEFAULT, length: 1.0, rearGlass: { cx: -0.0155, cy: 0.0625, hw: 0.0171, hh: 0.0141, z: 0.2295 } },
  // Sparrow (Scout, owner 2026-12-13): light grey stock like the real Scout, so nobody mistakes it for the green Longbow
  // (AWP) one-shot rifle. Linear RGBA; the other parts keep their dark metal.
  'sniper-d': { ...DEFAULT, recolor: { Green: [0.16, 0.165, 0.17, 1] }, length: 0.95, rearGlass: { cx: -0.013, cy: 0.0755, hw: 0.0162, hh: 0.0132, z: 0.2355 } },
  'pistol-a': PISTOL, 'pistol-b': PISTOL, 'pistol-d': PISTOL,
  'revolver-c': SHORT,
};

function readGlb(buf) {
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binHeader = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binHeader);
  const bin = Buffer.from(buf.subarray(binHeader + 8, binHeader + 8 + binLen));
  return { json, bin };
}

function writeGlb(json, bin) {
  let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  const binPad = (4 - (bin.length % 4)) % 4;
  const binBuf = Buffer.concat([bin, Buffer.alloc(binPad, 0)]);
  const total = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jh = Buffer.alloc(8);
  jh.writeUInt32LE(jsonBuf.length, 0);
  jh.writeUInt32LE(0x4e4f534a, 4); // 'JSON'
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(binBuf.length, 0);
  bh.writeUInt32LE(0x004e4942, 4); // 'BIN\0'
  return Buffer.concat([header, jh, jsonBuf, bh, binBuf]);
}

/** Float32 VEC3 view into the BIN chunk for an accessor (handles byteStride). */
function vec3View(json, bin, accessorIndex) {
  const acc = json.accessors[accessorIndex];
  if (acc.componentType !== 5126 || acc.type !== 'VEC3') throw new Error('expected float VEC3');
  const bv = json.bufferViews[acc.bufferView];
  const stride = bv.byteStride ?? 12;
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  return {
    acc,
    count: acc.count,
    get: (i, c) => bin.readFloatLE(base + i * stride + c * 4),
    set: (i, c, v) => bin.writeFloatLE(v, base + i * stride + c * 4),
  };
}

/**
 * Turn the rear half of the Glass material (the eyepiece pane) into a rectangle of the given size on the given plane,
 * in gun space (WeaponModels.bake: mesh node rotated −90° about X → world (x, z, −y)·s; barrel = world +X → gun −Z;
 * centred; scaled so the length is `length` m). Each vertex keeps its corner (sign around the centre).
 */
function reshapeRearGlass(json, prims, P, length, g) {
  const node = json.nodes.find((n) => n.mesh !== undefined);
  const s = node.scale?.[0] ?? 1;
  const raw = (x, y, z) => [-y * s, z * s, -x * s];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const v of P) for (let i = 0; i < v.count; i++) raw(v.get(i, 0), v.get(i, 1), v.get(i, 2)).forEach((q, c) => { lo[c] = Math.min(lo[c], q); hi[c] = Math.max(hi[c], q); });
  const k = length / (hi[2] - lo[2]);
  const mid = lo.map((l, c) => (l + hi[c]) / 2);
  const toGun = (v, i) => raw(v.get(i, 0), v.get(i, 1), v.get(i, 2)).map((q, c) => (q - mid[c]) * k);
  const toLocal = (gx, gy, gz) => { const r = [gx / k + mid[0], gy / k + mid[1], gz / k + mid[2]]; return [-r[2] / s, -r[0] / s, r[1] / s]; };
  let moved = 0;
  prims.forEach((p, pi) => {
    if (!/glass/i.test(json.materials[p.material]?.name ?? '')) return;
    const v = P[pi];
    const zs = [];
    for (let i = 0; i < v.count; i++) zs.push(toGun(v, i)[2]);
    const zmid = (Math.min(...zs) + Math.max(...zs)) / 2;
    for (let i = 0; i < v.count; i++) {
      const [gx, gy, gz] = toGun(v, i);
      if (gz <= zmid) continue; // front (objective) glass stays
      const l = toLocal(g.cx + Math.sign(gx - g.cx) * g.hw, g.cy + Math.sign(gy - g.cy) * g.hh, g.z);
      for (let c = 0; c < 3; c++) v.set(i, c, l[c]);
      moved++;
    }
    const nmin = [Infinity, Infinity, Infinity], nmax = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < v.count; i++) for (let c = 0; c < 3; c++) { nmin[c] = Math.min(nmin[c], v.get(i, c)); nmax[c] = Math.max(nmax[c], v.get(i, c)); }
    v.acc.min = nmin;
    v.acc.max = nmax;
  });
  console.log(`  rear glass: ${moved} vertices → ${(g.hw * 200).toFixed(1)} × ${(g.hh * 200).toFixed(1)} cm window`);
}

function chunkify(name, { widen, fatten, recolor, length, rearGlass }) {
  const { json, bin } = readGlb(readFileSync(join(SRC, name + '.glb')));
  const prims = json.meshes.flatMap((m) => m.primitives);
  const P = prims.map((p) => vec3View(json, bin, p.attributes.POSITION));
  const N = prims.map((p) => (p.attributes.NORMAL !== undefined ? vec3View(json, bin, p.attributes.NORMAL) : null));

  // Mesh-local bounds → length axis (longest) and thickness axis (shortest).
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const v of P) for (let i = 0; i < v.count; i++) for (let c = 0; c < 3; c++) {
    const x = v.get(i, c);
    min[c] = Math.min(min[c], x);
    max[c] = Math.max(max[c], x);
  }
  const size = max.map((m, c) => m - min[c]);
  const lengthAxis = size.indexOf(Math.max(...size));
  const thinAxis = size.indexOf(Math.min(...size));
  const centre = (min[thinAxis] + max[thinAxis]) / 2;
  const offset = fatten * size[lengthAxis];

  // 1) widen along the thickness axis (positions + normals).
  for (let p = 0; p < P.length; p++) {
    const v = P[p], n = N[p];
    for (let i = 0; i < v.count; i++) {
      v.set(i, thinAxis, centre + (v.get(i, thinAxis) - centre) * widen);
      if (n) {
        const nn = [n.get(i, 0), n.get(i, 1), n.get(i, 2)];
        nn[thinAxis] /= widen;
        const l = Math.hypot(...nn) || 1;
        for (let c = 0; c < 3; c++) n.set(i, c, nn[c] / l);
      }
    }
  }

  // 2) fatten: weld by position (across primitives), average normals, push outward.
  const q = (x) => Math.round(x / (size[lengthAxis] * 1e-5));
  const key = (v, i) => `${q(v.get(i, 0))},${q(v.get(i, 1))},${q(v.get(i, 2))}`;
  const sum = new Map();
  for (let p = 0; p < P.length; p++) {
    const v = P[p], n = N[p];
    if (!n) continue;
    for (let i = 0; i < v.count; i++) {
      const k = key(v, i);
      const s = sum.get(k) ?? [0, 0, 0];
      s[0] += n.get(i, 0); s[1] += n.get(i, 1); s[2] += n.get(i, 2);
      sum.set(k, s);
    }
  }
  const moves = P.map((v) => {
    const m = new Float32Array(v.count * 3);
    for (let i = 0; i < v.count; i++) {
      const s = sum.get(key(v, i));
      if (!s) continue;
      const l = Math.hypot(...s) || 1;
      for (let c = 0; c < 3; c++) m[i * 3 + c] = (s[c] / l) * offset;
    }
    return m;
  });
  for (let p = 0; p < P.length; p++) {
    const v = P[p];
    const nmin = [Infinity, Infinity, Infinity], nmax = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < v.count; i++) for (let c = 0; c < 3; c++) {
      const x = v.get(i, c) + moves[p][i * 3 + c];
      v.set(i, c, x);
      nmin[c] = Math.min(nmin[c], x);
      nmax[c] = Math.max(nmax[c], x);
    }
    v.acc.min = nmin;
    v.acc.max = nmax;
  }

  if (rearGlass) reshapeRearGlass(json, prims, P, length, rearGlass);

  // Per-model recolours (exact material names).
  for (const m of json.materials ?? []) {
    const c = recolor?.[m.name];
    if (c) m.pbrMetallicRoughness = { ...(m.pbrMetallicRoughness ?? {}), baseColorFactor: [...c] };
  }

  // Recolour scope glass so scopes read as scopes.
  for (const m of json.materials ?? []) {
    if (/glass/i.test(m.name ?? '')) {
      m.pbrMetallicRoughness = { ...(m.pbrMetallicRoughness ?? {}), baseColorFactor: GLASS_COLOR };
    }
  }

  json.asset.extras = { ...(json.asset.extras ?? {}), blockops: { chunkified: { widen, fatten } } };
  writeFileSync(join(OUT, name + '.glb'), writeGlb(json, bin));
  const thinBefore = size[thinAxis], thinAfter = thinBefore * widen + offset * 2;
  console.log(`${name}: thickness ${(thinBefore / size[lengthAxis] * 100).toFixed(1)}% → ${(thinAfter / size[lengthAxis] * 100).toFixed(1)}% of length`);
}

const only = process.argv[2];
for (const [name, cfg] of Object.entries(CONFIG)) if (!only || only === name) chunkify(name, cfg);
