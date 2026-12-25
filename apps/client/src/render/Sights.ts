import type * as THREE from 'three';
import { Facets, type Corner, type Pt } from './Facets.ts';

/**
 * The Micro Dot, built in code in the guns' style (owner, 2026-12-23: "they should look like they belong"): a low base, a big window
 * in a thin frame whose sides slope down towards you, the lamp low behind the glass. The base reaches 5 mm down round the top
 * of the slide. Millimetres; the window looks towards +Z (you), y 0 = what it sits on.
 */
const BODY = 0x22272a, LIGHT = 0x2a2f33;
/** Glass where nobody looks through it (icons, other players). */
const GLASS = 0xaab4bb;
export const MICRO_DOT_LENGTH = 0.044;

/** A cross-section from its right half (top to bottom), each point at its own depth. */
const sect = (z: (y: number) => number, half: readonly (readonly [x: number, y: number])[]): Pt[] =>
  [...half.map(([x, y]): Pt => [x, y, z(y)]), ...[...half].reverse().map(([x, y]): Pt => [-x, y, z(y)])];

/** `glass` = its window: [first corner, how many]. */
export function microDot(): { geometry: THREE.BufferGeometry; glass: [number, number] } {
  const g = new Facets(), base: Corner[] = [[-22, 0], [-22, 11], [15, 11], [22, 7], [22, 0]];
  g.slab(base, -14, 14, 1.5, BODY);
  const front = (y: number) => -21 + (y - 8) * 0.15, rear = (y: number) => 8.5 - (y - 8) * 0.5;
  const outer = [[9, 37], [15.5, 31], [15.5, 8]] as const, inner = [[7.5, 33], [12, 29], [12, 13]] as const;
  const a = sect(front, outer);
  g.skin([a, sect(rear, outer), sect(rear, inner), sect(front, inner), a], (ring) => (ring === 1 ? LIGHT : BODY), [null, null]);
  g.slab([[5, 10], [7, 13], [13, 13], [16, 10]], -4.5, 4.5, 0, LIGHT);
  g.part('glass', () => g.pane(sect((y) => -13 + (y - 13) * 0.15, [[7.6, 33.1], [12.1, 29.1], [12.1, 12.9]]), GLASS));
  const { geometry, parts } = g.geometry();
  return { geometry, glass: parts.glass! };
}
