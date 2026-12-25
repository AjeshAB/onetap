/**
 * Spectators end-to-end on the dev server (docs/design/SPECTATOR.md): private hosted rooms only.
 *   npx tsx scripts/spectator-test.ts [port=2568]
 * 1. 2 player slots: joining to watch, a full game seating the next one as a watcher, the room list's counts,
 *    watchers out of snapshots / team counts, SPECTATE and JOIN GAME (refused while full, then in and spawned).
 * 2. A host that turned watching off: WATCH refused, SPECTATE refused, a full game stays full.
 * 3. At most MAX_WATCHERS watchers. 3b. Alone and watching: the bots keep playing.
 * 3c. First person: 60 states a second to first-person watchers only (players and bodycam watchers get none), with the laser or light on or off.
 */
import { Client, type Room } from '@colyseus/sdk';
import { MAX_WATCHERS, SPEC_F, encodeInput, type RosterEntry, type SnapshotMsg, type RoomMetadata, type SpecStateMsg } from '@blockops/shared';

const [port = '2568'] = process.argv.slice(2);
const client = new Client(`http://localhost:${port}`);
const t0 = Date.now();
const log = (s: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s  ${s}`);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) fails++;
  log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
};
const base = { maxPlayers: 2, map: 'saffron', playerName: 'Tester', timeLimit: 10, killLimit: 50, maxHp: 100, hosted: true, roomName: 'spectator test' };
const QUIET = ['ack', 'shot', 'hit', 'dmg', 'killcam', 'mods', 'tune', 'pong', 'chat', 'skin', 'skins', 'strike', 'votes', 'migrate', 'welcome', 'pings', 'match', 'loadout', 'death', 'cheat', 'cmdres', 'cmdlog'];

interface Who {
  room: Room;
  name: string;
  spec: number[];
  notices: string[];
  spawns: number;
  roster: RosterEntry[];
  snap: SnapshotMsg | null;
  specst: number;
  /** The player watched has their laser or light on. */
  railOn: boolean | null;
  /** What this one sends about their own. */
  light: boolean;
  spechits: number;
  stop(): void;
}

async function join(name: string, roomId: string, spectate = false): Promise<Who> {
  const room = await client.joinById(roomId, { playerName: name, ...(spectate ? { spectate: true } : {}) });
  return wire(room, name);
}

function wire(room: Room, name: string): Who {
  const w: Who = { room, name, spec: [], notices: [], spawns: 0, roster: [], snap: null, specst: 0, railOn: null, light: true, spechits: 0, stop: () => {} };
  for (const t of QUIET) room.onMessage(t, () => {});
  room.onMessage('spec', (m: number) => w.spec.push(m));
  room.onMessage('notice', (m: string) => {
    w.notices.push(m);
    log(`  ${name} notice: ${m}`);
  });
  room.onMessage('spawn', () => w.spawns++);
  room.onMessage('roster', (r: RosterEntry[]) => (w.roster = r));
  room.onMessage('snap', (s: SnapshotMsg) => (w.snap = s));
  room.onMessage('specst', (m: SpecStateMsg) => { w.specst++; w.railOn = (m[11] & SPEC_F.RAIL_ON) !== 0; });
  room.onMessage('spechit', () => w.spechits++);
  room.onMessage('specdmg', () => {});
  let seq = 0;
  const timer = setInterval(() => {
    seq++;
    room.send('in', encodeInput(seq, { forward: 0, right: 0, jump: false, crouch: false, sprint: false, ads: false, yaw: 0 }, false, 0, { fire: false, reload: false, toggleMode: false, slot: 0, railOn: w.light, renderTick: 0 }));
  }, 1000 / 30);
  w.stop = () => clearInterval(timer);
  return w;
}

const idOf = (w: Who, of: Who) => w.roster.find((r) => r.name === of.name)?.id ?? -1;
const specOf = (w: Who, of: Who) => !!w.roster.find((r) => r.name === of.name)?.spec;
const inSnap = (w: Who, id: number) => !!w.snap?.[1].some((p) => p[0] === id);
async function leave(...ws: Who[]) {
  for (const w of ws) {
    w.stop();
    await w.room.leave();
  }
}

// The room list (LobbyRoom), for the counts the menu shows.
const lobby = await client.joinOrCreate('lobby', { filter: { name: 'match' } });
const listed = new Map<string, { clients: number; maxClients: number; metadata: RoomMetadata }>();
lobby.onMessage('rooms', (rs: { roomId: string; clients: number; maxClients: number; metadata: RoomMetadata }[]) => rs.forEach((r) => listed.set(r.roomId, r)));
lobby.onMessage('+', ([id, r]: [string, { clients: number; maxClients: number; metadata: RoomMetadata }]) => listed.set(id, r));
lobby.onMessage('-', (id: string) => listed.delete(id));

// ---- 1. a match
{
  log('== 1. 2 player slots, watching allowed');
  const hostRoom = await client.create('match', { ...base, playerName: 'Ann' });
  const ann = wire(hostRoom, 'Ann');
  const id = hostRoom.roomId;
  const ben = await join('Ben', id, true);
  await wait(800);
  check(ben.spec.at(-1) === 1, 'Ben joined to watch: told he is watching');
  check(specOf(ann, ben), 'roster marks Ben as a spectator');
  check(!inSnap(ann, idOf(ann, ben)), 'Ben is not in the snapshots');
  const cal = await join('Cal', id);
  await wait(500);
  check(cal.spec.length === 0 && !specOf(ann, cal), 'Cal joined as a player (2nd slot)');
  const dee = await join('Dee', id);
  await wait(800);
  check(dee.spec.at(-1) === 1 && dee.notices.some((n) => /full/i.test(n)), 'Dee: the game is full, so she watches');
  const l = listed.get(id);
  check(!!l && l.metadata.maxPlayers === 2 && l.metadata.watchers === 2 && l.clients === 4, `room list: 2 player slots, 2 watching, 4 clients (${l?.metadata.watchers}, ${l?.clients})`);
  ben.room.send('spec');
  await wait(500);
  check(ben.notices.some((n) => /full/i.test(n)) && specOf(ann, ben), 'Ben JOIN GAME while full: refused, still watching');
  await leave(cal);
  await wait(500);
  const before = ben.spawns;
  ben.room.send('spec');
  await wait(800);
  check(ben.spec.at(-1) === 0 && !specOf(ann, ben), 'Cal left: Ben JOIN GAME works');
  check(ben.spawns > before, 'Ben spawned straight away');
  check(inSnap(ann, idOf(ann, ben)), 'Ben is in the snapshots now');
  const teams = ann.roster.filter((r) => !r.spec).map((r) => r.team).sort().join(',');
  check(new Set(teams.split(',')).size === 2, `everyone for themselves (${teams})`);
  ann.room.send('spec');
  await wait(800);
  check(ann.spec.at(-1) === 1 && specOf(ben, ann) && !inSnap(ben, idOf(ben, ann)), 'Ann SPECTATE: watching, gone from the snapshots');
  await leave(ann, ben, dee);
}

// ---- 2. watching off
{
  log('== 2. host turned watching off');
  const hostRoom = await client.create('match', { ...base, playerName: 'Ann', spectators: false });
  const ann = wire(hostRoom, 'Ann');
  const id = hostRoom.roomId;
  await wait(300);
  let err = '';
  try { await join('Ben', id, true); } catch (e) { err = (e as Error).message; }
  check(/watching off/i.test(err), `WATCH refused: "${err}"`);
  ann.room.send('spec');
  await wait(400);
  check(ann.spec.length === 0 && ann.notices.some((n) => /watching off/i.test(n)), 'SPECTATE refused');
  const cal = await join('Cal', id);
  err = '';
  try { await join('Dee', id); } catch (e) { err = (e as Error).message; }
  check(/full|locked/i.test(err), `a full game stays full: "${err}"`); // (the menu says "That room is full." for both)
  check(listed.get(id)?.metadata.noWatch === true, 'room list says no watching');
  await leave(ann, cal);
}

// ---- 3. the cap
{
  log(`== 3. at most ${MAX_WATCHERS} watching`);
  const hostRoom = await client.create('match', { ...base, playerName: 'Ann' });
  const ann = wire(hostRoom, 'Ann');
  const ws: Who[] = [];
  for (let i = 0; i < MAX_WATCHERS; i++) ws.push(await join(`W${i}`, hostRoom.roomId, true));
  let err = '';
  try { await join('Extra', hostRoom.roomId, true); } catch (e) { err = (e as Error).message; }
  check(/too many/i.test(err), `watcher ${MAX_WATCHERS + 1} refused: "${err}"`);
  const p2 = await join('Pat', hostRoom.roomId);
  await wait(400);
  check(p2.spec.length === 0, 'a player still gets the free slot');
  await leave(ann, p2, ...ws);
}

// ---- 3a. alone with no bots: nothing to watch
{
  log('== 3a. alone, no bots: SPECTATE refused');
  const soloRoom = await client.create('match', { ...base, maxPlayers: 4, bots: undefined, playerName: 'Ann' });
  const ann = wire(soloRoom, 'Ann');
  await wait(800);
  ann.room.send('spec');
  await wait(500);
  check(ann.spec.length === 0 && ann.notices.some((n) => /nobody else/i.test(n)), `refused: "${ann.notices.at(-1)}"`);
  await leave(ann);
}

// ---- 3b. a host watching a game of bots
{
  log('== 3b. the only person in the room watches the bots');
  const hostRoom = await client.create('match', { ...base, maxPlayers: 4, bots: 'easy', playerName: 'Ann' });
  const ann = wire(hostRoom, 'Ann');
  await wait(800);
  ann.room.send('spec');
  await wait(1500);
  const bots = ann.roster.filter((r) => r.bot).length;
  check(ann.spec.at(-1) === 1 && bots === 4, `Ann watching: all 4 slots are bots (${bots})`);
  check((ann.snap?.[1].length ?? 0) === 4, `the bots are in the snapshots to watch (${ann.snap?.[1].length})`);
  ann.room.send('spec');
  await wait(800);
  const after = ann.roster.filter((r) => r.bot).length;
  check(ann.spec.at(-1) === 0 && after === 3, `Ann back in: she takes a bot's place (${after} bots)`);
  await leave(ann);
}

// ---- 3c. first person
{
  log('== 3c. first person: only its watchers get the 60 Hz state');
  const hostRoom = await client.create('match', { ...base, maxPlayers: 4, playerName: 'Ann' });
  const ann = wire(hostRoom, 'Ann');
  const cal = await join('Cal', hostRoom.roomId);
  const ben = await join('Ben', hostRoom.roomId, true);
  const dee = await join('Dee', hostRoom.roomId, true);
  await wait(600);
  ben.room.send('watch', [idOf(ben, ann), 1]);
  dee.room.send('watch', [idOf(dee, ann), 0]);
  await wait(200);
  const b0 = ben.specst;
  await wait(2000);
  const rate = (ben.specst - b0) / 2;
  check(rate > 50 && rate < 70, `first-person watcher: ${rate.toFixed(0)} states / s`);
  const was = ben.railOn;
  ann.light = false;
  await wait(300);
  check(was === true && ben.railOn === false, 'and sees her switch her laser or light off');
  check(dee.specst === 0, `bodycam watcher: none (${dee.specst})`);
  check(ann.specst === 0 && cal.specst === 0, `players: none (${ann.specst}, ${cal.specst})`);
  ben.room.send('watch', [0, 0]);
  await wait(300);
  const b1 = ben.specst;
  await wait(500);
  check(ben.specst === b1, 'stopped when Ben stopped watching');
  await leave(ann, cal, ben, dee);
}

await lobby.leave();
log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
