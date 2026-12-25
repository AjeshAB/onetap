// The real game (scripts/hands/hands.mjs room): an own, private room with a few easy bots. Never Quick Play: the owner
// plays on the same server. Pictures come off the real screen, and every move is timed: nothing may be built or stall.
(() => {
  const g = blockops, vm = g.viewmodel, gl = g.renderer.gl, keys = g.input.keys;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const errors = [];
  addEventListener('error', (e) => errors.push(e.message));
  addEventListener('unhandledrejection', (e) => errors.push(e.reason?.message ?? String(e.reason)));
  const tell = console.error;
  console.error = (...a) => { errors.push(a.map(String).join(' ').slice(0, 300)); tell(...a); };

  const cmd = (t) => g.s.net.room.send('cmd', t);
  const key = async (code, ms = 60) => { g.input.pressed.add(code); keys.add(code); await sleep(ms); keys.delete(code); };
  const click = async (ms = 60, right = false) => { g.input[right ? 'ads' : 'fire'] = true; g.input.pressed.add(right ? 'Mouse2' : 'Mouse0'); await sleep(ms); g.input[right ? 'ads' : 'fire'] = false; };
  const people = () => [...(g.s.net.roster.values?.() ?? g.s.net.roster)].filter((p) => p.id !== g.s.net.myId && !g.s.remotes.isDead(p.id));
  /** Looks at whoever is closest; how far away they are. */
  const aim = (h = 1.2) => {
    const e = g.camera.position;
    let far = Infinity, at = null;
    for (const p of people()) { const q = g.s.remotes.positionOf(p.id), d = q ? Math.hypot(q.x - e.x, q.y - e.y, q.z - e.z) : Infinity; if (d < far) [far, at] = [d, { x: q.x, y: q.y, z: q.z }]; }
    if (at) { g.s.player.yaw = Math.atan2(e.x - at.x, e.z - at.z); g.s.player.pitch = Math.atan2(at.y + h - e.y, Math.hypot(at.x - e.x, at.z - e.z)); }
    return far;
  };

  /** Joins with this weapon in its place in the loadout (which is put back at the end of the tour). */
  const join = async (id, o = {}) => {
    const L = g.settings.loadout, slot = LAB.KNIFE_MOVES[id] ? 2 : LAB.WEAPONS[id].class === 'pistol' ? 1 : 0;
    ROOM.own = [...L];
    ROOM.slot = slot;
    L[slot] = id;
    document.querySelectorAll('#loadout, #loading, #menu').forEach((e) => (e.hidden = true));
    const net = await blockopsLobby.create({ roomName: 'hands (headless)', maxPlayers: 8, map: o.map ?? 'saffron', playerName: 'Headless', timeLimit: 10, killLimit: 50, maxHp: 100, bots: 'easy', warmup: false, hosted: true, cheats: 'all', loadout: L });
    await g.startOnline(net);
    g.input.locked = true;
    g.input.onLockChange(true);
    await sleep(2500);
    cmd('/god');
    g.s.net.room.send('wstart');
    await sleep(8500);
    await key(`Digit${slot + 1}`);
    await sleep(1300);
  };

  /** Pictures of the screen `times` s after `f` (or after `from` happens), and how long the frames took meanwhile. */
  const film = async (f, times, from) => {
    const src = gl.domElement, cols = 4, w = 420, h = Math.round((w * src.height) / src.width), cv = document.createElement('canvas'), x = cv.getContext('2d');
    cv.width = cols * w;
    cv.height = Math.ceil(times.length / cols) * h;
    x.font = '13px sans-serif';
    const built = gl.info.programs.length, before = [], ms = [];
    let c = 0, t0 = from ? 0 : performance.now(), last = performance.now();
    from?.(() => { t0 ||= performance.now(); });
    const all = new Promise((done) => {
      const frame = (now) => {
        (t0 ? ms : before).push(now - last);
        last = now;
        const t = t0 ? (now - t0) / 1000 : -1;
        if (t >= times[c]) { const px = (c % cols) * w, py = Math.floor(c / cols) * h; x.drawImage(src, px, py, w, h); x.fillStyle = '#fff'; x.fillText(t.toFixed(2), px + 5, py + 14); c++; }
        if (c < times.length) requestAnimationFrame(frame); else done();
      };
      requestAnimationFrame(frame);
    });
    f();
    await Promise.race([all, sleep(26000)]);
    const slowest = (l) => `${l.sort((a, b) => b - a).slice(0, 3).map((v) => v.toFixed(1)).join(' ')} ms of ${l.length}`;
    return { picture: cv.toDataURL('image/jpeg', 0.88), note: `${c} of ${times.length} pictures, slowest frames ${slowest(ms)}${before.length ? ` (${slowest(before)} on the way there)` : ''}, ${gl.info.programs.length - built} new shaders` };
  };

  /** Goes to somebody and keeps at it with the knife until one is dead. */
  const knifeSomebody = async (dead) => {
    for (let i = 0; i < 16 && !dead(); i++) {
      const o = people();
      if (!o.length) { await sleep(300); continue; }
      cmd('/tp ' + o[i % o.length].name.split(' ').pop());
      await sleep(260);
      await key('KeyS', 110); // (a step back, or they're inside us)
      for (let j = 0; j < 4 && !dead(); j++) {
        const d = aim();
        if (d > 6) break;
        if (d > 1.4) { await key('KeyW', 90); aim(1.1); }
        await click();
        await sleep(420);
      }
    }
  };

  const gun = () => g.s.weapon;
  const tour = async (id) => {
    const out = {}, say = (name, r) => { out[name] = r.picture; out[name + ' '] = `${name}: ${r.note}`; }, to = (a, b, n) => LAB.range(a, b, n);
    if (ROOM.slot === 2) {
      say('cuts', await film(() => click(1250), to(0.06, 1.7, 16)));
      await sleep(900);
      say('stab', await film(() => click(60, true), to(0.04, 0.9, 8)));
      await sleep(900);
      let killed = false;
      const own = vm.onKnifeKill;
      say('kill', await film(() => knifeSomebody(() => killed), [0.02, 0.1, 0.2, 0.35, 0.6, 0.9, 1.3, 2], (go) => { vm.onKnifeKill = function () { own.call(this); killed = true; go(); }; }));
      killed = true;
      delete vm.onKnifeKill;
      await sleep(800);
    } else {
      const T = LAB.WEAPONS[id].reloadTime;
      say('shots', await film(() => click(500), to(0.02, 0.8, 8)));
      await sleep(900);
      say('reload', await film(() => key('KeyR'), to(0.05, T, 12)));
      await sleep(900);
      // Shot dry; it starts by itself, or with R.
      say('empty', await film(async () => { while (gun().mag > 0) { await click(300); await sleep(60); } await sleep(150); if (!gun().reloading) await key('KeyR'); }, to(0.05, T, 12), (go) => { const dry = setInterval(() => { if (gun().mag === 0 && gun().reloading) { clearInterval(dry); go(); } }, 4); }));
      await sleep(1200);
    }
    if (ROOM.slot !== 2) {
      say('aim', await film(async () => { g.input.ads = true; await sleep(700); await click(); await sleep(500); g.input.ads = false; }, [0.05, 0.15, 0.3, 0.6, 0.73, 0.78, 0.85, 1.05]));
      await sleep(600);
    }
    say('look', await film(() => vm.inspect(), to(0.1, 3, 8)));
    ROOM.own.forEach((v, i) => (g.settings.loadout[i] = v));
    out.errors = errors.length ? 'ERRORS\n' + errors.join('\n') : 'no errors';
    return out;
  };
  window.ROOM = { join, tour, film, cmd, key, click, aim, people, knifeSomebody, errors, slot: 0, own: [] };
})()
