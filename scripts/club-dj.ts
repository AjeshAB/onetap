/**
 * Plays made-up matches through a club's DJ (packages/shared/src/clubset.ts): which songs people hear, how much they
 * download, and whether the plan ever breaks a rule. No server needed.
 *
 *   npx tsx scripts/club-dj.ts            a table over match sizes, then the rules on 20,000 random matches
 *   npx tsx scripts/club-dj.ts show 50 8  one match of 50 kills lasting about 8 minutes, line by line
 */
import { statSync } from 'node:fs';
import { AFTERHOURS_SET as SET, ClubDj, blackoutScore, partLevel, partOver, type ClubPlan } from '../packages/shared/src/clubset.ts';

const size = (s: string) => statSync(new URL(`../apps/client/public/audio/club/${s}.ogg`, import.meta.url)).size / 1e6;
const len = (s: string) => SET.songs[s]!.bars * SET.bar;
interface Run { heard: Map<string, number>; got: Set<string>; dark: number | null; darkLead: number; secs: number; songs: string[]; problems: string[] }

/** One match: `limit` points, about `mins` long if it goes to the score, `clock` minutes on the clock. */
function match(dj: ClubDj, t0: number, limit: number, mins: number, clock: number, log = false): Run {
  const r: Run = { heard: new Map(), got: new Set(), dark: null, darkLead: 0, secs: 0, songs: [], problems: [] };
  const end = t0 + clock * 60, score = [0, 0], pace = limit / (mins * 60);
  const bad = (s: string) => r.problems.push(s);
  const line = (t: number, s: string) => log && console.log(`${((t - t0) / 60).toFixed(2).padStart(6)} min  ${String(Math.max(...score)).padStart(3)}  ${s}`);
  dj.begin(t0);
  let was = '', now = t0, slams = 0;
  const see = (p: ClubPlan) => {
    for (const x of [...p.parts.map((q) => q.song), p.ready, p.fetch]) if (x) r.got.add(x);
    const s = JSON.stringify(p);
    if (s !== was) line(now, s);
    was = s;
  };
  see(dj.plan);
  for (; now < end && Math.max(...score) < limit; now += 1 / 30) {
    const kill = Math.random() < (pace * 1.75) / 30;
    if (kill) score[Math.random() < 0.55 ? 0 : 1]!++;
    if (Math.max(...score) >= limit) break;
    const tick = Math.round((now - t0) * 30);
    if (kill || tick % 30 === 0) {
      const before = dj.plan.dark;
      dj.step(now, Math.max(...score), limit, end);
      see(dj.plan);
      if (!before && dj.plan.dark) { r.dark = now - t0; r.darkLead = Math.max(...score); slams++; }
      if (before && dj.plan.dark !== before) bad('a second blackout');
    }
    const p = dj.plan, on = p.parts.map((q) => partLevel(q, now)), sum = on.reduce((a, b) => a + b, 0);
    const quiet = p.dark && now >= p.dark[0] + 0.01 && now < p.dark[1];
    if (quiet ? sum > 0 : now > t0 + 0.4 && !(p.dark && now < p.dark[1]) && Math.abs(sum - 1) > 1e-6) bad(`level ${sum.toFixed(3)} at ${(now - t0).toFixed(2)}`);
    p.parts.forEach((q, i) => { if (on[i]! > 0) r.heard.set(q.song, (r.heard.get(q.song) ?? 0) + 1 / 30); if (on[i]! > 0 && r.songs.at(-1) !== q.song && !r.songs.slice(-2).includes(q.song)) r.songs.push(q.song); });
    const held = p.parts.filter((q) => !partOver(q, now));
    if (held.length > 2 && !(p.dark && now < p.dark[1])) bad('three songs at once');
    if (held.length === 2 && held[0]!.song === held[1]!.song) bad('a song into itself');
    for (const [a, b] of [held]) if (a && b && !p.dark) { const n = (b.at - a.at) / SET.bar; if (Math.abs(n - Math.round(n)) > 1e-6) bad('off the beat'); }
  }
  r.secs = now - t0;
  if (slams === 0 && (Math.max(...score) >= limit)) bad('no blackout');
  dj.results(now);
  see(dj.plan);
  if (dj.plan.dark || dj.plan.cues) bad('the results keep the blackout');
  const first = r.songs.filter((s) => SET.songs[s]!.weight).slice(0, 5);
  if (new Set(first).size < first.length) bad('a song came back before they had all played');
  return r;
}

const [mode, a = '50', b = '8'] = process.argv.slice(2);
if (mode === 'show') {
  const r = match(new ClubDj(SET), 100, +a, +b, 15, true);
  console.log(`\n${r.songs.join(' → ')}   blackout at ${((r.dark ?? 0) / 60).toFixed(1)} min (score ${r.darkLead}), match ${(r.secs / 60).toFixed(1)} min, downloads ${[...r.got].map((s) => `${s} ${size(s).toFixed(1)}`).join(', ')} MB`);
} else {
  console.log('points  minutes  clock | songs heard (min each, average)                         | after the slam | download');
  for (const [limit, mins, clock] of [[25, 3, 10], [25, 5, 10], [50, 6, 10], [50, 9, 15], [75, 9, 15], [100, 12, 20], [150, 15, 30], [150, 40, 10]] as const) {
    const heard = new Map<string, number>(), N = 300;
    let dl = 0, tail = 0, count = 0;
    for (let i = 0; i < N; i++) {
      const r = match(new ClubDj(SET), 0, limit, mins, clock);
      for (const [s, t] of r.heard) heard.set(s, (heard.get(s) ?? 0) + t / 60 / N);
      for (const s of r.got) dl += size(s) / N;
      if (r.dark !== null) { tail += r.secs - r.dark; count++; }
    }
    console.log(`${String(limit).padStart(6)}  ${String(mins).padStart(7)}  ${String(clock).padStart(5)} | ${['song2', 'song5', 'main', 'song3', 'song4', 'blackout'].map((s) => `${s} ${(heard.get(s) ?? 0).toFixed(1)}`).join('  ')} | ${(tail / count).toFixed(0).padStart(4)} s in ${((100 * count) / N).toFixed(0)}% | ${dl.toFixed(1)} MB`);
  }
  // Rules, over long evenings in one room: matches back to back with one DJ
  const problems = new Map<string, number>(), openers = new Map<string, number>();
  let n = 0, same = 0;
  for (let room = 0; room < 400; room++) {
    const dj = new ClubDj(SET);
    let t = 50, last = '';
    dj.warmup(t);
    t += 60; dj.countdown(t, t + 5); t += 5;
    for (let m = 0; m < 6; m++) {
      const limit = [25, 50, 75, 100, 150][Math.floor(Math.random() * 5)]!;
      const r = match(dj, t, limit, 2 + Math.random() * 12, [5, 10, 15, 20, 30][Math.floor(Math.random() * 5)]!);
      n++;
      if (r.songs[0] === last) same++;
      last = r.songs[0]!;
      openers.set(last, (openers.get(last) ?? 0) + 1);
      for (const p of r.problems) { const k = p.replace(/[\d.]+/g, '#'); problems.set(k, (problems.get(k) ?? 0) + 1); }
      t += r.secs + 20;
    }
  }
  console.log(`\n${n} matches: ${problems.size ? [...problems].map(([k, v]) => `${k} ×${v}`).join(', ') : 'no rule broken'}; opened by ${[...openers].sort((x, y) => y[1] - x[1]).map(([s, v]) => `${s} ${((100 * v) / n).toFixed(0)}%`).join(', ')}; same opener twice running: ${same}`);
  console.log(`blackout at: ${[25, 50, 75, 100, 150].map((l) => `${blackoutScore(l)} of ${l}`).join(', ')}; ending song ${len(SET.ending).toFixed(0)} s`);
}
