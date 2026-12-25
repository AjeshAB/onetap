/**
 * Bot soak test (docs/design/BOTS.md): creates a private room with bots on the dev server, joins as one idle player
 * and reports what the bots do — kills by weapon and distance, how far they roam, stuck bots.
 *
 *   npx tsx scripts/bot-soak.ts [seconds=90] [skill=normal] [map=saffron] [maxPlayers=8] [port=2568]
 *
 * DUMP=<file.json> also saves where every kill happened and where the bots spent their time (for a plan drawing).
 *
 * The idle player stands still at spawn (no inputs), so expect it to die a lot.
 */
import { writeFileSync } from 'node:fs';
import { Client } from '@colyseus/sdk';
import { mapById, WEAPONS, type DeathMsg, type RosterEntry, type SnapshotMsg } from '@blockops/shared';

const [secs = '90', skill = 'normal', map = 'saffron', maxPlayers = '8', port = '2568'] = process.argv.slice(2);
const client = new Client(`http://localhost:${port}`);
const room = await client.create('match', {
  roomName: 'bot soak test', maxPlayers: Number(maxPlayers), map, time: 'day', playerName: 'Soak',
  timeLimit: 15, killLimit: 150, maxHp: 100, bots: skill,
});
console.log(`room ${room.roomId}: ${skill} bots on ${mapById(map).def.name}, ${secs}s`);

let roster = new Map<number, RosterEntry>();
const pos = new Map<number, { x: number; y: number; z: number }>();
const track = new Map<number, { dist: number; last: { x: number; z: number } | null; cells: Set<string>; stillTicks: number; maxStill: number; stillAt: string }>();
const kills: { killer: string; victim: string; weapon: string; d: number; head: boolean; at: number[]; from: number[]; team: number }[] = [];
/** Seconds spent per 1 m cell of floor ("x,z", or "x,z^" upstairs), all bots together. */
const heat = new Map<string, number>();

room.onMessage('roster', (list: RosterEntry[]) => (roster = new Map(list.map((e) => [e.id, e]))));
room.onMessage('snap', ([, players]: SnapshotMsg) => {
  for (const [id, x, y, z, , , flags] of players) {
    pos.set(id, { x, y, z });
    let t = track.get(id);
    if (!t) track.set(id, (t = { dist: 0, last: null, cells: new Set(), stillTicks: 0, maxStill: 0, stillAt: '' }));
    if (flags & 32) { t.last = null; t.stillTicks = 0; continue; } // dead
    if (t.last) {
      const d = Math.hypot(x - t.last.x, z - t.last.z);
      t.dist += d;
      t.stillTicks = d < 0.01 ? t.stillTicks + 1 : 0;
      if (t.stillTicks > t.maxStill) {
        t.maxStill = t.stillTicks;
        t.stillAt = `${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`;
      }
    }
    t.last = { x, z };
    if (roster.get(id)?.bot) {
      const cell = `${Math.floor(x)},${Math.floor(z)}${y > 2.5 ? '^' : ''}`;
      heat.set(cell, (heat.get(cell) ?? 0) + 1 / 30);
    }
    t.cells.add(`${Math.floor(x / 8)},${Math.floor(z / 8)}`);
  }
});
room.onMessage('death', (m: DeathMsg) => {
  const k = pos.get(m.killer);
  const d = k ? Math.hypot(k.x - m.x, k.y - m.y, k.z - m.z) : -1;
  kills.push({ killer: roster.get(m.killer)?.name ?? '?', victim: roster.get(m.victim)?.name ?? '?', weapon: m.weapon, d, head: m.head, at: [m.x, m.y, m.z], from: k ? [k.x, k.y, k.z] : [], team: roster.get(m.killer)?.team ?? -1 });
});
for (const t of ['welcome', 'ack', 'shot', 'hit', 'dmg', 'killcam', 'spawn', 'match', 'notice', 'loadout', 'mods', 'tune', 'pong', 'chat', 'skin', 'skins']) room.onMessage(t, () => {});

await new Promise((r) => setTimeout(r, Number(secs) * 1000));

console.log(`\nplayers: ${[...roster.values()].map((r) => `${r.name}${r.bot ? '' : ' (human)'} ${r.kills}/${r.deaths} ${r.loadout[0]}`).join(', ')}`);
console.log(`\nkills: ${kills.length} (${kills.filter((k) => k.head).length} headshots)`);
const byWeapon = new Map<string, number[]>();
for (const k of kills) byWeapon.set(k.weapon, [...(byWeapon.get(k.weapon) ?? []), k.d]);
for (const [w, ds] of byWeapon) {
  const cls = (WEAPONS[w] as { class?: string } | undefined)?.class ?? '';
  ds.sort((a, b) => a - b);
  console.log(`  ${w.padEnd(11)} ${cls.padEnd(8)} n=${String(ds.length).padStart(3)}  dist median ${ds[Math.floor(ds.length / 2)]!.toFixed(1)} m, max ${ds[ds.length - 1]!.toFixed(1)} m`);
}
console.log('\nmovement (m walked, 8 m map cells visited, longest standing still in s):');
for (const [id, t] of track) {
  const r = roster.get(id);
  if (!r?.bot) continue;
  console.log(`  ${r.name.padEnd(10)} ${t.dist.toFixed(0).padStart(5)} m  ${String(t.cells.size).padStart(3)} cells  still ${(t.maxStill / 30).toFixed(1)} s${t.stillAt ? ` at (${t.stillAt})` : ''}`);
}
if (process.env.DUMP) writeFileSync(process.env.DUMP, JSON.stringify({ map, secs: Number(secs), kills, heat: [...heat] }));
await room.leave();
process.exit(0);
