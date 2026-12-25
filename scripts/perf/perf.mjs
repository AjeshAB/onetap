// Measures the real game in a headless Chrome (docs/PERFORMANCE.md, "Measuring"). Needs a page and a game server of your own:
//   apps/server: PORT=2582 npx tsx src/index.ts --dev      apps/client: VITE_SERVER_URL=http://127.0.0.1:2582 npx vite --port 5202 --strictPort
//
//   node scripts/perf/perf.mjs match <url> [secs] [--map saffron] [--parts] [--profile] [--alloc]
//                                                  16 of them, bots, in a private room: frame, script, graphics, triangles [median, 99%, most]; which functions take the time or fill the memory
//                                                  --parts (any of these): something on every gun, theirs and yours
//   node scripts/perf/perf.mjs long <url> [mins]   the same, a line a minute: does anything creep up?
//   node scripts/perf/perf.mjs stalls <url> [secs] every frame over 25 ms in a browser that has never run the game, and what changed on the page just before
//   node scripts/perf/perf.mjs sent <url> [secs]   what goes to the graphics card with every picture
import { launch, sleep } from './chrome.mjs';

const args = process.argv.slice(2), flag = (n) => args.includes(n) && args.splice(args.indexOf(n), 1).length > 0, value = (n, d) => (args.includes(n) ? args.splice(args.indexOf(n), 2)[1] : d);
const profile = flag('--profile'), alloc = flag('--alloc'), parts = flag('--parts'), map = value('--map', 'saffron');
const [what, url, ...rest] = args;
const say = (o) => Object.entries(o).forEach(([k, v]) => console.log(k.padEnd(12), Array.isArray(v) ? v.join(' / ') : typeof v === 'object' ? JSON.stringify(v) : v));
/** Time or bytes by function, its own and with everything it calls, from a profile's tree. */
const byFunction = (root, own, kids) => {
  const self = new Map(), all = new Map(), name = (f) => `${f.functionName || '(nameless)'} ${f.url.split('/').pop().split('?')[0]}:${f.lineNumber + 1}`;
  const walk = (n, on) => { const k = name(n.callFrame), first = !on.has(k), mine = own(n); if (first) on.add(k); let t = mine; for (const c of kids(n)) t += walk(c, on); if (first) { on.delete(k); all.set(k, (all.get(k) ?? 0) + t); } self.set(k, (self.get(k) ?? 0) + mine); return t; };
  const sum = walk(root, new Set());
  return { sum, self: [...self].sort((a, b) => b[1] - a[1]), all: [...all].sort((a, b) => b[1] - a[1]) };
};

const jobs = {
  async match(c) {
    await c.open(url);
    console.log('joined in', await c.ev(`P.join(${JSON.stringify({ map, parts })})`), 'ms');
    await c.ev('P.play(); 0');
    await sleep(4000);
    if (profile) { await c.send('Profiler.enable'); await c.send('Profiler.setSamplingInterval', { interval: 200 }); await c.send('Profiler.start'); }
    if (alloc) await c.send('HeapProfiler.startSampling', { samplingInterval: 32768, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    await c.ev('P.record(); 0');
    const secs = +(rest[0] ?? 60);
    await sleep(secs * 1000);
    const f = await c.ev('P.figures()');
    say(f);
    if (profile) {
      const { profile: p } = (await c.send('Profiler.stop')).result, own = new Map(), node = new Map(p.nodes.map((n) => [n.id, n]));
      p.samples.forEach((s, i) => own.set(s, (own.get(s) ?? 0) + p.timeDeltas[i] / 1000));
      const { self, all } = byFunction(p.nodes[0], (n) => own.get(n.id) ?? 0, (n) => (n.children ?? []).map((i) => node.get(i)));
      for (const [title, l] of [['by itself', self], ['with what it calls', all]]) console.log(`\nms a frame, ${title}:\n` + l.slice(0, 40).map(([k, v]) => `  ${(v / f.frames).toFixed(4)}  ${k}`).join('\n'));
    }
    if (alloc) {
      const { profile: p } = (await c.send('HeapProfiler.stopSampling')).result, { sum, self } = byFunction(p.head, (n) => n.selfSize, (n) => n.children);
      console.log(`\nfills ${(sum / 1048576 / secs).toFixed(1)} MB a second, ${(sum / 1024 / f.frames).toFixed(0)} KB a frame:\n` + self.slice(0, 40).map(([k, v]) => `  ${(v / 1024 / secs).toFixed(0).padStart(5)} KB/s  ${k}`).join('\n'));
    }
  },
  async long(c) {
    await c.open(url, false, 15000);
    await c.ev(`P.join(${JSON.stringify({ map, parts })})`);
    await c.ev('P.play(); 0');
    for (let m = 1; m <= +(rest[0] ?? 10); m++) {
      await c.ev('gc(); 0');
      await sleep(1000);
      await c.ev('P.record(); 0');
      for (let i = 0; i < 58; i++) await sleep(1000);
      const f = await c.ev('gc(), P.figures()');
      console.log(`minute ${m}: frame ${f.frame.join(' / ')}  script ${f.script.join(' / ')}  graphics ${f.graphics.join(' / ')}  memory ${f.heapMb} MB  ${JSON.stringify(f.holds)}  errors ${f.errors.length}`);
    }
  },
  async stalls(c) {
    await c.open(url);
    await c.ev(`(() => {
      const seen = [], L = (window.STALLS = []), name = (n) => { let s = ''; for (let k = 0; n && n !== document.body && k < 2; k++, n = n.parentElement) s = (n.id ? '#' + n.id : '.' + String(n.className?.baseVal ?? n.className ?? '').split(' ').join('.')) + ' ' + s; return s.trim(); };
      new MutationObserver((l) => { const t = performance.now(); for (const m of l) { const e = m.addedNodes?.[0] ?? m.target; seen.push([t, name(e.nodeType === 1 ? e : e.parentElement)]); } while (seen.length && seen[0][0] < t - 400) seen.shift(); }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      let last = performance.now();
      const f = (now) => { if (now - last > 25) L.push([Math.round(now), Math.round(now - last) + ' ms', [...new Set(seen.filter((m) => m[0] > last - 60 && m[0] <= last + 5).map((m) => m[1]))].join('  ')]); last = now; requestAnimationFrame(f); };
      requestAnimationFrame(f);
    })(); 0`);
    await c.ev(`P.join(${JSON.stringify({ map, parts, god: false })})`); // (you can die: that's when half of them come)
    await c.ev('STALLS.push([Math.round(performance.now()), "in the match"]); P.play(); 0');
    await sleep(+(rest[0] ?? 60) * 1000);
    for (const s of await c.ev('STALLS')) console.log(s.join('  '));
  },
  async sent(c) {
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const S = (window.SENT = { on: false, by: {}, bytes: 0 }), G = WebGL2RenderingContext.prototype;
      for (const f of ['bufferSubData', 'bufferData', 'texSubImage2D', 'texImage2D']) { const own = G[f]; G[f] = function (...a) { if (S.on) { const v = a.find((x) => ArrayBuffer.isView(x)), n = v ? (f === 'bufferSubData' && a[4] ? a[4] * v.BYTES_PER_ELEMENT : v.byteLength) : 0, e = (S.by[f + ' of ' + n] ??= [0, 0]); e[0]++; e[1] += n; S.bytes += n; } return own.apply(this, a); }; } }` });
    await c.open(url);
    await c.ev(`P.join(${JSON.stringify({ map, parts })})`);
    await c.ev('P.play(); P.record(); SENT.on = true; 0');
    await sleep(+(rest[0] ?? 20) * 1000);
    console.log(await c.ev(`(() => { SENT.on = false; const f = blockops.perf.count; return (SENT.bytes / f / 1024).toFixed(1) + ' KB with every picture\\n' + Object.entries(SENT.by).sort((a, b) => b[1][1] - a[1][1]).slice(0, 15).map(([k, [n, b]]) => (b / f / 1024).toFixed(2).padStart(8) + ' KB  ' + (n / f).toFixed(2) + ' x ' + k + ' bytes').join('\\n'); })()`));
  },
};

if (!jobs[what] || !url) { console.log('node scripts/perf/perf.mjs ' + Object.keys(jobs).join('|') + ' <url> ... (what each does: at the top of the file)'); process.exit(1); }
const c = await launch({});
let failed = null;
try { await jobs[what](c); } catch (e) { failed = e; }
await c.close();
if (failed) { console.error(failed); process.exit(1); }
process.exit(0);
