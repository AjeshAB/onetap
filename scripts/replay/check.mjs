// Does a replay show what happened? Plays a real match with bots in Chrome, writes down what is true after every tick, then
// watches the recording and compares, played straight through and jumped about in.
//   node scripts/replay/check.mjs <outDir> [map=saffron] [secs=60] [players=8] [url=http://localhost:5194/]
// Needs the dev client and server up (docs/design/REPLAYS.md, "Trying it"). Its own private room, never Quick Play.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { PLAY, openChrome, sleep } from './chrome.mjs';

const [out = 'replay-check', map = 'saffron', secs = '60', players = '8', url = 'http://localhost:5194/'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const c = await openChrome(url);
let bad = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) bad++; };
try {
  const pick = { saffron: 'day', afterhours: 'night' }[map];
  await c.ev(PLAY);
  await c.ev(`playMatch(${JSON.stringify({ map, time: pick, players: +players, secs: +secs })})`);
  const cost = [];
  for (let i = 0, over = false; i < +secs + 90 && !over; i++) {
    await sleep(1000);
    if (i % 5 === 0) cost.push(await c.ev('[blockops.rec?.t ?? 0, TRUE_N, blockops.s?.net?.match?.phase, blockops.s?.net?.match?.warmup ?? 0].join()'));
    over = await c.ev(`TRUE_N > 60 && !blockops.rec`);
    if (i === 25) await c.shot(join(out, 'live.jpg'));
  }
  console.log('recorded', cost.at(-1));
  await c.ev('clearInterval(window.hand); blockops.leave()');
  await sleep(1500);
  const list = await c.ev('blockopsReplays.store.list()'), m = list[0];
  console.log(JSON.stringify({ ...m, marks: m.marks.length }), '\nmarks:', m.marks.map((k) => `${(k.t / 60).toFixed(0)}s ${k.kind} ${k.who}${k.multi > 1 ? ' x' + k.multi : ''}`).join(', '));
  check(list.length === 1 && !m.live && m.opens === 0, 'one match, one replay, open to watch');
  check(m.ticks - (await c.ev('+Object.keys(TRUTH).at(-1)')) === 1, `every tick is in it (${m.ticks})`);

  // Play it all, as fast as it goes, and compare every tick
  await c.ev('blockopsReplays.watch(' + JSON.stringify(m.id) + ')');
  await c.ev(`(() => { const rp = blockops.replay; rp.setPaused(true); window.shown = () => rp.clock.run(rp.clock.now, () => look2(blockops, blockops.s)); window.compare = (t, a) => { const b = TRUTH[t], far = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); if (!b) return null;
    const d = { t, me: far(a.f, b.f), yaw: Math.abs(a.yaw - b.yaw), them: 0, lag: 0, who: 0, same: {} };
    for (const id of new Set([...Object.keys(a.r), ...Object.keys(b.r)])) { if (!a.r[id] || !b.r[id]) { d.who++; continue; } /* (the live game draws them when a frame comes, late or not: the same path, up to 100 ms sooner or later) */ let best = 1e9, lag = 0; for (let k = -6; k <= 6; k++) { const p = TRUTH[t + k]?.r[id]; if (!p) continue; const e = far(a.r[id], p) + Math.abs(k) * 1e-4; if (e < best) { best = e; lag = k; } } d.them = Math.max(d.them, best); if (Math.abs(lag) > Math.abs(d.lag)) d.lag = lag; }
    for (const k of ['alive', 'mag', 'slot', 'gun', 'parts', 'score', 'feed', 'card']) if (a[k] !== b[k]) d.same[k] = [a[k], b[k]];
    for (const id in a.theirs) { const p = a.theirs[id]; if (b.theirs[id] && ![-6, -3, 0, 3, 6].some((k) => TRUTH[t + k]?.theirs[id] === p)) d.same.theirs = [b.theirs[id], p]; }
    if (JSON.stringify(a.cargo) !== JSON.stringify(b.cargo)) d.same.cargo = [a.cargo, b.cargo];
    if (Math.abs(a.hp - b.hp) > 0.11) d.same.hp = [a.hp, b.hp]; if (Math.abs(a.left - b.left) > 0.3) d.same.left = [a.left, b.left]; if (Math.abs(a.reload - b.reload) > 0.002) d.same.reload = [a.reload, b.reload];
    return d; };
    window.tally = (all) => { const n = {}, first = {}; for (const d of all) for (const k in d.same) { n[k] = (n[k] ?? 0) + 1; first[k] ??= [d.t, ...d.same[k]]; }
      const s = (f) => all.map(f).sort((p, q) => p - q), q = (v, k) => +(v[Math.floor((v.length - 1) * k)] ?? 0).toFixed(4); const me = s((d) => d.me), th = s((d) => d.them), lag = s((d) => Math.abs(d.lag)), yaw = s((d) => d.yaw);
      return { ticks: all.length, me: [q(me, 0.5), q(me, 1)], yaw: q(yaw, 1), them: [q(th, 0.5), q(th, 0.99), q(th, 1)], lagTicks: [q(lag, 0.5), q(lag, 0.99)], who: all.reduce((p, d) => p + d.who, 0), differ: n, first }; }; })()`);
  const straight = await c.ev(`(async () => { const rp = blockops.replay, all = []; await rp.seek(0); const t0 = performance.now(); const at0 = rp.at; while (rp.at < rp.length) { const t = rp.at; rp.step(false); const gun = blockops.gunComing(); if (gun) await gun; const d = compare(t, shown()); if (d) all.push(d); } return { ...tally(all), msPerTick: +((performance.now() - t0) / (rp.length - at0)).toFixed(3) }; })()`);
  console.log('straight through:', JSON.stringify(straight, null, 1));
  const n = straight.ticks, few = (k, share) => (straight.differ[k] ?? 0) <= n * share;
  check(straight.me[1] < 0.02 && straight.yaw < 0.001, 'you are where you were, looking where you looked');
  check(straight.them[0] < 0.06 && straight.them[1] < 0.2 && straight.lagTicks[0] <= 2, 'so is everybody else'); // (6 cm: half a tick of running, the worst of everyone at each tick)
  check(['alive', 'mag', 'slot', 'gun'].every((k) => few(k, 0.002)), 'your gun and your life are the same, tick for tick');
  check(few('parts', 0.002) && few('theirs', 0.01) && (await c.ev(`new Set(Object.values(TRUTH).map((x) => x.parts)).size`)) > 3, 'the parts on your gun and theirs, and your laser or light on or off');
  check(few('score', 0.01) && few('feed', 0.02) && few('card', 0.01) && few('hp', 0.01) && few('left', 0.02), 'so are the score, the clock, the feed and the killcam card');

  // Jumping: anywhere, both ways, it must look the same as having watched up to there
  const jumps = await c.ev(`(async () => { const rp = blockops.replay, all = [], ms = []; let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 40; i++) { const t = Math.floor(rnd() * (rp.length - 5)); const t0 = performance.now(); await rp.seek(t); ms.push(performance.now() - t0); const d = compare(rp.at - 1, shown()); if (d) all.push(d); }
    ms.sort((a, b) => a - b); return { ...tally(all), ms: [ms[20], ms[39]].map(Math.round) }; })()`);
  console.log('40 jumps:', JSON.stringify(jumps, null, 1));
  check(jumps.me[1] < 0.02 && jumps.them[0] < 0.05 && jumps.them[2] < 0.6 && jumps.who <= 2, 'after a jump everybody stands where they stood');
  check(['alive', 'mag', 'slot', 'gun', 'parts', 'score', 'card'].every((k) => !jumps.differ[k]), 'and everything else is as it was');
  check(jumps.ms[1] < 1500, `a jump takes ${jumps.ms[0]} ms, at worst ${jumps.ms[1]}`);

  // Pictures: the moment before each of the first kills
  let i = 0;
  for (const k of m.marks.slice(0, 4)) {
    await c.ev(`blockops.replay.seek(${k.t + 6})`);
    await sleep(400);
    await c.shot(join(out, `${++i}-${k.kind}.jpg`));
  }
  // At its own speed
  const smooth = await c.ev(`(async () => { const rp = blockops.replay; await rp.seek(60); const t = [], step = rp.step.bind(rp); rp.step = (d) => { t.push(performance.now()); step(d); }; rp.setPaused(false); const a = rp.at, t0 = performance.now(); await new Promise((r) => setTimeout(r, 4000)); rp.setPaused(true); rp.step = step; return { ticks: rp.at - a, secs: (performance.now() - t0) / 1000 }; })()`);
  check(Math.abs(smooth.ticks / smooth.secs - 60) < 3, `it plays at ${(smooth.ticks / smooth.secs).toFixed(1)} ticks a second`);
  await c.ev('blockops.leave()');
  await sleep(500);
  check(await c.ev('!blockops.replaying && !blockops.inMatch && Math.abs(performance.now() - performance.timeOrigin) > 0'), 'and out again');
  check(![...c.said.keys()].some((s) => /EXCEPTION|\[replay\]/.test(s)), 'without a single error');
} finally { await c.close(); }
process.exit(bad ? 1 : 0);
