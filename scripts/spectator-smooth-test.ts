/**
 * First-person spectating on a bad connection (docs/design/SPECTATOR.md, "Smooth on a bad connection").
 *   npx tsx scripts/spectator-smooth-test.ts [port=2568]
 * Private hosted room on the dev server. Ann walks in a slow circle (60 inputs a second); Ben watches her in first
 * person. Lag is faked: Ann's inputs leave in bursts (uneven uplink), Ben's states arrive in bursts (uneven downlink).
 * The states Ben got (and when) are then played back frame by frame at 60 fps two ways:
 *   old: server ticks, 100 ms back (before this change);
 *   new: Ann's own clock (seq), with the adaptive watcher delay (RemotePlayers.WATCH, Game.specSampleAt).
 * Reported per case: frames where the view froze while she was walking, the worst frame-to-frame jump, how uneven the
 * motion is (p95 of the change in step), and the delay.
 * The playback is a copy of the client's maths (kept in step with RemotePlayers / Game by hand), so this checks the
 * method on real server output; the browser itself is checked by eye with ?lag= / ?jitter=.
 */
import { Client, type Room } from '@colyseus/sdk';
import { encodeInput, type RosterEntry, type SpecStateMsg } from '@blockops/shared';

const [port = '2568'] = process.argv.slice(2);
const client = new Client(`http://localhost:${port}`);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const QUIET = ['ack', 'shot', 'hit', 'dmg', 'killcam', 'boom', 'flash', 'nades', 'mods', 'tune', 'pong', 'chat', 'skin', 'skins', 'strike', 'votes', 'migrate', 'welcome', 'pings', 'match', 'loadout', 'death', 'cheat', 'cmdres', 'cmdlog', 'snap', 'spawn', 'notice', 'spec', 'spechit', 'specdmg', 'zsnap'];
const TICK_MS = 1000 / 60;

/** In order, each one held `base + random * spread` ms (a connection with uneven delay). */
function lane(base: number, spread: number) {
  let due = 0;
  return (fn: () => void) => {
    const now = performance.now();
    due = Math.max(due, now + base + Math.random() * spread);
    setTimeout(fn, due - now);
  };
}

interface Rec { at: number; m: SpecStateMsg }

async function record(upSpread: number, downSpread: number, ms: number): Promise<Rec[]> {
  const opts = { maxPlayers: 2, map: 'saffron', timeLimit: 10, killLimit: 50, maxHp: 100, hosted: true, roomName: 'smooth test', playerName: 'Ann' };
  const ann = await client.create('match', opts);
  for (const t of QUIET) ann.onMessage(t, () => {});
  let roster: RosterEntry[] = [];
  ann.onMessage('roster', (r: RosterEntry[]) => (roster = r));
  const up = lane(upSpread ? 30 : 0, upSpread);
  // Like the game: a fixed 60 Hz step on the clock (as many inputs as time has passed), not one per timer fire.
  let seq = 0, yaw = 0;
  const t0 = performance.now();
  const walk = setInterval(() => {
    const due = Math.floor((performance.now() - t0) / TICK_MS);
    while (seq < due) {
      seq++;
      yaw += 0.6 / 60;
      const cmd = encodeInput(seq, { forward: 1, right: 0, jump: false, crouch: false, sprint: false, ads: false, yaw }, false, 0, { fire: false, reload: false, toggleMode: false, slot: 0, renderTick: 0 });
      if (upSpread) up(() => ann.send('in', cmd));
      else ann.send('in', cmd);
    }
  }, 4);
  await wait(800);
  const annId = roster.find((r) => r.name === 'Ann')!.id;
  const ben: Room = await client.joinById(ann.roomId, { playerName: 'Ben', spectate: true });
  for (const t of QUIET) ben.onMessage(t, () => {});
  ben.onMessage('roster', () => {});
  const recs: Rec[] = [];
  const down = lane(downSpread ? 30 : 0, downSpread);
  ben.onMessage('specst', (m: SpecStateMsg) => {
    if (downSpread) down(() => recs.push({ at: performance.now(), m }));
    else recs.push({ at: performance.now(), m });
  });
  await wait(300);
  ben.send('watch', [annId, 1]);
  await wait(ms);
  clearInterval(walk);
  await ben.leave();
  await ann.leave();
  return recs;
}

interface Result { frozen: number; maxJump: number; uneven: number; delayMs: number; frames: number }

/** Play `recs` back at 60 fps; `fresh` = the new method. */
function play(recs: Rec[], fresh: boolean): Result {
  const buf: SpecStateMsg[] = [];
  let i = 0, tickOffset: number | null = null, seqOff = NaN, seqEnv = NaN, delay = fresh ? 9 : 6, latePeak = 0;
  const W = { min: 9, max: 24, margin: 4, decay: 1.5, slow: 0.08, fast: 0.03 };
  const start = recs[0]!.at + 500, end = recs[recs.length - 1]!.at;
  const pos: [number, number, number][] = [];
  const speeds: number[] = [];
  let delaySum = 0;
  const dt = 1 / 60;
  for (let now = recs[0]!.at; now < end; now += dt * 1000) {
    for (; i < recs.length && recs[i]!.at <= now; i++) {
      const m = recs[i]!.m, at = recs[i]!.at / TICK_MS;
      const sample = m[0] - at;
      if (tickOffset === null) tickOffset = sample;
      else if (sample > tickOffset) tickOffset = fresh ? Math.min(sample, tickOffset + 0.1) : sample; // (60 states / s: 0.1 each)
      else tickOffset += (sample - tickOffset) * 0.02;
      if (!fresh) {
        buf.push(m);
        continue;
      }
      const d = m[17] - m[0];
      if (!(Math.abs(d - seqEnv) < 30)) seqOff = seqEnv = d;
      else {
        seqEnv = d > seqEnv ? d : seqEnv + (d - seqEnv) * 0.02;
        seqOff += Math.max(-0.1, Math.min(0.1, seqEnv - seqOff));
      }
      const late = at + tickOffset - (m[17] - seqOff);
      if (late > latePeak) latePeak = late;
      const last = buf[buf.length - 1];
      if (last && m[17] <= last[17]) {
        if (m[17] === last[17]) buf[buf.length - 1] = m;
        continue;
      }
      buf.push(m);
    }
    if (tickOffset === null || buf.length < 2) continue;
    if (fresh) {
      latePeak = Math.max(0, latePeak - dt * W.decay);
      const target = Math.min(W.max, Math.max(W.min, latePeak + W.margin));
      if (target > delay) delay = Math.min(target, delay + 60 * dt * W.slow);
      else delay = Math.max(target, delay - 60 * dt * W.fast);
    }
    const rt = now / TICK_MS + tickOffset - delay;
    const k = fresh ? 17 : 0;
    const r = fresh ? rt + seqOff : rt;
    let a = buf[0]!, c = buf[buf.length - 1]!, tMax = 1;
    if (r >= c[k]) {
      a = buf[buf.length - 2]!;
      tMax = fresh ? 1 + 3 / Math.max(1, c[k] - a[k]) : 1;
      if (!fresh) a = c;
    } else
      for (let j = 0; j < buf.length - 1; j++)
        if (buf[j]![k] <= r && buf[j + 1]![k] >= r) {
          a = buf[j]!;
          c = buf[j + 1]!;
          break;
        }
    let t = c[k] === a[k] ? 0 : (r - a[k]) / (c[k] - a[k]);
    t = Math.max(0, Math.min(tMax, t));
    if (now < start) continue;
    pos.push([a[2] + (c[2] - a[2]) * t, a[3] + (c[3] - a[3]) * t, a[4] + (c[4] - a[4]) * t]);
    speeds.push(a[16]);
    delaySum += delay * TICK_MS;
  }
  const steps: number[] = [];
  for (let j = 1; j < pos.length; j++) steps.push(Math.hypot(pos[j]![0] - pos[j - 1]![0], pos[j]![2] - pos[j - 1]![2]));
  let frozen = 0;
  for (let j = 0; j < steps.length; j++) if (speeds[j + 1]! > 1 && steps[j]! < (speeds[j + 1]! * dt) * 0.25) frozen++;
  const accel = steps.slice(1).map((s, j) => Math.abs(s - steps[j]!)).sort((x, y) => x - y);
  const typical = (speeds.reduce((x, y) => x + y, 0) / speeds.length) * dt;
  return {
    frozen,
    maxJump: Math.max(...steps) / typical,
    uneven: (accel[Math.floor(accel.length * 0.95)] ?? 0) / typical,
    delayMs: delaySum / pos.length,
    frames: steps.length,
  };
}

const CASES: [string, number, number][] = [
  ['good connections', 0, 0],
  ['watched player uneven (+30..150 ms)', 120, 0],
  ['watcher uneven (+30..150 ms)', 0, 120],
  ['both uneven', 120, 120],
];
const fmt = (r: Result) =>
  `frozen ${String(r.frozen).padStart(3)} / ${r.frames} frames, worst jump ${r.maxJump.toFixed(1)}x a step, uneven ${r.uneven.toFixed(2)}, delay ${Math.round(r.delayMs)} ms`;
let fails = 0;
for (const [name, up, down] of CASES) {
  const recs = await record(up, down, 6000);
  const o = play(recs, false), n = play(recs, true);
  console.log(`\n${name} (${recs.length} states)`);
  console.log(`  old  ${fmt(o)}`);
  console.log(`  new  ${fmt(n)}`);
  // New: hardly ever frozen (under 2% of frames), and no worse than the old way on the same states. (Walking into a
  // wall is a real jump in her motion, so jumps are judged against the old way, not an absolute number.)
  const ok = n.frozen <= Math.max(2, n.frames * 0.02) && n.maxJump <= Math.max(2, o.maxJump) && n.uneven <= Math.max(0.5, o.uneven) && n.delayMs < 420;
  if (!ok) fails++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}`);
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
