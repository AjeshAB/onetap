/**
 * /fly soak (headless, shared physics): fly a body around each map with random inputs (moving, rising, sinking,
 * sprinting, hugging walls) and report every time flight ends, with what was under the player at that moment.
 * Flight should only end by touching real ground (or a deliberate double tap, which this never does).
 *   npx tsx scripts/fly-soak.ts [ticks=60000]
 */
import { MAPS, PlayerBody, PLAYER_BODY_FILTER, RAPIER, TICK_DT, createMapWorld, initPhysics, type MoveInput } from '@blockops/shared';

const ticks = Number(process.argv[2] ?? 60000);
await initPhysics();
let rng = 12345;
const rand = () => ((rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

for (const { id, def } of MAPS) {
  const world = createMapWorld(def);
  const body = new PlayerBody(world);
  body.canFly = true;
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  /** Distance from the feet straight down to something solid (centre ray). */
  // Nearest floor under the centre or anywhere within 0.16 m of it (where a landing contact may be).
  const floorBelow = () => {
    let best = Infinity;
    for (const [dx, dz] of [[0, 0], [0.16, 0], [-0.16, 0], [0, 0.16], [0, -0.16], [0.11, 0.11], [-0.11, 0.11], [0.11, -0.11], [-0.11, -0.11]]) {
      ray.origin = { x: body.feet.x + dx!, y: body.feet.y + 0.05, z: body.feet.z + dz! };
      const hit = world.castRay(ray, 50, true, undefined, PLAYER_BODY_FILTER, body.collider);
      if (hit) best = Math.min(best, hit.timeOfImpact - 0.05);
    }
    return best;
  };
  const sp = def.spawns[0]!;
  body.teleport(...sp.p);
  const inp: MoveInput = { forward: 0, right: 0, jump: false, crouch: false, sprint: false, ads: false, yaw: 0 };
  let ends = 0, odd = 0;
  const kinds = new Map<string, number>();
  for (let t = 0; t < ticks; t++) {
    if (t % 40 === 0) {
      inp.forward = rand() < 0.7 ? 1 : rand() < 0.5 ? -1 : 0;
      inp.right = rand() < 0.3 ? (rand() < 0.5 ? 1 : -1) : 0;
      inp.yaw = rand() * Math.PI * 2;
      inp.sprint = rand() < 0.4;
      const r = rand();
      inp.jump = r < 0.3;
      inp.crouch = r > 0.75;
    }
    if (!body.move.flying) {
      // take off again from wherever we are: straight back into flight, a little up
      body.move.flying = true;
      body.move.vel.y = 3;
    }
    const before = { y: body.feet.y, vy: body.move.vel.y, vh: Math.hypot(body.move.vel.x, body.move.vel.z) };
    body.tick(inp, false, TICK_DT);
    if (!body.move.flying) {
      ends++;
      const below = floorBelow();
      const kind = below > 0.15 ? 'NO FLOOR UNDER YOU' : inp.crouch ? 'sank onto the ground' : before.vy < -0.5 ? 'fell onto the ground' : 'drifted onto the ground';
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
      if (below > 0.15 && odd++ < 12) {
        console.log(`  ${id} t${t}: ended at ${body.feet.x.toFixed(2)}, ${body.feet.y.toFixed(2)}, ${body.feet.z.toFixed(2)}  floor ${below.toFixed(2)} m below  vy ${before.vy.toFixed(2)} vh ${before.vh.toFixed(1)}  crouch ${inp.crouch} jump ${inp.jump}`);
      }
    }
    if (body.feet.y < -20 || body.feet.y > 60) body.teleport(...sp.p);
  }
  console.log(`${id}: flight ended ${ends}x in ${ticks} ticks:`, Object.fromEntries(kinds));
}
