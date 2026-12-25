/**
 * One Tap: nobody comes back to life in front of a sniper, however far away they are; the bots know it's everyone for themselves,
 * and find their way down from the ledges only a high jump gets them to.
 * Starts a game server of its own on port 2597.
 *   npx tsx scripts/onetap-spawn-test.ts
 */
import { Client } from '@colyseus/sdk';
import { ONETAP, STATIC_FILTER, RAPIER, createMapWorld, initPhysics, mapAt, mapById, navFor, oneTapMap, type NavGrid, type PlayerBody } from '@blockops/shared';
import { pickFfaSpawn, seesSpot } from '../apps/server/src/rooms/ffaSpawn.ts';

let fails = 0, seed = 11;
const check = (ok: boolean, what: string) => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); };
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
await initPhysics();
for (const id of ONETAP.maps) {
  const map = oneTapMap(mapAt(mapById(id).def, 'day')), world = createMapWorld(map);
  world.step();
  const nav = navFor(map, world);

  let seen = 0;
  const lives = 1000;
  for (let i = 0; i < lives; i++) {
    const others = Array.from({ length: 7 }, () => { const n = nav.randomRoamNode(rand); return { x: nav.px[n]!, y: nav.py[n]!, z: nav.pz[n]! }; });
    const sp = pickFfaSpawn(world, map.ffa!, others, ONETAP.spawnSight, rand);
    if (others.some((o) => seesSpot(world, sp, o))) seen++;
  }
  check(seen === 0, `${id}: out of everybody's sight (${seen} of ${lives} were not)`);
}

// The bots of a real room walk between the spots for everyone (BotBrain.pickHuntGoal), not to "the enemy's yard", which is the middle of the map.
process.env.PORT = '2597';
await import('../apps/server/src/index.ts');
const { matchMaker } = await import('colyseus');
await new Promise((r) => setTimeout(r, 500));
{
  const joined = await new Client('http://localhost:2597').create('match', { map: 'afterhours', bots: 'easy', maxPlayers: 4, playerName: 'Ann', roomName: 'spawn test', hosted: true });
  joined.onMessage('*', () => {});
  const room = matchMaker.getLocalRoomById(joined.roomId) as unknown as { botHost: { spawns(): { team?: number }[] }; map: { ffa: unknown; spawns: unknown } };
  check(room.botHost.spawns() === room.map.ffa, 'its bots head for the spots for everyone');
  await joined.leave();
}

// Low gravity takes bots to places their map has no way out of (one stood on a ledge on Saffron for 65 s): they have to get down by themselves.
for (const id of ONETAP.maps) {
  const joined = await new Client('http://localhost:2597').create('match', { map: id, bots: 'easy', maxPlayers: 16, playerName: 'Ann', roomName: 'ledge test', hosted: true, cheats: 'all' });
  joined.onMessage('*', () => {});
  joined.send('spec');
  await new Promise((r) => setTimeout(r, 300));
  const room = matchMaker.getLocalRoomById(joined.roomId) as unknown as { botHost: { nav: NavGrid }; world: RAPIER.World; players: Map<string, { bot?: unknown; body: PlayerBody; team: number }> };
  const nav = room.botHost.nav, ground = new Set(nav.roam), out = nav.roam[0]!, ledges: number[] = [];
  const [x0, x1, z0, z1] = id === 'saffron' ? [-41, 35, -35, 35] : [-37, 29, -35, 35];
  // (Nothing overhead: a jump can end there. Every island once: its first spot.)
  const sky = (n: number) => !room.world.castRay(new RAPIER.Ray({ x: nav.px[n]!, y: nav.py[n]! + 0.3, z: nav.pz[n]! }, { x: 0, y: 1, z: 0 }), 12, true, undefined, STATIC_FILTER);
  // (Afterhours: the roofs behind 2.4 m of wall and what stands on them, which nobody gets to: onetap-reach.ts)
  const islands = new Set<number>(id === 'afterhours' ? [[-19.3, 5.1, -20.3], [-19.3, 5.1, 4.8], [-8.3, 5.7, -20.3], [-8.3, 5.7, 13.8], [-26.8, 5.7, -3.3]].map(([x, y, z]) => nav.comp[nav.nearest(x!, y!, z!)]!) : []);
  for (let n = 0; n < nav.count; n++) {
    if (ground.has(n) || islands.has(nav.comp[n]!) || nav.py[n]! < 0.5 || nav.py[n]! > 6 || nav.px[n]! < x0! || nav.px[n]! > x1! || nav.pz[n]! < z0! || nav.pz[n]! > z1! || !sky(n) || nav.findPath(n, out)) continue;
    islands.add(nav.comp[n]!);
    ledges.push(n);
  }
  const bots = [...room.players.values()].filter((p) => p.bot), put: { p: (typeof bots)[0]; n: number; off: boolean }[] = [];
  for (const [i, p] of bots.entries()) {
    const n = ledges[Math.floor((i * Math.max(1, ledges.length / bots.length)))];
    if (n === undefined) break;
    p.body.teleport(nav.px[n]!, nav.py[n]! + 0.05, nav.pz[n]!);
    put.push({ p, n, off: false });
  }
  for (const p of bots) p.team = 100; // (all friends: a fight is a good reason to stay up there, and dying is no way down)
  for (let t = 0; t < 150 && put.some((b) => !b.off); t++) {
    await new Promise((r) => setTimeout(r, 100));
    for (const b of put) { const f = b.p.body.feet; if (ground.has(nav.nearest(f.x, f.y, f.z))) b.off = true; }
  }
  const left = put.filter((b) => !b.off);
  check(!left.length, `${id}: bots on ${put.length} of ${ledges.length} ledges get down within 15 s (${left.length} did not${left.map((b) => ` | ${nav.px[b.n]!.toFixed(1)}, ${nav.py[b.n]!.toFixed(1)}, ${nav.pz[b.n]!.toFixed(1)}`).join('')})`);
  await joined.leave();
}
console.log(fails ? `${fails} FAILED` : 'all PASS');
process.exit(fails ? 1 : 0);
