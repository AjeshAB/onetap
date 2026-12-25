// A headless Chrome to drive, for the tools in this folder: launch(...) -> { ev, send, on, close }.
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** What runs inside the page (page.js). */
export const page = readFileSync(join(import.meta.dirname, 'page.js'), 'utf8');

/** `w`, `h`, `dpr`: the window. `vsync`: pictures at the screen's own rate, as when playing (false: as fast as they come). Each one is a browser that has never run the game. */
export async function launch({ w = 1470, h = 956, dpr = 1.5, vsync = true } = {}) {
  const port = 9100 + Math.floor(Math.random() * 800), profile = join(tmpdir(), `blockops-perf-${process.pid}-${port}`);
  const exe = process.env.CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'C:/Program Files/Google/Chrome/Application/chrome.exe');
  const chrome = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${w},${h}`, ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []), '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run', '--mute-audio',
    '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info', '--js-flags=--expose-gc', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    ...(vsync ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit']), 'about:blank'], { stdio: 'ignore' });
  let tab;
  for (let i = 0; i < 120 && !tab; i++) {
    try { tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page'); } catch { /* not up yet */ }
    if (!tab) await sleep(250);
  }
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map(), said = new Set(), hooks = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); return; }
    hooks.get(m.method)?.(m.params);
    const say = (s) => { if (!said.has(s) && said.size < 20) { said.add(s); console.log(s.slice(0, 700)); } };
    if (m.method === 'Runtime.exceptionThrown') say('EXCEPTION ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text));
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) say(m.params.type + ' ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description?.slice(0, 1500) ?? r.result.exceptionDetails.text);
    return r.result?.result?.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
  /** Opens the game and waits until the menu is there; `held`: with a clock of our own (page.js, HOLD). */
  const open = async (url, held = false, settle = 6000) => {
    if (held) await send('Page.addScriptToEvaluateOnNewDocument', { source: page.split('//--')[0] });
    await send('Page.navigate', { url });
    for (let i = 0; !(await ev('!!(window.blockops && blockops.mapReady)').catch(() => false)); i++) { if (i > 240) throw new Error(`the game did not load from ${url}`); await sleep(250); }
    await sleep(settle);
    await ev(page.split('//--')[1]);
  };
  const close = async () => { ws.close(); chrome.kill(); await sleep(500); try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome still letting go */ } };
  return { ev, send, open, close, on: (method, f) => hooks.set(method, f) };
}
