/**
 * Replays, the parts without a browser (docs/design/REPLAYS.md): what is written comes back the same, it stays small, and a map
 * is known by its shape.
 *   npx tsx scripts/replay-test.ts
 * The playing back itself: node scripts/replay/check.mjs (a real match in Chrome, recorded and compared).
 */
import { gzipSync } from 'node:zlib';
import { MAPS, cleanMods, type RosterEntry, type SnapshotMsg, type WeaponMods } from '@blockops/shared';
import { C, CHUNK_TICKS, ChunkWriter, LASTING, NCOLS, COLS, OWN, readChunk, toCol, type KeyFrame } from '../apps/client/src/replay/format.ts';
import { mapVersion } from '../apps/client/src/replay/mapVersion.ts';

let bad = 0;
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) bad++; };

const PLAYERS = 16;
const roster = Array.from({ length: PLAYERS }, (_, i) => ({ id: i + 1, name: `P${i}`, color: 0, team: i % 2, kills: 0, deaths: 0, assists: 0, hs: 0, loadout: ['longbow', 'service', 'butterfly'] })) as unknown as RosterEntry[];
const key = { tick: 100, roster, match: { phase: 'playing', lead: 0, remaining: 900 }, pings: [], alive: true, maxHp: 100, loadout: ['longbow', 'service', 'butterfly'], death: null, lastKiller: 0, kills: [], respawns: [], killedBy: [], killedWho: [] } as unknown as KeyFrame;

// People walking about, the numbers rounded as the server does
const round = (v: number, k: number) => Math.round(v * k) / k;
const at = roster.map(() => ({ x: Math.random() * 60 - 30, z: Math.random() * 60 - 30, yaw: Math.random() * 6 }));
const w = new ChunkWriter(0, key), snaps: SnapshotMsg[] = [], rows: number[][] = [];
key.alive = false; // (the key was taken when the chunk began: this must not get into it)
for (let t = 0; t < CHUNK_TICKS; t++) {
  if (t % 2 === 0) {
    const list = at.slice(t > 600 ? 1 : 0).map((p, i) => {
      p.yaw += (Math.random() - 0.5) * 0.2; p.x += Math.sin(p.yaw) * 0.2; p.z += Math.cos(p.yaw) * 0.2;
      return [i + (t > 600 ? 2 : 1), round(p.x, 1000), round(Math.sin(t / 50), 1000), round(p.z, 1000), round(p.yaw, 1e4), round(-0.01 * i, 1e4), (t >> 5) & 0x1ffff, round(6.25 * Math.random(), 100)];
    });
    const snap = [1000 + t, list, ...(t > 300 ? [[[7, 0, 3, 1.5, 2.5, -3.25]]] : [])] as unknown as SnapshotMsg;
    snaps.push(snap);
    w.message(5, 'snap', snap);
  }
  if (t === 77) w.message(3, 'death', { killer: 1, victim: 2, weapon: 'longbow', x: 1.25 });
  if (t === 78) w.message(3, 'nonsense', '<img onerror=1>');
  const r = w.row(), v = COLS.map(([name, k]) => (name === 'dt' ? 16.667 : name === 'yaw' ? -t * 0.05 : k === 1 ? t % 7 : Math.sin(t / 30 + k) * 20));
  v.forEach((x, c) => (r[c] = toCol(c, x)));
  rows.push(v);
  w.next();
}
const bytes = w.bytes(), c = readChunk(bytes);
check(c.n === CHUNK_TICKS && c.key.alive === true && c.key.roster.length === PLAYERS, 'a chunk comes back, with the moment it began at');
let worst = 0;
rows.forEach((v, t) => v.forEach((x, k) => (worst = Math.max(worst, Math.abs(x - c.own[t * NCOLS + k]!) * COLS[k]![1]))));
check(worst <= 0.5001, `your own numbers are right to half a step (${worst.toFixed(3)})`);
const back = c.msgs.filter((m) => m[2] === 'snap').map((m) => m[3]);
check(JSON.stringify(back) === JSON.stringify(snaps), `${snaps.length} snapshots come back exactly, somebody leaving and all`);
check(c.msgs.some((m) => m[2] === 'death' && m[0] === 77) && !c.msgs.some((m) => m[2] === 'nonsense'), 'messages sit at their tick; unknown ones are left out');
check(c.own[C.yaw + 900 * NCOLS]! === -45, 'turning round and round is no trouble');
const kb = gzipSync(bytes).length / 1024;
check(kb < 130, `20 s of ${PLAYERS} people (random walks, the worst case) take ${kb.toFixed(0)} KB, 15 minutes ${((kb * 45) / 1024).toFixed(1)} MB`);

// What's on the guns
const mods: WeaponMods = { suppressed: [false, true, false], optic: ['', 'reddot-b', ''], rail: ['laser-a', 'flashlight-b', ''] };
const w2 = new ChunkWriter(0, { ...key, mods });
w2.message(1, 'mods', mods);
w2.row()[C.flags] = OWN.RAIL_ON | OWN.GROUNDED;
w2.next();
const c2 = readChunk(w2.bytes());
check(JSON.stringify(c2.key.mods) === JSON.stringify(mods) && JSON.stringify(c2.msgs) === JSON.stringify([[0, 1, 'mods', mods]]), 'the parts on your guns come back, at the start and when they change');
check(LASTING.has('mods') && c2.own[C.flags] === OWN.RAIL_ON + OWN.GROUNDED, 'a jump goes through them, and the light is on or off as it was');
check(c.key.mods === undefined, 'a replay from before there were parts has none');
const bare = JSON.stringify({ suppressed: [false, false, false], optic: ['', '', ''], rail: ['', '', ''] });
check(JSON.stringify(cleanMods(mods)) === JSON.stringify(mods) && [undefined, null, 7, 'x', {}, { suppressed: 3, optic: ['<b>', '__proto__', 'laser-a'], rail: { 0: 'laser-a' } }].every((v) => JSON.stringify(cleanMods(v)) === bare), 'parts out of a file from anywhere: only ones there are, in their own place');

const versions = MAPS.map((m) => mapVersion(m.id));
check(new Set(versions).size === MAPS.length, `every map has its own version: ${versions.join(', ')}`);
process.exit(bad ? 1 : 0);
