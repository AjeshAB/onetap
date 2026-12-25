/**
 * Map tidiness check: props that float, sink into the ground, or stand in / against a wall.
 *   npx tsx scripts/map-audit.ts [map=saffron]
 * Props: the ground under each prop's base (visible blocks only, so a prop's own hidden collider doesn't count), and
 * how close the nearest wall is around it at knee height. Prints only what looks wrong.
 */
import { MAPS, RAPIER, createMapWorld, initPhysics } from '@blockops/shared';

await initPhysics();
const id = process.argv[2] ?? 'saffron';
const map = MAPS.find((m) => m.id === id)?.def;
if (!map) throw new Error('no map ' + id);

const visible = createMapWorld({ ...map, blocks: map.blocks.filter((b) => !b.hidden) });
visible.step();
const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
function down(w: RAPIER.World, x: number, y: number, z: number): number {
  ray.origin = { x, y: y + 0.4, z };
  ray.dir = { x: 0, y: -1, z: 0 };
  const h = w.castRay(ray, 6, true);
  return h ? y + 0.4 - h.timeOfImpact : -Infinity;
}
function side(w: RAPIER.World, x: number, y: number, z: number): number {
  let best = Infinity;
  for (let a = 0; a < 8; a++) {
    const t = (a / 8) * Math.PI * 2;
    ray.origin = { x, y, z };
    ray.dir = { x: Math.sin(t), y: 0, z: Math.cos(t) };
    const h = w.castRay(ray, 2, true);
    if (h) best = Math.min(best, h.timeOfImpact);
  }
  return best;
}

let n = 0;
for (const p of map.props ?? []) {
  const [x, y, z] = p.p;
  const g = down(visible, x, y, z);
  const s = (p.scale ?? 1);
  const issues: string[] = [];
  if (g < y - 0.08) issues.push(`floats ${(y - g).toFixed(2)} m`);
  if (g > y + 0.15) issues.push(`sunk ${(g - y).toFixed(2)} m`);
  const wall = side(visible, x, y + 0.25, z);
  const r = 0.12 * s; // rough half-size of a Kenney prop at this scale
  if (wall < r) issues.push(`in a wall (${wall.toFixed(2)} m)`);
  if (issues.length) { n++; console.log(`prop ${p.model} @ ${x}, ${y}, ${z} (x${s}): ${issues.join(', ')}`); }
}
console.log(n ? `${n} things to look at` : 'nothing floating, sunk or in a wall');
