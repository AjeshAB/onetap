// Looks at and measures what your hands do with the guns and knives (docs/ANIMATION.md → The tools). Needs the dev
// server (npm run dev, http://localhost:5174) and Chrome. Pictures go to scripts/hands/out/.
//
//   node scripts/hands/hands.mjs film <id> <move> [--from 0.3 --to 0.8] [--n 16] [--cols 4] [--crop x,y,w,h] [--kills 1]
//   node scripts/hands/hands.mjs speed [id ...]          every move at 180 Hz: what turns or travels too fast (no ids: all)
//   node scripts/hands/hands.mjs edge [knife ...]        cuts and stabs: is the edge in front, all the way through?
//   node scripts/hands/hands.mjs where <id> <move> [--from --to --n]   where both fists are, and whether you can see them
//   node scripts/hands/hands.mjs room <id> [--map saffron] [--optic reddot-b]   the real thing, in a private room of its own:
//                                                        pictures, frame times
//   node scripts/hands/hands.mjs run <file.js>           your own script in the lab page: `LAB` is there, what it returns is
//                                                        printed (a picture's data URL is saved instead)
//
// Moves: guns  reload empty shells draw look shot cycle flourish run    knives  draw cuts stab kill look run
// Env: BASE (http://localhost:5174/), CDP (Chrome's port, 9541: another one for a second run at the same time), CHROME.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), out = join(here, 'out'), repo = resolve(here, '../..').replaceAll('\\', '/');
const BASE = process.env.BASE ?? 'http://localhost:5174/', PORT = +(process.env.CDP ?? 9541);
const CHROME = process.env.CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'C:/Program Files/Google/Chrome/Application/chrome.exe');
const KNIVES = ['butterfly', 'combat', 'tanto', 'tomahawk'];

const words = [], opt = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) words.push(a);
  else opt[a.slice(2)] = a === '--crop' ? process.argv[++i].split(',').map(Number) : isNaN(+process.argv[i + 1]) ? process.argv[++i] : +process.argv[++i];
}
const [what, ...rest] = words;
if (!['film', 'speed', 'edge', 'where', 'room', 'run'].includes(what)) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\nimport')[0].replaceAll(/^\/\/ ?/gm, ''));
  process.exit(what ? 1 : 0);
}

mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(out, 'chrome' + PORT)}`, '--window-size=1280,760',
  ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []), '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run', '--mute-audio', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });
let page;
for (let i = 0; i < 120 && !page; i++) {
  try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((x) => x.type === 'page'); } catch {}
  if (!page) await sleep(250);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id); });
const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
/** Runs code in the page and gives back what it returns. */
const js = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description?.slice(0, 900) ?? r.result.exceptionDetails.text);
  return r.result?.result?.value;
};
/** f(...args) in the page. */
const call = (f, ...args) => js(`${f}(${args.map((a) => JSON.stringify(a) ?? 'undefined').join(',')})`);
const file = (f) => js(readFileSync(f, 'utf8'));
/** Prints it, or saves it if it's a picture. */
const show = (v, name) => {
  if (typeof v !== 'string' || !v.startsWith('data:image/')) return v === undefined || console.log(typeof v === 'string' ? v : JSON.stringify(v));
  const f = join(out, name + (v.startsWith('data:image/png') ? '.png' : '.jpg'));
  writeFileSync(f, Buffer.from(v.split(',')[1], 'base64'));
  console.log(f);
};

let failed = null;
try {
  await send('Page.enable');
  await send('Page.navigate', { url: BASE });
  let up = false;
  for (let i = 0; i < 160 && !up; i++) { up = await js('!!(window.blockops && blockops.mapReady)').catch(() => false); if (!up) await sleep(250); }
  if (!up) throw new Error(`the game didn't load from ${BASE}: is the dev server on?`);
  await sleep(4000);
  await js(`window.REPO = ${JSON.stringify(repo)}`);
  await file(join(here, 'lab.js'));
  if (what === 'film') show(await call('LAB.film', rest[0], rest[1] ?? (KNIVES.includes(rest[0]) ? 'cuts' : 'reload'), opt), `${rest[0]}-${rest[1] ?? 'film'}`);
  if (what === 'where') console.log(await call('LAB.where', rest[0], rest[1] ?? 'reload', opt));
  if (what === 'edge') for (const k of rest.length ? rest : KNIVES) console.log(await call('LAB.edge', k));
  if (what === 'speed') for (const g of rest.length ? rest : await js('LAB.ids()')) console.log(await call('LAB.audit', g));
  if (what === 'run') show(await file(resolve(rest[0])), 'run');
  if (what === 'room') {
    await file(join(here, 'room.js'));
    await call('ROOM.join', rest[0], opt);
    for (const [name, v] of Object.entries(await call('ROOM.tour', rest[0]))) show(v, `${rest[0]}-room-${name}`);
  }
} catch (e) { failed = e; }
ws.close();
chrome.kill();
await sleep(300);
if (failed) console.error(failed.message);
process.exit(failed ? 1 : 0);
