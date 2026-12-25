import { mapById } from '@blockops/shared';

/**
 * Which version of a map a replay was made on: a fingerprint of what you can stand on or hide behind. A game update that
 * leaves the map alone leaves this alone, so its replays still fit; a crate moved half a metre changes it. Nobody has to
 * remember to count anything up. Looks (colours, props, light) are not in it: they may change under a replay.
 */
const known = new Map<string, string>();

export function mapVersion(id: string): string {
  let v = known.get(id);
  if (v) return v;
  const { def } = mapById(id);
  // Added up, not chained: the order the blocks are written in means nothing
  let a = 0, b = 0;
  const add = (...n: number[]) => {
    const h = hash(n);
    a = (a + h) >>> 0;
    b = (b + Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)) >>> 0;
  };
  for (const { p, s, r, noCollide } of def.blocks) if (!noCollide) add(...p, ...s, ...(r ?? []));
  known.set(id, (v = `${id}-${a.toString(36)}${b.toString(36)}`));
  return v;
}

/** FNV-1a over the numbers, to the millimetre. */
function hash(n: number[]): number {
  let h = 0x811c9dc5;
  for (const v of n) {
    const k = Math.round(v * 1000);
    for (let s = 0; s < 32; s += 8) h = Math.imul(h ^ ((k >> s) & 255), 0x01000193);
  }
  return h >>> 0;
}
