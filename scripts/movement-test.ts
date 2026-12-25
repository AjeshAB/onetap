/**
 * Movement test (headless, shared physics; ADR-0002): low ledges must never get in a player's way.
 *
 *   npx tsx scripts/movement-test.ts
 *
 * The yardstick is the same walk on a flat floor: stairs and low blocks may lift you, never slow you or push you aside.
 *   1. stairs between walls and open ones, up and down, every 5° from -80 to 80, W / W+A / W+D / strafing / backwards
 *   2. the same with jumping
 *   3. a "slab garden": 1 m tiles of random heights up to MAX_STEP, crossed in random directions
 *   4. which ledges can be walked onto and jumped onto
 *   5. random walks on every map: never inside a block, never through the floor
 *   6. the client's replay of inputs lands on exactly the server's numbers
 * Exits with 1 if anything fails. Run it after touching PlayerBody.ts, Solids.ts or movement.ts.
 */
import { MAPS, MAX_STEP, PLAYER, PLAYER_BODY_FILTER, PlayerBody, RAPIER, TICK_DT, createMapWorld, initPhysics, type Block, type MapDef, type MoveInput } from '@blockops/shared';

await initPhysics();
let rng = 12345;
const rand = () => ((rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
const RAD = Math.PI / 180;

let failed = 0;
const check = (ok: boolean, text: string) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
  if (!ok) failed++;
};
const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Block => ({
  p: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], s: [x1 - x0, y1 - y0, z1 - z0], surface: 'flat', color: 0,
});
const bodyIn = (blocks: Block[]) => new PlayerBody(createMapWorld({ blocks } as MapDef));
const input = (o: Partial<MoveInput>): MoveInput => ({ forward: 0, right: 0, jump: false, crouch: false, sprint: false, ads: false, yaw: 0, ...o });

/** Walk two bodies with the same inputs; how much of the second one's distance the first covers, and its stalled ticks. */
function race(a: PlayerBody, flat: PlayerBody, inp: MoveInput, ticks: number, jumpEvery: number, done: (b: PlayerBody) => boolean) {
  let da = 0, df = 0, stalled = 0;
  for (let t = 0; t < ticks; t++) {
    const ax = a.feet.x, az = a.feet.z, fx = flat.feet.x, fz = flat.feet.z;
    const jump = jumpEvery > 0 && t % jumpEvery === 5;
    a.tick({ ...inp }, jump, TICK_DT);
    flat.tick({ ...inp }, jump, TICK_DT);
    const ma = Math.hypot(a.feet.x - ax, a.feet.z - az), mf = Math.hypot(flat.feet.x - fx, flat.feet.z - fz);
    da += ma;
    df += mf;
    if (ma < mf * 0.5) stalled++;
    if (done(a) || done(flat)) break;
  }
  return { ratio: df > 0.05 ? da / df : 1, stalled };
}

// ── 1 + 2. Stairs: ten 0.4 m steps, 0.5 m deep, 3 m wide, climbing towards -z
const RISE = 0.4, RUN = 0.5, N = 10, HALF = 1.5, TOP = RISE * N, END = -RUN * N;
const ground = box(-30, 30, -1, 0, -30, 30);
const steps = [box(-HALF, HALF, 0, TOP, END - 6, END)];
for (let k = 1; k <= N; k++) steps.push(box(-HALF, HALF, 0, RISE * k, -RUN * k, -RUN * (k - 1)));
const walls = [box(-HALF - 1, -HALF, 0, 9, -12, 0), box(HALF, HALF + 1, 0, 9, -12, 0)];
const KEYS = [[1, 0], [1, 1], [1, -1], [0, 1], [-1, 0]] as const;
for (const walled of [true, false]) for (const jumpEvery of walled ? [0, 9, 16, 23] : [0]) for (const up of [true, false]) {
  const stairs = bodyIn([ground, ...steps, ...(walled ? walls : [])]), flat = bodyIn([ground, ...(walled ? walls : [])]);
  let runs = 0, held = 0, worst = 1;
  for (const [forward, right] of KEYS) for (const pace of ['walk', 'sprint', 'crouch']) for (let head = -80; head <= 80; head += 5) for (const x of [-1, 0, 0.7]) {
    if (jumpEvery && (pace === 'crouch' || Math.abs(head) > 60)) continue;
    const z = up ? 0.6 : END - 0.6;
    stairs.teleport(x, up ? 0.02 : TOP + 0.02, z);
    flat.teleport(x, 0.02, z);
    const yaw = ((up ? 0 : 180) + head) * RAD + Math.atan2(right, forward); // whatever the keys, travel along `head`
    const r = race(stairs, flat, input({ forward, right, yaw, sprint: pace === 'sprint', crouch: pace === 'crouch' }), 240, jumpEvery,
      (b) => Math.abs(b.feet.x) > HALF + 0.1 || b.feet.z > 0.9 || b.feet.z < END - 0.9);
    runs++;
    worst = Math.min(worst, r.ratio);
    if (r.ratio < (jumpEvery ? 0.85 : 0.98) || r.stalled > 2) held++;
  }
  check(held === 0, `stairs ${up ? 'up' : 'down'}, ${walled ? 'between walls' : 'open'}${jumpEvery ? `, jumping every ${jumpEvery} ticks` : ''}: ${held} of ${runs} runs held up (slowest ${(worst * 100).toFixed(0)}% of the flat distance)`);
}

// ── 3. Slab garden
{
  const tiles = [ground];
  for (let i = -20; i < 20; i++) for (let j = -20; j < 20; j++) {
    const h = pick([0, 0, 0.1, 0.25, 0.4, 0.5, MAX_STEP]);
    if (h) tiles.push(box(i, i + 1, 0, h, j, j + 1));
  }
  const garden = bodyIn(tiles), flat = bodyIn([ground]);
  let stalled = 0, worst = 1;
  for (let run = 0; run < 400; run++) {
    const x = (rand() - 0.5) * 20, z = (rand() - 0.5) * 20;
    garden.teleport(x, MAX_STEP + 0.05, z);
    flat.teleport(x, 0.02, z);
    for (let t = 0; t < 25; t++) {
      garden.tick(input({}), false, TICK_DT);
      flat.tick(input({}), false, TICK_DT);
    }
    const [forward, right] = pick(KEYS);
    const r = race(garden, flat, input({ forward, right, yaw: rand() * 6.283, sprint: rand() < 0.5 }), 60, 0, () => false);
    stalled += r.stalled;
    worst = Math.min(worst, r.ratio);
  }
  check(stalled === 0 && worst > 0.999, `slab garden: ${stalled} stalled ticks in 400 runs, slowest ${(worst * 100).toFixed(1)}% of the flat distance`);
}

// ── 4. Ledge heights
{
  const reach = (h: number, jumpAt: number, head: number, sprint: boolean) => {
    const b = bodyIn([ground, box(-8, 8, 0, h, -6, -2)]);
    b.teleport(0, 0.02, 0.8);
    let jumped = false;
    for (let t = 0; t < 90; t++) {
      const jump: boolean = jumpAt > 0 && !jumped && b.move.grounded && b.feet.z < -2 + PLAYER.radius + jumpAt;
      jumped ||= jump;
      b.tick(input({ forward: 1, sprint, yaw: head * RAD }), jump, TICK_DT);
      if (b.move.grounded && Math.abs(b.feet.y - h) < 0.05) return true;
    }
    return false;
  };
  const all = (h: number, jumps: number[]) => [-60, -30, 0, 45].every((a) => [false, true].every((s) => jumps.some((j) => reach(h, j, a, s))));
  const none = (h: number, jumps: number[]) => ![-60, -30, 0, 45].some((a) => [false, true].some((s) => jumps.some((j) => reach(h, j, a, s))));
  const J = [0.05, 0.3, 0.6, 1, 1.5];
  check([0.1, 0.4, 0.45, 0.5, MAX_STEP].every((h) => all(h, [0])), `every ledge up to ${MAX_STEP} m is walked onto at any angle`);
  check(none(MAX_STEP + 0.03, [0]) && none(0.8, [0]), `higher ones are not`);
  check([0.8, 1, 1.2, 1.25].every((h) => all(h, J)) && none(1.3, J), `a jump gets onto 1.25 m, not 1.3 m`);
}

// ── 5 + 6. Random walks on the maps
const at = { x: 0, y: 0, z: 0 }, upright = { x: 0, y: 0, z: 0, w: 1 };
for (const { id, def } of MAPS) {
  const world = createMapWorld(def), server = new PlayerBody(world), client = new PlayerBody(createMapWorld(def));
  const inp = input({});
  let inside = 0, fell = 0, differ = 0, where = '';
  let state = server.getState();
  const pending: [MoveInput, boolean][] = [];
  const TICKS = 60000;
  for (let t = 0; t < TICKS; t++) {
    if (t % 1500 === 0) {
      server.teleport(...pick(def.spawns).p);
      state = server.getState();
      pending.length = 0;
    }
    if (t % 45 === 0) Object.assign(inp, { forward: rand() < 0.85 ? 1 : -1, right: pick([-1, 0, 0, 1]), yaw: rand() * 6.283, sprint: rand() < 0.5, crouch: rand() < 0.12 });
    const jump = rand() < 0.015;
    server.tick({ ...inp }, jump, TICK_DT);
    pending.push([{ ...inp }, jump]);
    if (pending.length === 9) {
      client.setState(JSON.parse(JSON.stringify(state)));
      for (const [i, j] of pending) client.tick(i, j, TICK_DT);
      state = server.getState();
      if (JSON.stringify(state) !== JSON.stringify(client.getState())) differ++;
      pending.length = 0;
    }
    const f = server.feet;
    if (f.y < -15) {
      fell++;
      server.teleport(...def.spawns[0]!.p);
    }
    // The body between step height and shoulders, a little slimmer, checked by Rapier rather than our own maths.
    const lo = f.y + 0.2, hi = f.y + server.currentHeight - PLAYER.radius;
    at.x = f.x; at.y = (lo + hi) / 2; at.z = f.z;
    if (world.intersectionWithShape(at, upright, new RAPIER.Cylinder((hi - lo) / 2, PLAYER.radius - 0.03), undefined, PLAYER_BODY_FILTER, server.collider)) {
      if (!inside++) where = ` (first at ${f.x.toFixed(2)}, ${f.y.toFixed(2)}, ${f.z.toFixed(2)})`;
    }
  }
  check(inside === 0 && fell === 0, `${id}: ${TICKS} ticks of wandering: inside a block ${inside}x${where}, through the floor ${fell}x`);
  check(differ === 0, `${id}: replaying inputs from the server's state: ${differ} of ${Math.floor(TICKS / 9)} differ`);
}
console.log(failed ? `${failed} checks FAILED` : 'all good');
process.exit(failed ? 1 : 0);
