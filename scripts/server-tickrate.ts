/**
 * Server tick rate check: joins a room and counts snapshot ticks per real second (should be 60; Windows timer
 * granularity once held it at ~38-41 Hz, see MatchRoom fixed-step loop).
 * Then rooms with bots open on every map: the longest this room heard nothing meanwhile. (On a server without --dev all
 * grids are made at its start, so that's a few ticks. A dev server makes them one by one when they're needed: up to a second each.)
 *   npx tsx scripts/server-tickrate.ts [port=2568]
 */
import { Client } from '@colyseus/sdk';
const client = new Client(`http://localhost:${process.argv[2] ?? '2568'}`), base = { roomName: 'tick check', hosted: true, playerName: 'Tick', timeLimit: 15, killLimit: 75, maxHp: 100 };
const room = await client.create('match', { roomName: 'tick check', maxPlayers: 4, map: 'saffron', playerName: 'Tick', timeLimit: 15, killLimit: 75, maxHp: 100 });
room.onMessage('*', () => {});
let first: [number, number] | null = null, last: [number, number] = [0, 0], gap = 0;
room.onMessage('snap', (m: any) => { const t = Array.isArray(m) ? m[0] : m?.tick ?? m?.t; if (typeof t !== 'number') return; const now = Date.now(); if (first) gap = Math.max(gap, now - last[1]); if (!first) first = [t, now]; last = [t, now]; });
await new Promise((r) => setTimeout(r, 8000));
if (first) console.log(`server ticks per real second: ${((last[0] - first[0]) / ((last[1] - first[1]) / 1000)).toFixed(1)}`);
else console.log('no tick numbers seen in snap');
for (const map of ['saffron', 'afterhours']) {
  gap = 0;
  const other = await client.create('match', { ...base, map, maxPlayers: 16, bots: 'normal' });
  other.onMessage('*', () => {});
  await new Promise((r) => setTimeout(r, 2500));
  console.log(`a room on ${map} opened: the longest silence here ${gap} ms`);
  await other.leave();
}
await room.leave(); process.exit(0);
