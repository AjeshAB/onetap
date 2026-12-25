/**
 * One Tap end-to-end on the dev server (docs/design/GAME_MODES.md): private hosted rooms only, all of them at the same time.
 *   npx tsx scripts/onetap-test.ts [port=2568] [parts=rules,ammo,gravity,vote,time; `match` takes 2 to 3 minutes, so ask for it: ...,match]
 * rules    who carries what, what kills in a room with 200 health
 * ammo     a magazine that never empties
 * gravity  how high a jump goes
 * vote     a map vote moves the room: still the same kill limit
 * time     time up between bots: most kills, then fewest deaths, then a draw
 * match    bots to 20 kills: somebody wins at 20, nobody stands stuck
 */
import { Client, type Room } from '@colyseus/sdk';
import { SPARROW, encodeInput, ffaTeam, WEAPONS, type AckMsg, type DamageMsg, type DeathMsg, type MatchMsg, type MigrateMsg, type RosterEntry, type SnapshotMsg, type WelcomeMsg } from '@blockops/shared';

const [port = '2568', parts = 'rules,ammo,gravity,vote,time'] = process.argv.slice(2);
const client = new Client(`http://localhost:${port}`);
const t0 = Date.now();
const log = (s: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s  ${s}`);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) fails++;
  log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
};
const until = async (f: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end && !f()) await wait(30);
  return f();
};
const base = { maxPlayers: 8, map: 'saffron', timeLimit: 10, killLimit: 30, maxHp: 100, hosted: true, cheats: 'all', roomName: 'one tap test' };

class Seat {
  match: MatchMsg | null = null;
  welcome: WelcomeMsg | null = null;
  roster: RosterEntry[] = [];
  deaths: DeathMsg[] = [];
  mags: number[] = [];
  tops: number[] = [];
  /** Damage taken, hit by hit. */
  hurt: number[] = [];
  at = new Map<number, { x: number; y: number; z: number }>();
  migrate: MigrateMsg | null = null;
  onSnap: (s: SnapshotMsg) => void = () => {};
  seq = 0;
  yaw = 0;
  pitch = 0;
  slot = 0;
  constructor(readonly room: Room, readonly name: string, readonly host?: Seat) {
    room.onMessage('*', () => {});
    room.onMessage('welcome', (w: WelcomeMsg) => (this.welcome = w));
    room.onMessage('match', (m: MatchMsg) => (this.match = m));
    room.onMessage('roster', (r: RosterEntry[]) => (this.roster = r));
    room.onMessage('death', (d: DeathMsg) => this.deaths.push(d));
    room.onMessage('migrate', (m: MigrateMsg) => (this.migrate = m));
    room.onMessage('dmg', (d: DamageMsg) => this.hurt.push(d[1]));
    room.onMessage('ack', (a: AckMsg) => { this.mags.push(a[3]); this.tops.push(a[1].y); });
    room.onMessage('snap', (s: SnapshotMsg) => { for (const p of s[1]) this.at.set(p[0], { x: p[1], y: p[2], z: p[3] }); this.onSnap(s); });
  }
  /** (Whoever joins misses the roster that came with them: the host's copy.) */
  get row(): RosterEntry { return (this.host ?? this).roster.find((p) => p.name === this.name)!; }
  cmd(s: string) { this.room.send('cmd', s); }
  async ticks(n: number, o: { forward?: number; jump?: boolean; fire?: boolean; alt?: boolean } = {}) {
    for (let i = 0; i < n; i++) {
      this.room.send('in', encodeInput(++this.seq, { forward: o.forward ?? 0, right: 0, jump: !!o.jump, crouch: false, sprint: false, ads: !!o.alt, yaw: this.yaw }, !!o.jump && i === 0, this.pitch, { fire: !!o.fire, alt: !!o.alt, reload: false, toggleMode: false, slot: this.slot, renderTick: 0 }));
      await wait(1000 / 60);
    }
  }
}
const open = async (o: object, name = 'Ann') => new Seat(await client.create('match', { ...base, playerName: name, ...o }), name);
const join = async (s: Seat, name: string, o: object = {}) => new Seat(await client.joinById(s.room.roomId, { playerName: name, ...o }), name, s);
const start = async (...seats: Seat[]) => {
  await until(() => !!seats[0]!.match && seats[0]!.roster.length >= seats.length);
  seats[0]!.room.send('wstart');
  check(await until(() => !!seats[0]!.match && !seats[0]!.match.warmup, 9000), `${seats[0]!.name}'s match starts`);
};

const RUN: Record<string, () => Promise<void>> = {
  async rules() {
    const ann = await open({ maxHp: 200 }), bob = await join(ann, 'Bob', { loadout: ['ak47', 'sixer', 'tanto'] });
    await until(() => ann.roster.length === 2 && !!ann.match);
    check(ann.match!.killLimit === 30 && ann.match!.timeLimit === 10, 'a room with the limits it was asked for');
    check(ann.roster.every((p) => p.team === ffaTeam(p.id)), 'everybody is a team of one');
    check(bob.row.loadout.join() === 'longbow,sixer,tanto', `joining with a gun there is not: allowed weapons (${bob.row.loadout.join()})`);
    const cat = await join(ann, 'Cat', { loadout: ['sparrow', 'g18', 'combat'] });
    await until(() => ann.roster.length === 3);
    check(cat.row.loadout.join() === 'sparrow,g18,combat', `you carry what you picked (${cat.row.loadout.join()})`);
    await cat.room.leave();
    await start(ann, bob);
    bob.room.send('loadout', ['ak47', 'g18', 'combat']);
    await until(() => bob.row.loadout[1] === 'g18');
    bob.cmd('/give ak47');
    await wait(300);
    check(bob.row.loadout.join() === 'longbow,g18,combat' && bob.row.loadout.every((id) => id in WEAPONS), `no way to anything else (${bob.row.loadout.join()})`);
    bob.cmd('/give sparrow');
    check(await until(() => bob.row.loadout[0] === 'sparrow'), '/give works for what there is');

    /** Bob next to Ann, looking at that height of her; with a wall in the way, from another side. */
    const face = async (dy: number, far: number) => {
      const a = ann.row.id, b = bob.row.id;
      for (let i = 0; i < 12; i++) {
        bob.yaw = (i * Math.PI) / 6;
        bob.pitch = 0;
        bob.cmd('/tp Ann');
        await wait(120);
        await bob.ticks(far < 2 ? 11 : 15, { forward: -1 });
        await bob.ticks(45);
        const p = bob.at.get(a)!, q = bob.at.get(b)!, d = Math.hypot(p.x - q.x, p.z - q.z);
        if (d < 0.75 || d > far) continue;
        bob.yaw = Math.atan2(-(p.x - q.x), -(p.z - q.z));
        bob.pitch = Math.atan2(dy - 1.62, d);
        return;
      }
    };
    /** Attack until she's dead, at most `n` times. How many it took; 0 = she lives. */
    const attack = async (slot: number, dy: number, how: { fire?: boolean; alt?: boolean }, n: number, gap: number) => {
      bob.slot = slot;
      const was = ann.deaths.length;
      await face(dy, slot === 2 ? 1.5 : 4);
      ann.hurt.length = 0;
      if (how.fire && slot === 0) await bob.ticks(30, { alt: true });
      for (let i = 1; i <= n; i++) {
        await bob.ticks(3, slot === 0 ? { fire: true, alt: true } : how);
        await bob.ticks(gap, { alt: slot === 0 });
        if (ann.deaths.length > was) return i;
      }
      return 0;
    };
    const back = async () => { await wait(6500); };
    await wait(2500);
    check((await attack(1, 1.0, { fire: true }, 2, 20)) === 0 && ann.hurt.length === 2, `two G-18 body shots hurt (${ann.hurt.join()}) but do not kill at 200 health`);
    check((await attack(1, 1.62, { fire: true }, 1, 20)) === 1 && ann.deaths.at(-1)!.head, 'one G-18 headshot does');
    await back();
    check((await attack(0, 1.0, { fire: true }, 1, 20)) === 1 && ann.deaths.at(-1)!.weapon === 'sparrow' && !ann.deaths.at(-1)!.head, 'one Sparrow body shot does');
    await back();
    check((await attack(2, 1.0, { fire: true }, 1, 30)) === 0 && ann.hurt.length === 1, `one slash hurts (${ann.hurt.join()}) but does not`);
    check((await attack(2, 1.0, { alt: true }, 1, 30)) === 1 && ann.deaths.at(-1)!.weapon === 'combat', 'one stab from the front does');
    check(ann.match!.lead === 3 && bob.row.kills === 3, `the leader's kills are the score (${ann.match!.lead})`);
    await bob.room.leave();
    check(await until(() => ann.match!.lead === 0), 'and it goes when they go');
    await ann.room.leave();
  },

  async ammo() {
    const bob = await open({ loadout: ['sparrow', 'g18', 'combat'] }, 'Bob');
    await start(bob);
    // 12 rounds out of a magazine of 10
    bob.pitch = 1.4;
    await bob.ticks(60);
    bob.mags.length = 0;
    for (let i = 0; i < 12; i++) await bob.ticks(3, { fire: true }), await bob.ticks(80);
    check(bob.mags.length > 200 && bob.mags.every((n) => n === SPARROW.magSize), `the magazine never empties (${Math.min(...bob.mags)} at least)`);
    await bob.room.leave();
  },

  async gravity() {
    const one = await open({}, 'Low');
    await start(one);
    /** The best of a few jumps, each from another spawn: some have a ceiling over them. */
    const hop = async (s: Seat) => {
      let best = 0;
      for (let i = 0; i < 5; i++) {
        s.cmd('/restart');
        await wait(150);
        await s.ticks(40);
        const y = s.tops.at(-1)!;
        s.tops.length = 0;
        await s.ticks(90, { jump: true });
        best = Math.max(best, Math.max(...s.tops) - y);
      }
      return best;
    };
    const a = await hop(one);
    check(Math.abs(a - 2.36) < 0.15, `a jump goes 2.4 m up (${a.toFixed(2)} m)`);
    await one.room.leave();
  },

  async vote() {
    const lost = await open({ map: 'mars' });
    await until(() => !!lost.match);
    check(!!lost.match && !lost.match.music, 'asked for a map there is not, it opens on Saffron');
    await lost.room.leave();
    const ann = await open({ killLimit: 40, timeLimit: 5, map: 'afterhours' });
    await until(() => !!ann.match);
    await start(ann);
    ann.cmd('/end');
    await until(() => ann.match?.phase === 'results');
    check(!!ann.match?.music, 'Afterhours has its music');
    ann.room.send('vote', 'saffron-night');
    check(await until(() => !!ann.migrate, 9000) && ann.migrate!.map === 'saffron', `the vote moves us to ${ann.migrate?.map}`);
    let again: Seat | null = null;
    for (let i = 0; i < 20 && !again; i++) { await wait(500); try { again = new Seat(await client.joinById(ann.migrate!.code, { playerName: 'Ann', wasHost: true }), 'Ann'); } catch { /* not open yet */ } }
    await until(() => !!again?.match && again.roster.length > 0);
    check(!!again?.match && again.match.killLimit === 40 && again.match.timeLimit === 5 && again.row.team === ffaTeam(again.row.id), 'after the vote: still 40 kills and 5 minutes');
    await again?.room.leave();
  },

  async time() {
    const me = await open({ bots: 'hard', matchSeconds: 35, map: 'afterhours' }, 'Watcher');
    await until(() => me.roster.length === 8, 5000);
    me.room.send('spec');
    check(await until(() => me.match?.phase === 'results', 45_000), 'time runs out');
    await wait(200);
    const all = me.roster.filter((p) => !p.spec).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths), [a, b] = all;
    const tied = !a!.kills || (a!.kills === b!.kills && a!.deaths === b!.deaths);
    check(me.match!.winner === (tied ? -1 : a!.team), `most kills, then fewest deaths, then a draw (${a!.kills}-${a!.deaths}, ${b!.kills}-${b!.deaths}: ${me.match!.winner})`);
    check(all.every((p) => p.loadout.every((id) => id in WEAPONS)) && all.some((p) => p.loadout[0] === 'sparrow'), 'the bots carry what there is');
    await me.room.leave();
  },

  async match() {
    const me = await open({ bots: 'hard', maxPlayers: 16, killLimit: 20 }, 'Watcher');
    await until(() => me.roster.length === 16, 5000);
    me.room.send('spec');
    await start(me);
    const still = new Map<number, { x: number; y: number; z: number; t: number }>();
    const long = new Map<number, string>();
    let longest = 0, who = '', high = 0;
    me.onSnap = (s) => {
      if (me.match?.phase !== 'playing') return;
      for (const [id, x, y, z, , , flags] of s[1]) {
        const w = still.get(id);
        high = Math.max(high, y);
        if (flags & 32 || !w || Math.hypot(x - w.x, y - w.y, z - w.z) > 1) { still.set(id, { x, y, z, t: s[0] }); continue; }
        const secs = (s[0] - w.t) / 60;
        if (secs > 12) long.set(id, `${secs.toFixed(0)} s at ${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`);
        if (secs > longest) (longest = secs), (who = `${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`);
      }
    };
    const began = Date.now();
    const over = await until(() => me.match?.phase === 'results', 240_000);
    await wait(200);
    const top = [...me.roster].sort((a, b) => b.kills - a.kills)[0]!;
    check(over && top.kills === 20 && me.match!.winner === top.team && me.match!.lead === 20, `first to 20 wins (${top.name}, ${top.kills} kills, ${((Date.now() - began) / 1000).toFixed(0)} s)`);
    // (They're all snipers, and bots with one crouch and hold an angle: BotBrain.startFight, Mode.Hold. 15 to 30 s of that is usual.)
    check(longest < 45, `no bot stands stuck for 45 s (longest: ${longest.toFixed(0)} s at ${who})`);
    if (long.size) log(`      over 12 s: ${[...long.values()].join(' | ')}`);
    const by: Record<string, number> = {};
    for (const d of me.deaths) by[d.weapon] = (by[d.weapon] ?? 0) + 1;
    log(`      kills by weapon: ${Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`);
    await me.room.leave();
  },
};
await Promise.all(parts.split(',').map((p) => RUN[p]!().catch((e) => check(false, `${p}: ${e instanceof Error ? e.message : JSON.stringify(e)}`))));
log(fails ? `${fails} FAILED` : 'all PASS');
process.exit(fails ? 1 : 0);
