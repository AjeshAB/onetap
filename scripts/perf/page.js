// What scripts/perf runs inside the page. First part, before the game loads: a clock of our own (F.hold), so both versions of the game are at the very same moment.
{
  const now = performance.now.bind(performance), raf = requestAnimationFrame.bind(window), own = Math.random;
  let q = [], s = 1;
  window.F = { raf, hold: false, now: 0, take() { this.now = now(); this.hold = true; }, step(ms) { this.now += ms; const c = q; q = []; for (const f of c) f(this.now); }, seed(n) { s = n; } };
  performance.now = () => (F.hold ? F.now : now());
  window.requestAnimationFrame = (f) => (F.hold ? q.push(f) : raf((t) => (F.hold ? q.push(f) : f(t))));
  Math.random = () => (F.hold ? (s = (s * 16807) % 2147483647) / 2147483647 : own());
}
//--
{
  const g = blockops, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const inGame = () => { document.querySelectorAll('#loadout, #loading, #menu').forEach((e) => (e.hidden = true)); g.input.locked = true; g.input.onLockChange?.(true); g.setPaused(false); g.input.reset = () => {}; };
  const R = g.renderer.gl;

  // ---- a real match, in a private room of its own (never Quick Play), played by a script: it walks, looks, shoots and jumps; bots fill the room
  const errors = [];
  addEventListener('error', (e) => errors.push(e.message));
  addEventListener('unhandledrejection', (e) => errors.push(e.reason?.message ?? String(e.reason)));
  const join = async ({ map = 'saffron', god = true, parts = false } = {}) => {
    const att = parts ? { longbow: { rail: 'flashlight-a' }, service: { optic: 'magnified-b', barrel: 'suppressor', rail: 'laser-a' } } : {};
    if (parts) g.settings.attachments = att;
    const t = performance.now(), net = await blockopsLobby.create({ roomName: 'measuring (headless)', maxPlayers: 16, map, playerName: 'Headless', timeLimit: 15, killLimit: 100, maxHp: 100, bots: 'normal', hosted: true, cheats: 'all', loadout: g.settings.loadout, att, botParts: parts });
    await g.startOnline(net);
    const ms = performance.now() - t;
    inGame();
    await sleep(1500);
    if (god) net.room.send('cmd', '/god');
    net.room.send('wstart');
    await sleep(7000);
    return Math.round(ms);
  };
  const play = () => {
    let s = 7, want = 0, stuck = 0, x = 0, z = 0, n = 0, burst = 0;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    setInterval(() => {
      if (!g.s?.net) return;
      const p = g.s.player, k = g.input.keys, on = (key, yes) => (yes ? k.add(key) : k.delete(key));
      if (n++ % 200 === 0) { const o = [...g.s.net.roster.values()].filter((q) => q.id !== g.s.net.myId && !g.s.remotes.isDead(q.id)); if (o.length) g.s.net.room.send('cmd', '/tp ' + o[Math.floor(r() * o.length)].name.split(' ').pop()); }
      stuck = Math.hypot(p.feet.x - x, p.feet.z - z) < 0.04 ? stuck + 1 : 0; x = p.feet.x; z = p.feet.z;
      if (stuck > 4) { want = p.yaw + (r() < 0.5 ? 1 : -1) * (1.2 + r() * 1.2); stuck = 0; } else if (r() < 0.02) want += (r() - 0.5) * 1.5;
      p.yaw += (want - p.yaw) * 0.25; p.pitch += ((r() - 0.5) * 0.3 - p.pitch) * 0.1;
      on('KeyW', true); on('ShiftLeft', r() < 0.5);
      if (r() < 0.02) g.input.pressed.add('Space');
      if (burst > 0) g.input.fire = --burst > 0; else if (r() < 0.04) { burst = 8; g.input.fire = true; g.input.pressed.add('Mouse0'); }
      if (r() < 0.02) g.input.ads = !g.input.ads;
      if (r() < 0.01) g.input.pressed.add('KeyR');
    }, 50);
  };
  /** Starts the game's own recorder (game/Perf.ts) afresh; `figures()`: [median, 99%, most] of everything since. */
  const more = { tris: [], calls: [] };
  const record = () => { const p = g.perf; p.count = p.hitchN = more.tris.length = more.calls.length = 0; p.detail = true; more.programs = R.info.programs.length; if (!more.end) { more.end = p.end.bind(p); p.end = (x) => { more.end(x); more.tris.push(p.tris); more.calls.push(p.calls); }; } };
  const figures = () => {
    const p = g.perf, n = Math.min(p.count, 16384), st = (a) => { const s = Float32Array.from(a).filter((v) => v === v).sort(); return [0.5, 0.99, 1].map((f) => (s.length ? +s[Math.min(s.length - 1, Math.floor(s.length * f))].toFixed(2) : null)); };
    const part = (k) => Array.from({ length: n }, (_, i) => p.parts[i * 6 + k]), i = R.info;
    return { frames: n, frame: st(p.ms.slice(0, n)), script: st(p.cpu.slice(0, n)), simulation: st(part(0)), world: st(part(1)), drawing: st(part(2)), hud: st(part(3)), network: st(part(4)), graphics: st(p.gpu.slice(0, n)), triangles: st(more.tris), draws: st(more.calls), heapMb: Math.round(performance.memory.usedJSHeapSize / 1048576), holds: { geometries: i.memory.geometries, textures: i.memory.textures, shaders: i.programs.length, newShaders: i.programs.length - more.programs }, errors };
  };
  window.P = { join, play, record, figures, sleep };
}
