/**
 * Attachments end-to-end on the dev server: who gets which part, when, and what the others are told.
 *   npx tsx scripts/attachments-online-test.ts [port=2568]
 */
import { Client, type Room } from '@colyseus/sdk';
import { BTN, PF, type GunAttachments, type LoadoutIds, type RosterEntry, type SnapshotMsg, type SpawnMsg, type WeaponMods, type WelcomeMsg } from '@blockops/shared';

const [port = '2568'] = process.argv.slice(2);
const client = new Client(`http://localhost:${port}`);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
};
const until = async (f: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end && !f()) await wait(30);
  return f();
};

interface Who { room: Room; id: number; spawn: SpawnMsg | null; spawns: number; mods: WeaponMods[]; roster: RosterEntry[]; rosters: number; flags: Map<number, number>; closed: boolean; buttons: number; stop: () => void }
function wire(room: Room): Who {
  const w: Who = { room, id: 0, spawn: null, spawns: 0, mods: [], roster: [], rosters: 0, flags: new Map(), closed: false, buttons: BTN.LIGHT, stop: () => clearInterval(timer) };
  room.onMessage('*', () => {});
  room.onMessage('welcome', (m: WelcomeMsg) => { w.id = m.id; w.spawn = m.spawn; });
  room.onMessage('spawn', (m: SpawnMsg) => { w.spawn = m; w.spawns++; });
  room.onMessage('mods', (m: WeaponMods) => w.mods.push(m));
  room.onMessage('roster', (m: RosterEntry[]) => { w.roster = m; w.rosters++; });
  room.onMessage('snap', (m: SnapshotMsg) => { for (const p of m[1]) w.flags.set(p[0], p[6]); });
  room.onLeave(() => { w.closed = true; w.stop(); });
  let seq = 0;
  const timer = setInterval(() => room.send('in', [++seq, w.buttons, 0, 0, 0]), 16);
  return w;
}
const seen = (by: Who, of: Who) => by.roster.find((r) => r.id === of.id);
const base = { maxPlayers: 4, map: 'saffron', timeLimit: 10, killLimit: 50, maxHp: 100, hosted: true, cheats: 'all', roomName: 'parts test' };
const attach = (w: Who, att: unknown) => w.room.send('attach', att);
/** Click once (so parts wait for the next life). */
const fire = async (w: Who) => {
  await wait(1000); // (drawn by now)
  w.buttons |= BTN.FIRE;
  await wait(150);
  w.buttons &= ~BTN.FIRE;
  await wait(100);
};
const die = async (w: Who) => {
  const n = w.spawns;
  w.room.send('cmd', '/kill');
  return until(() => w.spawns > n, 8000);
};

const loadout: LoadoutIds = ['longbow', 'service', 'butterfly'];
const ann = wire(await client.create('match', { ...base, playerName: 'Ann', loadout, att: { longbow: { rail: 'laser-a' } } satisfies GunAttachments }));
const bob = wire(await client.joinById(ann.room.roomId, { playerName: 'Bob', loadout }));
await until(() => !!ann.spawn && !!seen(bob, ann));

check(ann.spawn?.mods?.rail[0] === 'laser-a', 'you spawn with your saved parts');
check(seen(bob, ann)?.mods?.rail[0] === 'laser-a' && !seen(ann, bob)?.mods, 'others are told; someone without parts has none');
check(await until(() => !!((bob.flags.get(ann.id) ?? 0) & PF.LASER)), 'the laser shows as on');
ann.buttons &= ~BTN.LIGHT;
check(await until(() => !((bob.flags.get(ann.id) ?? 0) & PF.LASER)), '...and as off when switched off');
ann.buttons |= BTN.LIGHT;

attach(ann, { longbow: { rail: 'laser-a' }, service: { barrel: 'suppressor' } });
check(await until(() => ann.mods.at(-1)?.suppressed[1] === true), 'just spawned, not fired: a suppressor goes on at once');

await fire(ann);
let n = ann.mods.length;
attach(ann, { longbow: { rail: 'flashlight-a' }, service: { barrel: 'suppressor', optic: 'reddot-b' } });
check(await until(() => ann.mods.length > n) && ann.mods.at(-1)!.optic[1] === 'reddot-b' && ann.mods.at(-1)!.rail[0] === 'laser-a', 'after firing: the sight at once, the rail not yet');
check(await die(ann) && ann.spawn?.mods?.rail[0] === 'flashlight-a', '...the rail with the next life');
check(await until(() => seen(bob, ann)?.mods?.rail[0] === 'flashlight-a'), '...and the others know');
check(await until(() => ((bob.flags.get(ann.id) ?? 0) & (PF.LIGHT | PF.LASER)) === PF.LIGHT), 'a light shows as a light');

// A new gun and its parts, picked in the middle of a life
attach(ann, { longbow: { rail: 'laser-a' } });
await until(() => seen(bob, ann)?.mods?.rail[0] === 'laser-a');
await fire(ann);
ann.room.send('loadout', ['sparrow', 'service', 'butterfly']);
attach(ann, { longbow: { rail: 'laser-a' }, sparrow: { rail: 'flashlight-a' } });
await wait(400);
check(seen(bob, ann)?.loadout[0] === 'longbow' && seen(bob, ann)?.mods?.rail[0] === 'laser-a', 'the gun in hand keeps its own parts');
await die(ann);
check(await until(() => seen(bob, ann)?.loadout[0] === 'sparrow' && seen(bob, ann)?.mods?.rail[0] === 'flashlight-a'), 'the new gun comes with its parts');

n = ann.mods.length;
for (const junk of [null, 'x', 7, [], { longbow: 5 }, { sparrow: { rail: 'flashlight-z' } }, { junk: 'x'.repeat(3000) }]) attach(ann, junk);
check(await until(() => ann.mods.at(-1)?.rail[0] === '') && !ann.closed, 'junk: no parts, still connected');

// Changing it over and over: the others aren't flooded, and end up with the last one
await wait(400);
n = bob.rosters;
for (let i = 0; i < 100; i++) attach(ann, { service: { optic: i % 2 ? 'magnified-b' : 'reddot-b' } });
check(await until(() => ann.mods.at(-1)?.optic[1] === 'magnified-b' && seen(bob, ann)?.mods?.optic[1] === 'magnified-b'), 'a hundred changes: the last one counts');
await wait(500);
check(bob.rosters - n <= 5 && seen(bob, ann)?.mods?.optic[1] === 'magnified-b', `...and the others get a few lists, not a hundred (${bob.rosters - n})`);

console.log(fails ? `\n${fails} FAILED` : '\nall good');
await Promise.all([ann.room.leave(), bob.room.leave()]);
process.exit(fails ? 1 : 0);
