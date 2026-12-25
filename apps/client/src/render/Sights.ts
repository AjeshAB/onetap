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

export const COMBAT_2X_LENGTH = 0.1;
/**
 * The Combat 2x (owner, 2026-12-25: a scope for the pistols too): a short, low scope on a solid foot, an eight-sided eyepiece, one
 * knob on top and one on the right. The lens shows what is behind it, the scope's own body included, so the tube is open at your end
 * and nothing in it faces you: even a 2 mm lip at the front showed up as a thin outline in the lens. The glass sits inside the
 * eyepiece, a little way in, behind a thin rim (owner: the zoom has to be inside the scope).
 */
export function combat2x(): ReturnType<typeof microDot> {
  const g = new Facets(), C = 39;
  const ring = (z: number, r: number) => sect(() => z, [67.5, 22.5, -22.5, -67.5].map((d) => [(r / Math.cos(Math.PI / 8)) * Math.cos((d * Math.PI) / 180), C + (r / Math.cos(Math.PI / 8)) * Math.sin((d * Math.PI) / 180)] as const));
  const box = (z: number) => sect(() => z, [[11, C + 18], [18, C + 11], [18, C - 11], [11, C - 18]]);
  const foot = (y: number, x: number, z0: number, z1: number): Pt[] => [[x, y, z0 + 2], [x, y, z1 - 2], [x - 2, y, z1], [2 - x, y, z1], [-x, y, z1 - 2], [-x, y, z0 + 2], [2 - x, y, z0], [x - 2, y, z0]];
  g.skin([foot(0, 13, -27, 26), foot(8, 13, -27, 26), foot(C - 17, 11, -20, 18)], BODY, [BODY, null]); // (open at the top, which is inside the tube)
  g.pair([[-14, 1], [-14, 8], [-2, 8], [-2, 1]], 12, 17, 1, LIGHT);
  g.skin([ring(-50, 14), ring(-50, 18), ring(-34, 18), ring(-27, 15), ring(30, 15), ring(34, 18), ring(50, 18), ring(50, 16), ring(41, 16)], (r) => (r === 3 ? LIGHT : BODY), [GLASS, null]);
  g.skin([box(-20), box(22)], LIGHT, [LIGHT, null]);
  g.skin([box(22), ring(22, 15)], LIGHT, [null, null]);
  g.slab([[-7, C + 16], [-7, C + 23], [8, C + 23], [8, C + 16]], -7, 7, 1.5, BODY);
  g.slab([[-7, C - 7], [-7, C + 7], [8, C + 7], [8, C - 7]], 16, 22, 1.5, BODY);
  g.part('glass', () => g.pane(ring(42, 16), GLASS));
  const { geometry, parts } = g.geometry();
  return { geometry, glass: parts.glass! };
}
