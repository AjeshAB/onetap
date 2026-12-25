// Is everything as before after a replay and a clip? A replay has a clock of its own, which runs ahead of the real one: anything the game
// remembers from it ("this player's last shot was at ...") is in the future afterwards. (Owner, 2026-12-24: gun sounds were lost in the
// match after an export.) Watches a replay, makes a clip, leaves, plays a match, and listens in on what the game asks its sounds for.
//   node scripts/replay/after.mjs [url]
import { PLAY, openChrome, sleep } from './chrome.mjs';

const c = await openChrome(process.argv[2] ?? 'http://localhost:5194/');
let bad = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) bad++; };
const until = async (js, secs) => { for (let i = 0; i < secs * 4; i++) { if (await c.ev(js)) return true; await sleep(250); } return false; };
const record = async (map, time, secs) => {
  await c.ev(`playMatch(${JSON.stringify({ map, time, players: 8, secs })})`);
  await until('TRUE_N > 60 && !blockops.rec', secs + 40);
  await c.ev('clearInterval(window.hand); blockops.leave()');
  await sleep(1500);
  const m = (await c.ev('blockopsReplays.store.list()'))[0];
  if (m.map !== map || m.opens) throw new Error(`the ${map} match did not finish (connection lost?)`);
  return m.id;
};
/** Every time somebody else pulled the trigger in `secs`, and how many of those were heard. */
const LISTEN = `window.listen = async (secs) => { const g = blockops, s = g.sfx, n = { shots: 0, heard: 0 }, last = {}; const a = g.remoteShot.bind(g), b = s.shotAt.bind(s);
  g.remoteShot = (id, m) => { const t = performance.now(); if (!(t - last[id] < 30)) { n.shots++; last[id] = t; } a(id, m); }; s.shotAt = (...x) => { n.heard++; b(...x); };
  await new Promise((r) => setTimeout(r, secs * 1000)); delete g.remoteShot; delete s.shotAt; return n; };`;
/** Every number the game holds that is a moment after now, though none can be: what a replay's clock left behind. */
const FUTURE = `window.future = (ahead) => { const now = performance.now(), from = now + 15000, to = now + ahead + 60000, out = [], seen = new Set(); const skip = /^(perf|renderer|scene|camera|physics|map|input|losSession|campaign)$/; // (losSession: the last session itself, only ever compared with; a campaign's look is full of colours, which are numbers too)
  const walk = (o, path, deep) => { if (!o || typeof o !== 'object' || seen.has(o) || deep > 7 || ArrayBuffer.isView(o) || o instanceof Node || o instanceof AudioNode || o.isObject3D || o.isMaterial || o.isBufferGeometry || o.isTexture) return; seen.add(o);
    const look = (k, v) => { if (typeof v === 'number') { if (v > from && v < to || v * 1000 > from && v * 1000 < to && /^(duckTill|nextLook|since|astray|steadied|clubStep)$/.test(String(k))) out.push(path + '.' + String(k) + ' = +' + Math.round((v > from ? v : v * 1000) - now) + ' ms'); } else walk(v, path + '.' + String(k), deep + 1); };
    if (o instanceof Map) { for (const [k, v] of o) look(typeof k === 'object' ? '?' : k, v); return; } if (o instanceof Set) return;
    for (const k of Object.keys(o)) if (!skip.test(k)) { let v; try { v = o[k]; } catch { continue; } look(k, v); } };
  walk(blockops, 'game', 0); return out; };`;
try {
  await c.ev(PLAY); await c.ev(LISTEN); await c.ev(FUTURE);
  const id = await record('saffron', 'day', 35);
  await c.ev(`playMatch(${JSON.stringify({ map: 'saffron', time: 'day', players: 12, secs: 600 })})`);
  await sleep(6000);
  const before = await c.ev('listen(20)');
  await c.ev('clearInterval(window.hand); blockops.leave()');
  await sleep(1000);
  console.log('a match before any replay:', before);

  // A replay with some jumping about, and a clip out of the middle of it, by the buttons
  await c.ev(`blockopsReplays.watch('${id}')`);
  await sleep(1500);
  for (const t of [900, 300, 1200, 100, 1000]) await c.ev(`blockops.replay.seek(${t})`);
  await c.ev(`document.querySelector('[data-a=clip]').click(); document.querySelector('[data-a=make]').click()`);
  await sleep(1500);
  await until(`document.querySelector('.ry-making').hidden`, 90);
  check(await c.ev(`/Saved/.test(document.querySelector('.ry-said').textContent)`), 'a clip was made');
  await c.ev(`blockops.replay.setPaused(false)`);
  await sleep(1500);
  const ahead = await c.ev('blockops.replay.clock.now - performance.now()');
  await c.ev(`document.querySelector('.ry-back').click()`);
  await sleep(1500);
  const left = await c.ev(`future(${ahead})`);
  check(!left.length, `nothing the game remembers is in the future (the replay's clock was ${(ahead / 1000).toFixed(0)} s ahead)${left.length ? ': ' + left.join(', ') : ''}`);
  check(await c.ev(`!document.querySelector('#killfeed .kf') && !document.querySelector('#hud .show:not(#hitmarker)')`), 'no kill feed or toast is left hanging');
  const audio = await c.ev(`({ state: blockops.sfx.ctx.state, held: blockops.sfx.held, hushed: blockops.sfx.hushed, master: +blockops.sfx.master.gain.value.toFixed(3), volume: blockops.sfx.volume, timers: [setTimeout, clearTimeout].every((f) => /native/.test(f.toString())) || 'bound' })`);
  check(audio.state === 'running' && !audio.held && !audio.hushed && Math.abs(audio.master - audio.volume) < 0.001, `the sound is on, at your volume ${JSON.stringify(audio)}`);

  await c.ev(`playMatch(${JSON.stringify({ map: 'saffron', time: 'day', players: 12, secs: 600 })})`);
  await sleep(6000);
  const after = await c.ev('listen(20)');
  await c.ev('clearInterval(window.hand); blockops.leave()');
  const share = (n) => n.heard / Math.max(1, n.shots);
  console.log('the match after it:', after);
  check(share(after) > 0.97, `other people's shots are heard (${(share(before) * 100).toFixed(0)}% before the replay, ${(share(after) * 100).toFixed(0)}% after it)`);

  check(![...c.said.keys()].some((s) => /EXCEPTION/.test(s)), 'without a single error');
} finally { await c.close(); }
process.exit(bad ? 1 : 0);
