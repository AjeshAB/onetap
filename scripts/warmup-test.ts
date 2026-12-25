/**
 * Warmup end-to-end on the dev server (owner, 2026-12-20): private hosted rooms only.
 *   npx tsx scripts/warmup-test.ts [port=2568]
 * 1. A new room opens in warmup (90 s); kills there don't count; everyone ready (F) → 5 s countdown → the match.
 * 2. The host's hold-F start ('wstart') skips the wait; anyone else's is ignored.
 * 3. A leaver who wasn't ready no longer holds the others up.
 */
import { Client, type Room } from '@colyseus/sdk';
import type { MatchMsg } from '@blockops/shared';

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
const base = { maxPlayers: 4, map: 'saffron', timeLimit: 10, killLimit: 50, maxHp: 100, hosted: true, roomName: 'warmup test' };

interface Who { room: Room; match: MatchMsg | null; notices: string[] }
function wire(room: Room): Who {
  const w: Who = { room, match: null, notices: [] };
  room.onMessage('*', () => {});
  room.onMessage('match', (m: MatchMsg) => (w.match = m));
  room.onMessage('notice', (m: string) => w.notices.push(m));
  return w;
}
const until = async (f: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end && !f()) await wait(50);
  return f();
};

// 1. All ready → countdown → match.
{
  const ann = wire(await client.create('match', { ...base, playerName: 'Ann' }));
  const bob = wire(await client.joinById(ann.room.roomId, { playerName: 'Bob' }));
  await until(() => !!ann.match && !!bob.match);
  check(ann.match?.warmup === 1 && ann.match.phase === 'playing', 'new room opens in warmup');
  check((ann.match?.remaining ?? 0) > 80 && (ann.match?.remaining ?? 99) <= 90, `warmup clock ~90 s (${ann.match?.remaining.toFixed(1)})`);
  ann.room.send('wready');
  await until(() => (ann.match?.ready?.length ?? 0) === 1);
  check(ann.match?.warmup === 1 && ann.match.ready?.length === 1, 'one of two ready: still warming up');
  ann.room.send('wready');
  await until(() => (ann.match?.ready?.length ?? 1) === 0);
  check(ann.match?.ready?.length === 0, 'F again un-readies');
  ann.room.send('wready');
  bob.room.send('wready');
  await until(() => ann.match?.warmup === 2);
  check(ann.match?.warmup === 2 && (ann.match.remaining ?? 0) <= 5, 'everyone ready: 5 s countdown');
  await until(() => !!ann.match && !ann.match.warmup, 7000);
  check(!!ann.match && !ann.match.warmup && ann.match.phase === 'playing' && ann.match.remaining > 500, `match proper on, full clock (${ann.match?.remaining.toFixed(0)} s)`);
  check(ann.match?.lead === 0, 'nobody has a kill at the start');
  await ann.room.leave();
  await bob.room.leave();
}

// 2. Host start; a non-host's start is ignored.
{
  const ann = wire(await client.create('match', { ...base, playerName: 'Ann' }));
  const bob = wire(await client.joinById(ann.room.roomId, { playerName: 'Bob' }));
  await until(() => !!bob.match);
  bob.room.send('wstart');
  await wait(400);
  check(bob.match?.warmup === 1, "a non-host can't start the match");
  ann.room.send('wstart');
  await until(() => bob.match?.warmup === 2);
  check(bob.match?.warmup === 2, 'the host starts it: countdown');
  check(bob.notices.some((n) => n.includes('Ann started the match')), 'everyone told who started it');
  await ann.room.leave();
  await bob.room.leave();
}

// 3. The one not ready leaves: the rest are all ready → countdown.
{
  const ann = wire(await client.create('match', { ...base, playerName: 'Ann' }));
  const bob = wire(await client.joinById(ann.room.roomId, { playerName: 'Bob' }));
  await until(() => !!bob.match);
  ann.room.send('wready');
  await until(() => (ann.match?.ready?.length ?? 0) === 1);
  await bob.room.leave();
  await until(() => ann.match?.warmup === 2);
  check(ann.match?.warmup === 2, 'the only one not ready left: countdown');
  await ann.room.leave();
}

log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
