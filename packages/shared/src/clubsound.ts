import { acousticsSignature } from './acoustics.ts';
import type { MapDef } from './map.ts';

/**
 * How a club's music reaches every point of its map (baked by scripts/bake-music.ts, played by the client's ClubMusic).
 * A grid of points, STRIDE bytes each. For each of the two moving sources (`ClubDef.speakers` side 0 = west, 1 = east):
 *   level      how loud the music from that side is here
 *   direction  where it comes from, as heard: the speakers if you can see them, else the doorway it gets in by.
 *              Shorter than 1 = from all round
 *   cutoff     what the corners took out of it: music from round a corner is dull
 * and one level for the bass, which goes through walls and comes from nowhere in particular.
 */
export interface ClubSoundHeader {
  signature: string;
  origin: [number, number, number];
  step: [number, number, number];
  n: [number, number, number];
}
export const CLUB_SOUND_STRIDE = 11;
const LEVEL_DB = 60; // a level byte covers −60…0 dB (0 = silence)
const CUT_LO = 250, CUT_HI = 18000; // Hz

export const packLevel = (db: number) => (db <= -LEVEL_DB ? 0 : Math.round(255 * Math.min(1, 1 + db / LEVEL_DB)));
export const packCutoff = (hz: number) => Math.round((255 * Math.log(Math.max(CUT_LO, Math.min(CUT_HI, hz)) / CUT_LO)) / Math.log(CUT_HI / CUT_LO));
const LEVELS = Float32Array.from({ length: 256 }, (_, b) => (b ? 10 ** ((LEVEL_DB * (b / 255 - 1)) / 20) : 0));

/** What the music sounds like at one point. Levels are amplitudes (1 = the loudest spot), cutoffs in Hz. */
export interface ClubSoundAt {
  sides: { level: number; x: number; y: number; z: number; cutoff: number }[];
  bass: number;
}
export const clubSilence = (): ClubSoundAt => ({ sides: [0, 1].map(() => ({ level: 0, x: 0, y: 0, z: 0, cutoff: CUT_LO })), bass: 0 });

/** The bake is only good for the map (and the speakers) it was made from. */
export function clubSoundSignature(map: MapDef): string {
  let h = 7;
  for (const s of map.club?.speakers ?? []) for (const v of [...s.p, s.side, s.gain]) h = (Math.imul(h, 31) + Math.round(v * 100)) | 0;
  return `${acousticsSignature(map)}|${h >>> 0}`;
}

/**
 * The music at (x, y, z), smoothed between grid points. `clear` leaves out points on the far side of a wall; if that is
 * all of them it is ignored. Writes into `out`; no allocations.
 */
export function sampleClubSound(head: ClubSoundHeader, data: Uint8Array, x: number, y: number, z: number, out: ClubSoundAt, clear?: (x: number, y: number, z: number) => boolean): ClubSoundAt {
  const { origin: o, step: s, n } = head;
  const fx = Math.max(0, Math.min(n[0] - 1.001, (x - o[0]) / s[0]));
  const fy = Math.max(0, Math.min(n[1] - 1.001, (y - o[1]) / s[1]));
  const fz = Math.max(0, Math.min(n[2] - 1.001, (z - o[2]) / s[2]));
  const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
  for (let pass = clear ? 0 : 1; pass < 2; pass++) {
    let sum = 0;
    out.bass = 0;
    for (const d of out.sides) d.level = d.x = d.y = d.z = d.cutoff = 0;
    for (let c = 0; c < 8; c++) {
      const a = ix + (c & 1), b = iy + ((c >> 1) & 1), e = iz + (c >> 2);
      const w = (c & 1 ? fx - ix : 1 - fx + ix) * (c & 2 ? fy - iy : 1 - fy + iy) * (c & 4 ? fz - iz : 1 - fz + iz);
      if (w < 0.004 || (!pass && !clear!(o[0] + a * s[0], o[1] + b * s[1], o[2] + e * s[2]))) continue;
      let k = ((b * n[2] + e) * n[0] + a) * CLUB_SOUND_STRIDE;
      sum += w;
      for (const d of out.sides) {
        const l = LEVELS[data[k]!]! * w;
        d.level += l;
        d.x += (data[k + 1]! / 127.5 - 1) * l; d.y += (data[k + 2]! / 127.5 - 1) * l; d.z += (data[k + 3]! / 127.5 - 1) * l;
        d.cutoff += data[k + 4]! * w;
        k += 5;
      }
      out.bass += LEVELS[data[k]!]! * w;
    }
    if (sum < 0.05) continue;
    out.bass /= sum;
    for (const d of out.sides) {
      const l = d.level || 1;
      d.x /= l; d.y /= l; d.z /= l;
      d.level /= sum;
      d.cutoff = CUT_LO * (CUT_HI / CUT_LO) ** (d.cutoff / sum / 255);
    }
    break;
  }
  return out;
}
