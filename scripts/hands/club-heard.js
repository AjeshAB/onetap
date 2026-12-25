// Where on Afterhours a gun is heard over the music: from each spot, the Longbow ("cells") and the Whisper ("q") fired from every
// metre of the map, in dB over the music in its best band (under 0 silent, over 6 clear). It asks the game itself (Sfx.shotAt).
//   node scripts/hands/hands.mjs run scripts/hands/club-heard.js > heard.json
//   python scripts/hands/club-heard.py heard.json heard.png [q]
// To compare two versions, set window.CLUB_MUSIC to the first run's levels ({ spot: [power per band] }): the song differs from run to run.
window.CLUB_SPOTS=[['main, W wall',[-10.8,1.6,8]],['main, N wall',[4,1.6,-12.2]],['front lobby, by main',[4,1.6,-14.6]],['bar, by main',[13,1.6,8]],['blue',[-17.6,1.6,-12.5]],['violet',[-23,1.6,0]],['terrace, by the club',[-28.6,1.6,10]],['front roof',[-4,1.6,-24.3]],['floor by the tower',[-5.5,1.6,0]]];

(async () => {
  const g = blockops, sfx = g.sfx, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  sfx.unlock(); await g.startPractice('afterhours'); g.input.locked = true; g.input.onLockChange?.(true); await sleep(1500);
  document.querySelectorAll('#loadout, #loading, #menu').forEach((e) => (e.hidden = true));
  const ctx = sfx.ctx, cm = g.clubMusic, upd = cm.update.bind(cm), setL = sfx.setListener.bind(sfx);
  let L = [0, 1.6, 6];
  cm.update = (x, y, z, ...r) => upd(...L, ...r); sfx.setListener = (x, y, z, ...r) => setL(...L, ...r);
  for (let i = 0; i < 60 && !(cm.state.power > 0.9); i++) await sleep(500);
  const B = [63, 125, 250, 500, 1000, 2000, 4000, 8000], R = ctx.sampleRate;
  // music per band at the ears: 2.5 s off the master
  const bands = (x) => { const N = 4096, P = B.map(() => 0); let n = 0; for (let o = 0; o + N <= x.length; o += N) { const re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < N; i++) re[i] = x[o + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); fft(re, im); for (let k = 1; k < N / 2; k++) { const f = (k * R) / N, b = B.findIndex((c) => f >= c / Math.SQRT2 && f < c * Math.SQRT2); if (b >= 0) P[b] += (re[k] ** 2 + im[k] ** 2) / (N * N * 0.1875) ; } n++; } return P.map((p) => p / n); };
  function fft(re, im) { const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } } for (let l = 2; l <= n; l <<= 1) { const a = (-2 * Math.PI) / l; for (let i = 0; i < n; i += l) for (let k = 0; k < l / 2; k++) { const c = Math.cos(a * k), s = Math.sin(a * k), p = i + k, q = p + l / 2, x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c; re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y; } } }
  const tap = async (secs) => { const n = ctx.createScriptProcessor(4096, 2, 2), out = []; n.onaudioprocess = (e) => { const a = e.inputBuffer.getChannelData(0), b = e.inputBuffer.getChannelData(1), m = new Float32Array(a.length); for (let i = 0; i < a.length; i++) m[i] = Math.sqrt((a[i] ** 2 + b[i] ** 2) / 2) * Math.sign(a[i] + b[i]); out.push(a.slice()); }; sfx.master.connect(n); n.connect(ctx.destination); await sleep(secs * 1000); sfx.master.disconnect(n); n.disconnect(); const x = new Float32Array(out.length * 4096); out.forEach((a, i) => x.set(a, i * 4096)); return x; };
  // a shot per band (the Longbow, as it goes into the panner), over its first 85 ms
  const { SHOT_TAKES } = await import('/src/audio/shotTakes.ts'), bank = sfx.shots.mono, sh = sfx.shots.bank.shift;
  const shot = (name) => { const t = SHOT_TAKES[name], P = B.map(() => 0); for (const [a] of t.takes) bands(bank.getChannelData(0).subarray(Math.round((a + sh) * R), Math.round((a + sh) * R) + 4096)).forEach((p, i) => (P[i] += (p * (t.level * 1.7 * 0.6) ** 2) / t.takes.length)); return P; };
  const S = { longbow: shot('longbow'), whisper_quiet: shot('whisper_quiet') };
  // what the game would do to a shot from there: gain and filter
  const cg = ctx.createGain.bind(ctx), resp = (fc, f) => { const w = (f / fc) ** 2; return 1 / Math.max(1e-9, (1 - w) ** 2 + w / (10 ** (1 / 20)) ** 2); };
  const heard = (x, y, z, quiet) => {
    const d = Math.hypot(x - L[0], y - L[1], z - L[2]); let gains = [], air = null, pan = null;
    ctx.createGain = () => { const n = cg(); gains.push(n); return n; };
    const fire = sfx.shots.fire; sfx.shots.fire = (gun, q, vol) => { pan = sfx.lastPanner; air = sfx.lastAir; gains.vol = vol; };
    sfx.live.length = 0; sfx.shotAt(x, y, z, d, 'longbow', quiet);
    sfx.shots.fire = fire; delete ctx.createGain; ctx.createGain = cg;
    if (!air) return null;
    const v = (gains[0].gain.value * gains.vol / 1.7) * (pan.refDistance / (pan.refDistance + pan.rolloffFactor * Math.max(0, d - pan.refDistance)));
    air.disconnect();
    const s = quiet ? S.whisper_quiet : S.longbow;
    return B.map((f, i) => s[i] * v * v * resp(air.frequency.value, f));
  };
  const w = g.s.physics.world, solid = (x, y, z) => { let hit = false; w.intersectionsWithPoint({ x, y, z }, () => { hit = true; return false; }); return hit; };
  const spots = CLUB_SPOTS, res = { B, spots: [] };
  for (const [name, p] of spots) {
    L = p; await sleep(900); const M = window.CLUB_MUSIC ? CLUB_MUSIC[name] : bands(await tap(2.6)); g.camera.position.set(...p);
    const cells = [], q = [], wall = [];
    for (let z = -36; z <= 36; z += 1) for (let x = -38; x <= 30; x += 1) {
      const y = solid(x, 1.5, z) ? null : 1.5; if (y === null) { cells.push(null); q.push(null); wall.push(null); continue; }
      g.camera.position.set(...p); setL(...p, 0, 0, -1, 0, 1, 0);
      const score = (h) => (h ? Math.max(...h.map((e, i) => (B[i] < 100 ? -99 : 10 * Math.log10(e / (M[i] + 1e-10) + 1e-9)))) : -60);
      cells.push(+score(heard(x, y, z, false)).toFixed(1)); q.push(+score(heard(x, y, z, true)).toFixed(1)); wall.push(+g.soundWall(x, y, z).toFixed(2));
    }
    res.spots.push({ name, p, noise: +cm.noiseAt(...p).toFixed(2), music: M.map((m) => +(10 * Math.log10(m + 1e-12)).toFixed(1)), cells, q, wall });
  }
  return JSON.stringify(res);
})()
