// A Chrome of our own for the replay checks: its own profile and debugging port, nobody else's windows or servers touched.
import { spawn } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function openChrome(url, { size = '1280x720', flags = [], port = 9900 + (process.pid % 90), tag = '' } = {}) {
  const [W, H] = size.split('x').map(Number), profile = join(tmpdir(), `blockops-replay-${process.pid}${tag}`);
  const chrome = spawn(process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${W},${H}`, ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []), '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run',
    '--mute-audio', '--hide-scrollbars', '--force-device-scale-factor=1', '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...flags, 'about:blank',
  ], { stdio: 'ignore' });
  let page;
  for (let i = 0; i < 120 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === 'page'); } catch { /* not up yet */ }
    if (!page) await sleep(250);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map(), said = new Map();
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
    if (m.method === 'Page.javascriptDialogOpening') void send('Page.handleJavaScriptDialog', { accept: true }); // ("Leave site?")
    const say = (s) => { said.set(s, (said.get(s) ?? 0) + 1); if (said.get(s) === 1 && said.size < 40) console.log('  page:', s); };
    if (m.method === 'Runtime.exceptionThrown') say('EXCEPTION ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 900));
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) say(m.params.type + ' ' + m.params.args.map((a) => a.description ?? a.value).join(' ').slice(0, 700));
  });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description?.slice(0, 900) ?? 'eval failed');
    return r.result?.result?.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    // (a page where nothing moves is put to sleep: keep one speck of it busy)
    addEventListener('DOMContentLoaded', () => { const e = document.createElement('i'); e.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;z-index:99999'; document.body.append(e); let k = 0; (function tick() { e.style.background = ++k % 2 ? '#111' : '#121212'; requestAnimationFrame(tick); })(); });` });
  await send('Page.navigate', { url });
  for (let i = 0; !(await ev('!!(window.blockops && blockops.mapReady && window.blockopsReplays)').catch(() => false)); i++) { if (i > 240) throw new Error('the game did not load: is vite up?'); await sleep(250); }
  await sleep(3000);
  return {
    ev, send, said,
    async shot(file, format = 'jpeg') {
      const r = await send('Page.captureScreenshot', { format, ...(format === 'jpeg' ? { quality: 88 } : {}) });
      writeFileSync(file, Buffer.from(r.result.data, 'base64'));
    },
    async close() {
      ws.close(); chrome.kill(); await sleep(600);
      try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome still letting go */ }
    },
  };
}

/**
 * Runs in the page: a private match with bots, played by a simple hand (walks at the nearest enemy, shoots what it sees), with
 * recording on. window.TRUTH fills with what was on the screen after every tick.
 */
export const PLAY = `window.playMatch = async ({ map, time, players, secs }) => {
  const g = blockops;
  g.settings.recordReplays = true;
  g.settings.attachments = { longbow: { rail: 'laser-a' }, sparrow: { rail: 'flashlight-a' }, service: { optic: 'reddot-b', barrel: 'suppressor', rail: 'flashlight-b' }, whisper: { barrel: 'suppressor', rail: 'laser-b' } };
  const net = await blockopsLobby.create({ roomName: 'replay check', maxPlayers: players, map, time, playerName: 'Rec', timeLimit: 15, killLimit: 150, maxHp: 100, bots: 'normal', hosted: true, cheats: 'all', matchSeconds: secs, loadout: g.settings.loadout, att: g.settings.attachments, botParts: true });
  await g.startOnline(net);
  document.querySelectorAll('#loadout, #loading, #menu').forEach((e) => (e.hidden = true));
  g.input.locked = true; g.setPaused(false); g.input.reset = () => {};
  window.TRUTH = {}; window.TRUE_N = 0;
  const record = g.record.bind(g);
  g.record = (s, res, look) => { const had = !!g.rec; record(s, res, look); if (had && g.rec) { TRUTH[g.rec.t - 1] = look2(g, s); TRUE_N++; } };
  let k = 0;
  window.hand = setInterval(() => {
    const s = g.s; if (!s?.net) return clearInterval(window.hand);
    k++;
    const warm = s.net.match?.warmup === 1; if (warm && k % 20 === 0) s.net.sendWarmupStart();
    const me = s.player, keys = g.input.keys; keys.clear(); g.input.fire = false; g.input.ads = false;
    if (!s.alive) return;
    let best = null, bd = 1e9;
    for (const r of s.net.roster.values()) { if (r.id === s.net.myId || s.remotes.isDead(r.id)) continue; const p = s.remotes.positionOf(r.id); if (!p) continue; const d = p.distanceTo(me.feet); if (d < bd) { bd = d; best = p; } }
    if (!best) return;
    const eye = me.feet.clone(); eye.y += 1.6; const at = best.clone(); at.y += 1.1;
    const seen = g.losFor(s)(eye, at), dx = at.x - eye.x, dz = at.z - eye.z;
    const yaw = Math.atan2(-dx, -dz) + (seen ? (Math.random() - 0.5) * 0.03 : Math.sin(k / 25) * 0.9), dy = Math.atan2(Math.sin(yaw - me.yaw), Math.cos(yaw - me.yaw));
    me.yaw += dy * 0.5; me.pitch = seen ? Math.atan2(at.y - eye.y, Math.hypot(dx, dz)) : 0;
    if (!seen || bd > 12) keys.add('KeyW'); if (!seen) keys.add('ShiftLeft'); if (k % 60 < 12) keys.add('KeyA'); if (k % 60 > 48) keys.add('KeyD');
    if (seen && bd < 60) { g.input.ads = bd > 10; g.input.fire = k % 3 !== 0; }
    if (k % 100 === 0) g.input.pressed.add('Space');
    if (k % 330 === 0) g.input.pressed.add('Digit2'); if (k % 330 === 60) g.input.pressed.add('Digit1'); if (k % 330 === 100) g.input.pressed.add('KeyF');
    if (k % 90 === 40) g.input.pressed.add('KeyT'); if (k % 330 === 30) { const id = s.weapon.loadoutIds[1]; g.pickAttachment(id, 'optic', g.attachmentsFor(id).optic ? null : 'reddot-b'); g.pickAttachment(id, 'barrel', g.attachmentsFor(id).barrel ? null : 'suppressor'); }
  }, 50);
  return net.code;
};
window.look2 = (g, s) => {
  const c = g.camera.position, r = {};
  for (const [id, x] of s.remotes.remotes) if (!x.gone) r[id] = [x.pos.x, x.pos.y, x.pos.z, x.yaw, x.slot].map((v) => +v.toFixed(3));
  const f = s.player.feet, st = s.weapon.st, k = s.player.correction;
  const parts = [st.suppressed[st.slot], st.optic[st.slot], st.rail[st.slot], !!st.rail[st.slot] && st.railOn].join(), theirs = {};
  for (const [id, x] of s.remotes.remotes) if (r[id]) theirs[id] = [x.slot, x.mods.optic[x.slot], x.mods.rail[x.slot], x.mods.suppressed[x.slot]].join();
  return { parts, theirs, f: [f.x + k.x, f.y + k.y, f.z + k.z].map((v) => +v.toFixed(4)), yaw: +s.player.yaw.toFixed(4), hp: s.hp, alive: s.alive, mag: st.mags[st.slot], slot: st.slot, gun: s.weapon.def.id, ads: +st.ads.toFixed(3),
    left: +s.net.remaining.toFixed(2), score: s.net.match.lead, feed: [...document.querySelectorAll('#killfeed .kf')].map((e) => e.textContent.trim()).join(' | '), card: !document.getElementById('death-card').hidden,
    cam: [c.x, c.y, c.z].map((v) => +v.toFixed(2)), r };
};`;
