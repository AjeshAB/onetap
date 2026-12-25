/**
 * Chat commands end-to-end on the dev server (owner 2026-12-16): private hosted rooms only.
 *   npx tsx scripts/cheats-test.ts [port=2568]
 * 1. A room without cheats refuses /fly. 1b. Host-only cheats: the guest is refused, the host isn't, everyone sees it.
 * 2. A room with cheats: /help, /fly (double-tap jump takes off, rises, flies at Minecraft speeds, lands), /speed,
 *    /give, firing (the magazine never drops), /god, /time, bots (/bots, /addbot, /freeze, /tp, /kick,
 *    /kickbots), /kill, /end (no awards), /restart.
 */
import { Client, type Room } from '@colyseus/sdk';
import { encodeInput, type AckMsg, type CheatFlags, type CmdResMsg, type CmdLogMsg, type DeathMsg, type MatchMsg, type RosterEntry } from '@blockops/shared';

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
const base = { maxPlayers: 4, map: 'saffron', playerName: 'Tester', timeLimit: 10, killLimit: 50, maxHp: 100, hosted: true, roomName: 'cheats test' };
const QUIET = ['snap', 'shot', 'hit', 'dmg', 'killcam', 'mods', 'tune', 'pong', 'chat', 'skin', 'skins', 'strike', 'votes', 'migrate', 'welcome', 'spawn', 'pings', 'notice'];

/** A scripted player: sends inputs at 60 Hz from `inp`, keeps the latest ack / messages. */
function player(room: Room) {
  const st = {
    ack: null as AckMsg | null,
    res: [] as CmdResMsg[],
    logs: [] as CmdLogMsg[],
    cheat: null as CheatFlags | null,
    match: null as MatchMsg | null,
    roster: [] as RosterEntry[],
    deaths: [] as DeathMsg[],
    loadout: null as string[] | null,
    inp: { forward: 0, right: 0, jump: false, crouch: false, sprint: false, fire: false, yaw: 0, slot: 0 },
    tapAt: -1,
  };
  for (const t of QUIET) room.onMessage(t, () => {});
  room.onMessage('ack', (a: AckMsg) => (st.ack = a));
  room.onMessage('cmdres', (m: CmdResMsg) => {
    st.res.push(m);
    log(`  reply ${m[0] ? 'ok' : 'NO'}: ${m[1]}`);
  });
  room.onMessage('cmdlog', (m: CmdLogMsg) => {
    st.logs.push(m);
    log(`  log: #${m[0]} ${m[1]}`);
  });
  room.onMessage('cheat', (m: CheatFlags) => (st.cheat = m));
  room.onMessage('match', (m: MatchMsg) => (st.match = m));
  room.onMessage('roster', (r: RosterEntry[]) => (st.roster = r));
  room.onMessage('death', (d: DeathMsg) => st.deaths.push(d));
  room.onMessage('loadout', (ids: string[]) => (st.loadout = ids));
  let seq = 0;
  const timer = setInterval(() => {
    const i = st.inp;
    seq++;
    const jumpPressed = st.tapAt === seq;
    room.send('in', encodeInput(seq, { forward: i.forward, right: i.right, jump: i.jump || jumpPressed, crouch: i.crouch, sprint: i.sprint, ads: false, yaw: i.yaw }, jumpPressed, 0, { fire: i.fire, reload: false, toggleMode: false, slot: i.slot, renderTick: 0}));
  }, 1000 / 60);
  return {
    st,
    get seq() { return seq; },
    /** Press jump on a tick `ticks` from now. */
    tap(ticks = 1) { st.tapAt = seq + ticks; },
    cmd: (text: string) => { log(`> ${text}`); room.send('cmd', text); },
    /** The host skips the warmup (the match starts after its countdown). */
    start: () => room.send('wstart'),
    stop: () => clearInterval(timer),
  };
}
const flying = (p: ReturnType<typeof player>) => ((p.st.ack?.[1].f ?? 0) & 32) !== 0;
const vel = (p: ReturnType<typeof player>) => p.st.ack![1];

// ---- 1. cheats off
{
  const room = await client.create('match', { ...base });
  const p = player(room);
  await wait(500);
  p.cmd('/fly');
  await wait(400);
  check(p.st.res.some((r) => r[0] === 0 && /off/i.test(r[1])) && !p.st.cheat, 'no cheats: /fly refused');
  p.stop();
  await room.leave();
}

// ---- 1b. cheats for the host only
{
  const room = await client.create('match', { ...base, cheats: 'host' });
  const host = player(room);
  const other = await client.joinById(room.roomId, { playerName: 'Guest' });
  const guest = player(other);
  await wait(800);
  check(host.st.match?.cheats === true && host.st.match?.cheatsHost === true, 'match says cheats on, host only');
  guest.cmd('/fly');
  await wait(400);
  check(guest.st.res.some((r) => r[0] === 0 && /only the host/i.test(r[1])) && !guest.st.cheat, 'host-only: the guest is refused');
  host.cmd('/fly');
  await wait(400);
  check(!!host.st.cheat?.fly && guest.st.logs.some((l) => /\/fly on/.test(l[1])), 'host-only: the host flies, and the guest sees it in the log');
  host.stop();
  guest.stop();
  await other.leave();
  await room.leave();
}

// ---- 2. a match with cheats
{
  const room = await client.create('match', { ...base, cheats: true });
  const p = player(room);
  await wait(800);
  check(p.st.match?.cheats === true, 'match says cheats on');
  p.cmd('/help');
  await wait(300);
  check(p.st.res.filter((r) => r[0]).length === 2 && p.st.res.some((r) => r[1].includes('/creative')), '/help: two lines (you + host), /creative listed');
  p.cmd('/nope');
  await wait(300);
  check(p.st.res.some((r) => !r[0] && /no \/nope/i.test(r[1])), 'unknown command refused');

  // flight, from the open street (a spawn can have a roof over it)
  room.send('put', [-3, 0.1, -32]);
  await wait(1500); // settle on the ground
  p.cmd('/fly');
  await wait(800);
  check(!!p.st.cheat?.fly && p.st.logs.some((l) => l[1] === '/fly on'), '/fly on (flags + log)');
  const y0 = p.st.ack![1].y;
  p.tap(1);
  await wait(150);
  p.tap(1);
  await wait(200);
  check(flying(p), 'double-tap jump: flying');
  p.st.inp.jump = true;
  await wait(1500);
  p.st.inp.jump = false;
  const vy = vel(p).vy;
  check(p.st.ack![1].y > y0 + 6, `holding jump rises (${(p.st.ack![1].y - y0).toFixed(1)} m up, vy ${vy.toFixed(2)} near 7.5 before release)`);
  await wait(600);
  check(flying(p) && Math.abs(vel(p).vy) < 0.5, `let go: hovers (vy ${vel(p).vy.toFixed(2)})`);
  p.st.inp.forward = 1;
  await wait(2500);
  const h1 = Math.hypot(vel(p).vx, vel(p).vz);
  check(Math.abs(h1 - 10.89) < 1.5 || h1 < 10.89, `fly speed ${h1.toFixed(2)} m/s (Minecraft ~10.9, less if a wall is in the way)`);
  p.st.inp.forward = 0;
  // Timed in sim ticks (the acked input), not wall time: Windows timers send inputs slower than 60 Hz.
  const ackAt = async (n: number) => { while (p.st.ack![0] < n) await wait(20); };
  const rel = p.seq;
  await ackAt(rel + 90);
  const drift = Math.hypot(vel(p).vx, vel(p).vz);
  await ackAt(rel + 180);
  const drift3 = Math.hypot(vel(p).vx, vel(p).vz);
  // Minecraft: x0.91 per 1/20 s → after 1.5 s about 6 % of the speed is left, after 3 s about 0.4 %.
  check(Math.abs(drift - h1 * 0.91 ** 30) < 0.25 && drift3 < 0.15, `let go: glides (${drift.toFixed(2)} m/s after 1.5 s, expected ${(h1 * 0.91 ** 30).toFixed(2)}; ${drift3.toFixed(2)} after 3 s)`);
  p.st.inp.crouch = true;
  await wait(3500);
  p.st.inp.crouch = false;
  check(!flying(p) && ((p.st.ack![1].f & 1) !== 0), 'crouch sinks; touching the ground ends flight');

  p.cmd('/creative');
  await wait(400);
  check(!!p.st.cheat && p.st.cheat.god && p.st.cheat.fly, '/creative: god and fly on');
  p.cmd('/creative');
  await wait(400);
  check(!!p.st.cheat && !p.st.cheat.god && !p.st.cheat.fly, '/creative again: both off');
  p.cmd('/fly');
  await wait(300);
  p.cmd('/creative');
  await wait(400);
  check(!!p.st.cheat?.god && p.st.cheat.fly, '/creative with only fly on: both on');
  p.cmd('/creative');
  await wait(300);
  p.cmd('/speed 2');
  await wait(300);
  check(p.st.cheat?.speed === 2, '/speed 2');
  p.cmd('/speed');
  await wait(300);
  check(p.st.cheat?.speed === 1, '/speed: back to 1');

  p.cmd('/give long');
  await wait(300);
  check(p.st.loadout?.[0] === 'longbow', `/give long → ${p.st.loadout?.join(', ')}`);
  p.cmd('/give hand cannon');
  await wait(300);
  check(p.st.loadout?.[1] === 'handcannon', `/give hand cannon → ${p.st.loadout?.join(', ')}`);
  p.cmd('/give kv47');
  await wait(300);
  check(p.st.res.some((r) => !r[0]), '/give for a gun there is not: refused');
  p.st.inp.slot = 0;
  await wait(800);
  const mag0 = p.st.ack![3];
  p.st.inp.fire = true;
  await wait(2500);
  p.st.inp.fire = false;
  await wait(200);
  check(p.st.ack![3] === mag0 && mag0 > 0, `the magazine stays ${mag0} after 2.5 s of fire (now ${p.st.ack![3]})`);
  p.cmd('/god');
  await wait(300);
  check(!!p.st.cheat?.god, '/god on');
  p.cmd('/heal');
  await wait(300);

  p.cmd('/time 1');
  await wait(400);
  check(!!p.st.match && Math.abs(p.st.match.remaining - 60) < 2, `/time 1 → ${p.st.match?.remaining.toFixed(0)} s left`);

  p.cmd('/bots easy');
  await wait(800);
  const bots = () => p.st.roster.filter((r) => r.bot);
  check(bots().length === 3, `/bots easy fills: ${bots().length} bots`);
  p.cmd('/addbot');
  await wait(300);
  check(p.st.res.some((r) => !r[0] && /full/.test(r[1])), '/addbot when full: refused');
  p.cmd('/freeze');
  await wait(300);
  check(p.st.logs.some((l) => l[1] === '/freeze on'), '/freeze on');
  const b = bots()[0]!;
  p.cmd(`/tp ${b.name.slice(4, 7)}`);
  await wait(400);
  check(p.st.logs.some((l) => l[1].startsWith('/tp to')), `/tp to ${b.name}`);
  p.cmd(`/kick ${b.name}`);
  await wait(400);
  check(!p.st.roster.some((r) => r.id === b.id), `/kick ${b.name}`);
  p.cmd('/kickbots');
  await wait(400);
  check(bots().length === 0, '/kickbots: none left');
  p.cmd('/addbot');
  await wait(400);
  check(bots().length === 1, '/addbot: one bot');

  p.cmd('/kill');
  await wait(400);
  check(p.st.deaths.some((d) => d.weapon === 'suicide'), '/kill');
  p.start(); // (there's nothing to end in the warmup)
  await wait(5500);
  p.cmd('/end');
  await wait(400);
  check(p.st.match?.phase === 'results' && !p.st.match.awards, '/end: results, no awards');
  p.cmd('/restart');
  await wait(400);
  check(p.st.match?.phase === 'playing', '/restart');
  p.stop();
  await room.leave();
}

log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
