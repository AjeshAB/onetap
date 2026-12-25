/**
 * Integer-only deterministic RNG. Uses only Math.imul / shifts / xor on 32-bit ints, so it
 * produces bit-identical results in every JS engine (browser and Node). Used for shot
 * spread and spray jitter so client prediction and the server agree exactly.
 */

/** Mix up to three integers into a 32-bit seed. */
export function hash3(a: number, b: number, c = 0): number {
  let h = 0x811c9dc5 ^ (a | 0);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h ^= b | 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= c | 0;
  h = Math.imul(h ^ (h >>> 16), 0x27d4eb2f);
  return (h ^ (h >>> 15)) >>> 0;
}

/** mulberry32: small, fast, good enough for gameplay. Returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** RNG for one shot: identical on client and server given (player id, input seq, shot # within that tick). */
export function shotRng(playerId: number, seq: number, k: number): () => number {
  return mulberry32(hash3(playerId, seq, k));
}
