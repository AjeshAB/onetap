/**
 * Bakes the light on the bottom of water (the bright net of lines) into a short loop: `npm run bake:caustics`.
 *
 * Waves that repeat in space (a square tile) and in time (the loop) bend the sun's rays; every ray is followed to the
 * bottom and counted where it lands. The game only plays the pictures back (WaterShader.ts), so the lines merge, split and
 * flick the way they do in a pool, for the price of a texture lookup.
 * Output: apps/client/public/water/caustics.webp, FRAMES pictures of N × N in rows of COLS; white = 5 × the average light.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/client/public/water/caustics.webp');
const N = 256, FRAMES = 64, COLS = 8; // (also in WaterShader.ts)
const RAYS = 4; // per texel, each way
const BEND = Number(process.env.BEND ?? 0.03); // how far a ray lands from straight down, in tiles, for a slope of 1 RMS
const WHITE = 5;

let seed = 77;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
// Whole numbers of waves across the tile, and of beats in the loop (longer waves are slower to repeat: w ~ sqrt(k))
const waves: { kx: number; kz: number; beats: number; ph: number; a: number }[] = [];
while (waves.length < 40) {
  const k = 2.2 + 8.5 * rnd() ** 1.4, dir = rnd() * Math.PI * 2;
  const kx = Math.round(Math.cos(dir) * k), kz = Math.round(Math.sin(dir) * k), len = Math.hypot(kx, kz);
  if (len < 2) continue;
  waves.push({ kx, kz, beats: Math.max(1, Math.round(0.72 * Math.sqrt(len))), ph: rnd() * Math.PI * 2, a: (0.6 + 0.4 * rnd()) / len ** 1.9 });
}
const M = N * RAYS, TAU = Math.PI * 2;
let sum = 0;
for (const w of waves) sum += (w.a * TAU * Math.hypot(w.kx, w.kz)) ** 2 / 2;
const norm = 1 / Math.sqrt(sum);

const sheet = Buffer.alloc(N * COLS * N * Math.ceil(FRAMES / COLS));
let peak = 0;
for (let f = 0; f < FRAMES; f++) {
  const sx = new Float64Array(M * M), sz = new Float64Array(M * M);
  for (const w of waves) {
    const phase = w.ph - (TAU * w.beats * f) / FRAMES, ax = -w.a * TAU * w.kx * norm, az = -w.a * TAU * w.kz * norm;
    const cx = new Float64Array(M), dx = new Float64Array(M);
    for (let i = 0; i < M; i++) { const t = (TAU * w.kx * i) / M; cx[i] = Math.cos(t); dx[i] = Math.sin(t); }
    for (let j = 0; j < M; j++) {
      const t = (TAU * w.kz * j) / M + phase, c = Math.cos(t), s = Math.sin(t);
      for (let i = 0, k = j * M; i < M; i++, k++) { const v = dx[i]! * c + cx[i]! * s; sx[k] += ax * v; sz[k] += az * v; }
    }
  }
  const light = new Float64Array(N * N), reach = BEND * N;
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
    const k = j * M + i, x = i / RAYS - sx[k]! * reach + N * 4, z = j / RAYS - sz[k]! * reach + N * 4;
    const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, x0 = ix % N, x1 = (ix + 1) % N, z0 = (iz % N) * N, z1 = ((iz + 1) % N) * N;
    light[z0 + x0]! += (1 - fx) * (1 - fz); light[z0 + x1]! += fx * (1 - fz); light[z1 + x0]! += (1 - fx) * fz; light[z1 + x1]! += fx * fz;
  }
  // The sun is not a point: lines are never harder than about 2 cm
  const at = (x: number, z: number) => light[((z + N) % N) * N + ((x + N) % N)]!;
  const ox = (f % COLS) * N, oz = Math.floor(f / COLS) * N;
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    let v = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) v += at(x + a, z + b) * (a && b ? 0.0625 : a || b ? 0.125 : 0.25);
    v /= RAYS * RAYS;
    peak = Math.max(peak, v);
    sheet[(oz + z) * N * COLS + ox + x] = Math.min(255, Math.round((v / WHITE) * 255));
  }
}
mkdirSync(dirname(OUT), { recursive: true });
const info = await sharp(sheet, { raw: { width: N * COLS, height: N * Math.ceil(FRAMES / COLS), channels: 1 } }).webp({ quality: 72, effort: 6 }).toFile(OUT);
console.log(`caustics: ${FRAMES} × ${N}², brightest ${peak.toFixed(1)}× the average, ${(info.size / 1024).toFixed(0)} KB`);
