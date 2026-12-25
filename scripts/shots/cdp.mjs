// Headless screenshots of the running game (docs/PLAYBOOK.md, "Seeing what you built").
//   node scripts/shots/cdp.mjs http://localhost:5174/ <outDir> scripts/shots/<script>.json
// script.json: [{ "eval": "js" } | { "wait": ms } | { "shot": "name" }]. Each eval's result and any page error is
// printed. Needs Chrome at the path below and the dev server running. Runs its own private room (never Quick Play).
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [url, outDir, scriptPath] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const steps = JSON.parse(readFileSync(scriptPath, 'utf8'));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--remote-debugging-port=9337', `--user-data-dir=${resolve(outDir, 'profile')}`, '--window-size=1280,760',
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-first-run', '--mute-audio', 'about:blank',
], { stdio: ['ignore', 'ignore', 'inherit'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 120; i++) {
  try { targets = await (await fetch('http://127.0.0.1:9337/json')).json(); break; } catch { await sleep(250); }
}
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
const logs = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 600));
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) logs.push(m.params.type + ' ' + m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 400));
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
await sleep(6000);
for (const s of steps) {
  if (s.wait) await sleep(s.wait);
  if (s.eval) {
    const r = await send('Runtime.evaluate', { expression: s.eval, awaitPromise: true, returnByValue: true });
    const v = r.result?.result?.value;
    if (r.result?.exceptionDetails) logs.push('EVAL ERROR ' + JSON.stringify(r.result.exceptionDetails.exception?.description).slice(0, 400));
    else if (v !== undefined) logs.push('= ' + JSON.stringify(v).slice(0, 400));
  }
  if (s.shot) {
    const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    writeFileSync(`${outDir}/${s.shot}.jpg`, Buffer.from(r.result.data, 'base64'));
  }
}
console.log(logs.join('\n') || '(no errors)');
ws.close();
chrome.kill();
process.exit(0);
