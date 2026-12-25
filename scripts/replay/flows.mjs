// The roads into and out of a replay that aren't the straight one: leaving early, a second match in the same room, watching,
// a tab that died, broken files, and what recording costs.   node scripts/replay/flows.mjs [url] [tab]  (tab: only the tab that died)
import { PLAY, openChrome, sleep } from './chrome.mjs';

const url = process.argv[2] ?? 'http://localhost:5194/', only = process.argv[3];
const c = await openChrome(url);
let bad = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) bad++; };
const list = () => c.ev('blockopsReplays.store.list()');
const until = async (js, secs) => { for (let i = 0; i < secs * 4; i++) { if (await c.ev(js)) return true; await sleep(250); } return false; };
const watch = (id) => c.ev(`(async () => { await blockopsReplays.watch(${JSON.stringify(id)}); return [blockops.replaying, document.querySelector('.rp-note').textContent]; })()`);
const usual = { map: 'saffron', time: 'day', players: 8 };
const leave = `(async () => { clearInterval(window.hand); await blockops.leave(); })()`;
try {
  await c.ev(PLAY);
  if (!only) await most();
  await died();
  check(![...c.said.keys()].some((s) => /EXCEPTION/.test(s)), 'without a single error');
} finally { await c.close(); }
process.exit(bad ? 1 : 0);

async function most() {
  // Off until you ask for it
  await c.ev(`playMatch(${JSON.stringify({ ...usual, secs: 600 })}).then(() => { blockops.settings.recordReplays = false; })`);
  await sleep(18000);
  check(await c.ev('!blockops.rec'), 'nothing is recorded with the switch off');
  // Switched on in the middle: from there
  await c.ev('blockops.settings.recordReplays = true');
  await sleep(24000);
  // What it costs, in the real page
  const cost = await c.ev(`(async () => { const r = blockops.rec, t = [0, 0, 0]; const a = r.tick.bind(r), b = r.message.bind(r), k = r.cut.bind(r); let n = 0, worst = 0;
    r.tick = (...x) => { const q = performance.now(); a(...x); const d = performance.now() - q; t[0] += d; n++; worst = Math.max(worst, d); }; r.message = (...x) => { const q = performance.now(); b(...x); t[1] += performance.now() - q; };
    await new Promise((d) => setTimeout(d, 25000)); return { ms: (t[0] + t[1]) / n * 60, worst, n }; })()`);
  check(cost.ms < 5, `recording costs ${cost.ms.toFixed(2)} ms of work per second of play, ${(cost.ms / 60).toFixed(3)} ms a frame; the most at once ${cost.worst.toFixed(1)} ms (a chunk going out)`);
  await c.ev(leave);
  await sleep(1200);
  let l = await list();
  check(l.length === 1 && l[0].result === null && l[0].opens > Date.now() + 60e3, `left early: it's kept, and opens when the match ends (${Math.round((l[0]?.opens - Date.now()) / 1000)} s from now)`);
  const no = await watch(l[0].id);
  check(!no[0] && /still going on/.test(no[1]), `it can't be watched before: "${no[1]}"`);
  await c.ev(`blockopsReplays.store.remove(${JSON.stringify(l[0].id)})`);

  // Two matches in one room, and one more nobody gets to see
  await c.ev(`playMatch(${JSON.stringify({ ...usual, secs: 25 })})`);
  await until('blockops.rec?.t > 60', 30);
  check((await list()).every((m) => m.live), 'while it is on, it is only "being recorded"');
  await until(`blockops.s?.net?.match?.phase === 'results'`, 60);
  await until('!blockops.rec', 20);
  await until(`blockops.s?.net?.match?.phase === 'playing' && blockops.rec?.t > 60`, 60);
  await sleep(17000);
  // You go and watch the others: your eyes end there
  await c.ev('blockops.session.toggleSpec()');
  await sleep(2500);
  check(await c.ev('blockops.session.spectating && !blockops.rec'), "watching somebody else isn't recorded");
  await c.ev(leave);
  await sleep(1200);
  l = await list();
  check(l.length === 2 && l.filter((m) => m.result && m.opens === 0).length === 1, `two matches in one room are two replays (${l.map((m) => `${(m.ticks / 60).toFixed(0)} s${m.result ? '' : ', left'}`).join('; ')})`);

  // Joined and left again: not worth keeping
  await c.ev(`playMatch(${JSON.stringify({ ...usual, secs: 600 })})`);
  await sleep(5000);
  await c.ev(leave);
  await sleep(1000);
  check((await list()).length === 2, 'five seconds of a match are thrown away');

  // Files
  const good = l.find((m) => m.opens === 0);
  const files = await c.ev(`(async () => { const s = blockopsReplays.store, { name, blob } = await s.toFile(${JSON.stringify(good.id)}), out = { name, size: blob.size }; await s.remove(${JSON.stringify(good.id)});
    out.id = await s.fromFile(blob); const b = new Uint8Array(await blob.arrayBuffer()), tries = { text: new Blob(['hello there, this is a letter']), cut: new Blob([b.slice(0, b.length >> 1)]), noise: new Blob([b.slice(0, 16), crypto.getRandomValues(new Uint8Array(4000))]) };
    for (const k in tries) out[k] = await s.fromFile(tries[k]).then(() => 'TOOK IT', (e) => e.message); return out; })()`);
  check(files.id === good.id, `"${files.name}" (${(files.size / 1024).toFixed(0)} KB) out and in again`);
  check(['text', 'cut', 'noise'].every((k) => files[k] !== 'TOOK IT'), `broken files are turned down: ${files.text} / ${files.cut} / ${files.noise}`);
  // A file with markup for a name
  const evil = await c.ev(`(async () => { const { pack, unpack, readChunk } = await import('/src/replay/format.ts'); const { blob } = await blockopsReplays.store.toFile(${JSON.stringify(good.id)}); const b = new Uint8Array(await blob.arrayBuffer()), f = unpack(b.subarray(16));
    const bang = '<img src=x onerror="window.HACKED=1">'; f.meta.id = 'evil-evil-evil'; f.meta.name = bang; f.meta.marks.forEach((m) => { m.who = bang; m.weapon = bang; });
    f.chunks = await Promise.all(f.chunks.map(async (z) => { const raw = new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()), k = unpack(raw), key = unpack(k.key); key.roster.forEach((r) => (r.name = bang)); k.key = pack(key); return new Uint8Array(await new Response(new Blob([pack(k)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()); }));
    const id = await blockopsReplays.store.fromFile(new Blob([b.slice(0, 16), pack(f)])); await blockopsReplays.watch(id); const shown = [...blockops.session.roster.values()][0].name; await blockops.replay.seek(600); blockops.replay.board = true; blockops.replay.redraw(); await new Promise((r) => setTimeout(r, 1200)); return [blockops.replaying, !!window.HACKED, shown]; })()`);
  check(evil[0] && !evil[1], `a file with a script for a name shows "${evil[2]}" and runs nothing`);
  await c.ev(`document.querySelector('.ry-back').click()`);
  await sleep(1500);
  check(await c.ev(`!blockops.inMatch && !document.getElementById('replay') && !document.querySelector('.rp-tab').hidden`), 'REPLAYS takes you back to the list');

}

async function died() {
  // A tab that died in the middle: what there is of it can be watched once the match is over
  await c.ev(`playMatch(${JSON.stringify({ ...usual, secs: 40 })})`);
  await until('blockops.rec?.t > 1260', 60);
  await sleep(500);
  await c.ev('window.onbeforeunload = null; blockops.settings.recordReplays');
  await c.send('Page.navigate', { url: 'about:blank' });
  await sleep(1000);
  await c.send('Page.navigate', { url });
  await until('!!(window.blockops && window.blockopsReplays)', 40);
  const left = (await list()).find((m) => m.live || m.ticks === 1200);
  check(!!left?.live, 'a tab that died leaves its recording, still locked');
  await sleep(62000);
  const back = (await list()).find((m) => m.id === left?.id);
  check(back && !back.live && (await watch(back.id))[0], `a minute later it can be watched (${(back?.ticks / 60).toFixed(0)} s of it)`);
  await c.ev('blockops.leave()');
}
