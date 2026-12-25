// The photo studio for the map and mode cards: node scripts/shots/studio.mjs <outDir> <steps.json> [url]
// Opens a headless Chrome on the dev server, loads studio.js (window.S) and runs the steps:
//   { "eval": "js" }  { "save": "name" } (writes name.color / .depth / .vol.png, the layers of the last S.shot)
// Normally run through cards.py, which puts the layers together.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [out, file, url = 'http://localhost:5174/'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = join(tmpdir(), `blockops-studio-${process.pid}`);
const chrome = spawn(process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--remote-debugging-port=9393', `--user-data-dir=${profile}`, '--window-size=1280,860', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []),
  '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run', '--mute-audio', 'about:blank',
], { stdio: 'ignore' });
let page;
for (let i = 0; i < 120 && !page; i++) {
  try { page = (await (await fetch('http://127.0.0.1:9393/json')).json()).find((x) => x.type === 'page'); } catch { /* not up yet */ }
  if (!page) await sleep(250);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id); });
const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description?.slice(0, 700));
  return r.result?.result?.value;
};
let failed = null;
try {
  await send('Page.enable');
  await send('Page.navigate', { url });
  let ready = false;
  for (let i = 0; i < 360 && !ready; i++) { await sleep(250); ready = await ev('!!(window.blockops && blockops.mapReady)'); }
  if (!ready) throw new Error('the game did not load in 90 s; is the dev server up?');
  await sleep(6000); // the menu's own loading
  await ev(readFileSync(new URL('./studio.js', import.meta.url), 'utf8'));
  for (const s of JSON.parse(readFileSync(file, 'utf8'))) {
    if (s.eval) await ev(s.eval);
    if (s.save) for (const l of ['color', 'depth', 'vol']) {
      // In pieces: a whole 2880 px picture is too big for one message.
      const n = await ev(`(S.layers.${l} || '').length`);
      let v = '';
      for (let i = 0; i < n; i += 2e6) v += await ev(`S.layers.${l}.slice(${i}, ${i + 2e6})`);
      if (v) writeFileSync(join(out, `${s.save}.${l}.png`), Buffer.from(v.split(',')[1], 'base64'));
    }
  }
} catch (e) { failed = e; }
ws.close();
chrome.kill();
await sleep(500);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome still letting go */ }
if (failed) { console.error(failed); process.exit(1); }
process.exit(0);
