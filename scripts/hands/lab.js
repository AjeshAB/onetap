// The lab (scripts/hands/hands.mjs): the real viewmodel on the menu page, stepped by hand, joining nothing. Only the gun,
// the hands and flat light, so shapes and gaps read. It reaches into the viewmodel's insides: when something there gets a
// new name, this is where it breaks.
(async () => {
  const vm = blockops.viewmodel, gl = blockops.renderer.gl;
  const from = (f) => import(`/src/${f}.ts`);
  const [{ visualFor }, { defaultSkinTexture }, { GUN_MOVES }, { KNIFE_MOVES }, { GUN_FLOURISHES }, { BONE }, { CH }] = await Promise.all(
    ['game/WeaponCatalog', 'render/character/DefaultSkins', 'render/GunMoves', 'render/KnifeMoves', 'render/GunFlourishes', 'render/character/CharacterGeometry', 'render/HandMoves'].map(from));
  const { WEAPONS } = await import(`/@fs/${REPO}/packages/shared/src/index.ts`);
  const T = await import(performance.getEntriesByType('resource').map((r) => r.name).find((n) => /deps\/three\.js/.test(n)));
  const V = (...a) => new T.Vector3(...a);
  /** Half the picture is this many % of its height at 1 m (the viewmodel's camera: 55° high). */
  const K = 50 / Math.tan((vm.camera.fov / 2) * Math.PI / 180);
  const STILL = { ads: 0, speed: 0, grounded: true, mouseDX: 0, mouseDY: 0, reload: 0, sliding: false, sprinting: false };
  const range = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / Math.max(1, n - 1));
  /** The slash interval of a held button (KNIFE.slash.interval). */
  const AGAIN = 0.4;

  const lamps = [new T.DirectionalLight(0xffffff, 2.6), new T.AmbientLight(0xffffff, 1.6)];
  lamps[0].position.set(-1, 2, 2);
  vm.scene.add(...lamps);
  const size = (w, h) => { gl.setPixelRatio(1); gl.setSize(w, h, false); vm.resize(w / h); vm.setHidden(false); vm.setArmsSkin(defaultSkinTexture('sas'), false); vm.camera.layers.enableAll(); };
  const draw = () => {
    vm.setLight(new T.Color(0xcfe6ff), new T.Color(0x6a5a4a), new T.Color(0xfff1d6));
    vm.fill.intensity = 4;
    gl.setRenderTarget(null);
    vm.scene.background = new T.Color(0x8a939d);
    gl.clear();
    gl.render(vm.scene, vm.camera);
  };
  const put = async (id, kit = {}) => { await vm.setWeapon(visualFor(id), !!kit.barrel, kit.optic ?? null, kit.underbarrel ?? null, kit.rail ?? null); await new Promise((r) => setTimeout(r, 400)); };

  /**
   * One move of one weapon, ready to be played: how long, how it starts, what happens at `t`, and what the game would tell
   * the viewmodel at `t` (rounds left, how far the reload is).
   */
  const move = (id, name, o = {}) => {
    const g = GUN_MOVES[id], k = KNIFE_MOVES[id], d = WEAPONS[id];
    if (!g && !k) throw new Error(`no weapon "${id}": ${LAB.ids().join(' ')}`);
    const R = { id, name, kit: o.kit, rest: { mag: 9 }, opt: () => ({ mag: 9 }) };
    if (name === 'run') return { ...R, rest: { sprinting: true, speed: 8.4 }, len: 0.8, opt: () => ({ sprinting: true, speed: 8.4 }) };
    if (k) {
      const swings = (at, stabs) => { let n = 0; return { start: () => { n = 0; vm.sinceSwing = 99; vm.combo = 0; }, step: (t) => { while (n < at.length && t >= at[n]) vm.onSwing(stabs.includes(n++)); } }; };
      if (name === 'cuts') { const gap = o.gap ?? AGAIN, at = o.at ?? range(0.01, 0.01 + gap * k.slashes.length, k.slashes.length + 1); return { ...R, ...swings(at, []), len: at[at.length - 1] + 1.2 }; }
      if (name === 'stab') return { ...R, ...swings([0.01], [0]), len: k.stab.len + 0.1 };
      if (name === 'kill') { const s = swings([0.01], []); let done = false; return { ...R, start: () => { s.start(); done = false; vm.blood.clear(); }, step: (t) => { s.step(t); if (!done && t > 0.07) { done = true; vm.onKnifeKill(); } }, len: k.kill.len + 0.7 }; }
      const m = name === 'look' ? k.inspect : k[name];
      if (m) return { ...R, start: () => vm.playKnife(m, name === 'draw' ? 0 : 0.12), len: m.len + 0.2 };
    } else {
      const reload = (mag) => ({ ...R, rest: { mag }, len: d.reloadTime * 1.05, opt: (t) => (t < d.reloadTime ? { mag, reload: Math.max(1e-4, t / d.reloadTime) } : { mag: d.magSize, reload: 0 }) });
      if (name === 'reload' && g.reload) return reload(Math.max(1, d.magSize >> 1));
      if (name === 'empty' && g.reload) return reload(0);
      if ((name === 'shells' || name === 'reload' || name === 'empty') && g.shells) {
        const S = d.shellReload, n = o.shells ?? 3, mag = name === 'empty' ? 0 : d.magSize - n, all = d.magSize - mag;
        return { ...R, rest: { mag }, len: S.start + S.perShell * all + 1.3, opt: (t) => { const m = Math.min(d.magSize, mag + Math.max(0, Math.floor((t - S.start) / S.perShell))); return m >= d.magSize ? { mag: m, reload: 0 } : { mag: m, reload: t < S.start ? 0 : ((t - S.start) % S.perShell) / S.perShell, shellReload: true }; } };
      }
      if (name === 'draw') return { ...R, start: () => { vm.draw = 1; vm.start('draw', g.draw, 0); }, len: g.draw.len + 0.2 };
      if (name === 'flourish' && GUN_FLOURISHES[id]) return { ...R, start: () => { vm.draw = 1; vm.start('show', GUN_FLOURISHES[id], 0); }, len: GUN_FLOURISHES[id].len + 0.2 };
      if (name === 'look') return { ...R, start: () => vm.inspect(), len: g.look.len + 0.2 };
      if (name === 'shot') { let fired = false; return { ...R, start: () => { fired = false; }, step: (t) => { if (!fired && t >= 0.02) { fired = true; vm.onShot(); } }, len: Math.max(0.5, (g.cycle?.len ?? 0) + 0.1) }; }
      if (name === 'cycle' && g.cycle) return { ...R, start: () => vm.onShot(), len: g.cycle.len + 0.1 };
    }
    throw new Error(`the ${id} has no move "${name}"`);
  };
  /** Plays it from rest in steps of `dt`, calling `see(t)` before each. */
  const play = async (R, dt, see, w = 960, h = 540) => {
    await put(R.id, R.kit);
    size(w, h);
    for (let i = 0; i < 150; i++) vm.update(1 / 60, { ...STILL, ...R.rest });
    R.start?.();
    vm.update(1e-6, { ...STILL, ...R.opt(1e-4) });
    for (let t = 0; t <= R.len + 1e-6; ) {
      see(t);
      t += dt;
      R.step?.(t);
      vm.update(dt, { ...STILL, ...R.opt(t) });
    }
    vm.stopMove();
  };
  const settle = () => { vm.camera.updateMatrixWorld(true); vm.root.updateWorldMatrix(true, true); vm.arms.mesh.updateWorldMatrix(true, true); return vm.camera.matrixWorldInverse; };
  /** The two fists, as the camera sees them (null: that arm isn't there). */
  const fist = (right) => { const b = vm.arms.bones, i = right ? BONE.armRU : BONE.armLU; return b[i + 1] && b[i].scale.x ? V(0, -vm.arms.layout.arm.grip, 0).applyMatrix4(b[i + 1].matrixWorld).applyMatrix4(vm.camera.matrixWorldInverse) : null; };
  /** % of the picture's height from its middle. */
  const seen = (p) => (p.z > -0.06 ? null : [(p.x / -p.z) * K, (p.y / -p.z) * K]);

  /** A contact sheet. */
  const film = async (id, name, o = {}) => {
    const R = move(id, name, o), n = o.n ?? 16, cols = o.cols ?? 4, at = o.times ?? range(o.from ?? 0, o.to ?? R.len, n), [cx, cy, cw, ch] = o.crop ?? [0, 0, 1, 1];
    const w = o.w ?? Math.round(1680 / cols), h = Math.round((w * 9 * ch) / (16 * cw)), W = Math.min(1920, Math.round(w / cw)), H = Math.round((W * 9) / 16);
    const cv = document.createElement('canvas'), x = cv.getContext('2d');
    cv.width = cols * w;
    cv.height = Math.ceil(at.length / cols) * h;
    x.font = '13px sans-serif';
    let c = 0;
    const begin = R.start;
    R.start = () => { vm.blood.clear(); for (let i = 0; i < (o.kills ?? 0); i++) vm.blood.add(); begin?.(); };
    await play(R, 1 / 240, (t) => {
      while (c < at.length && t >= at[c] - 1e-6) {
        const px = (c % cols) * w, py = Math.floor(c / cols) * h;
        draw();
        x.drawImage(gl.domElement, cx * W, cy * H, cw * W, ch * H, px, py, w, h);
        x.fillStyle = '#c00'; // the crosshair, if it's in the picture
        const qx = px + ((0.5 - cx) / cw) * w, qy = py + ((0.5 - cy) / ch) * h;
        if (qx > px && qx < px + w && qy > py && qy < py + h) x.fillRect(qx - 1, qy - 1, 3, 3);
        x.fillStyle = '#fff';
        x.fillText(`${id} ${name} ${at[c].toFixed(3)}`, px + 5, py + 14);
        c++;
      }
    }, W, H);
    vm.blood.clear();
    return cv.toDataURL('image/jpeg', 0.88);
  };

  /** Held poses by channel, side by side: LAB.poses('longbow', [{ rz: -0.6 }, { rz: -0.8, x: 0.03 }]). */
  const poses = async (id, list, cols = 4, w = 420, h = 236) => {
    const cv = document.createElement('canvas'), x = cv.getContext('2d');
    cv.width = Math.min(cols, list.length) * w;
    cv.height = Math.ceil(list.length / cols) * h;
    await put(id);
    size(w, h);
    for (let i = 0; i < 90; i++) vm.update(1 / 60, { ...STILL, mag: 9 });
    list.forEach((p, i) => {
      vm.stopMove();
      vm.start('show', { len: 1e6 }, 0);
      vm.hand.play({ len: 1e6, ...Object.fromEntries(Object.entries(p).map(([c, v]) => [c, [[0, v]]])) }, 0);
      vm.update(1e-6, { ...STILL, mag: 9 });
      draw();
      const px = (i % cols) * w, py = Math.floor(i / cols) * h;
      x.drawImage(gl.domElement, px, py);
      x.fillStyle = '#fff';
      x.fillText(JSON.stringify(p), px + 5, py + 14);
    });
    vm.stopMove();
    return cv.toDataURL('image/jpeg', 0.88);
  };

  // ------------------------------------------------------------- how fast (limits: HandMoves.ts → Ease)

  const HZ = 180, FRAME = HZ / 60;
  const corners = new Map();
  const box = (g) => {
    let b = corners.get(g);
    if (b) return b;
    g.boundingBox ?? g.computeBoundingBox();
    const { min: a, max: c } = g.boundingBox;
    b = [g.boundingBox.getCenter(V())];
    for (const x of [a.x, c.x]) for (const y of [a.y, c.y]) for (const z of [a.z, c.z]) b.push(V(x, y, z));
    corners.set(g, b);
    return b;
  };
  /** Everything that moves on its own: how it's turned, and where the corners of its box are in the picture. */
  const parts = () => {
    const inv = settle(), list = {};
    const add = (name, o) => { if (o?.visible) list[name] = { q: o.getWorldQuaternion(new T.Quaternion()), ps: o.isMesh ? box(o.geometry).map((p) => seen(p.clone().applyMatrix4(o.matrixWorld).applyMatrix4(inv))) : null }; };
    const gun = (p, s) => { if (!p) return; add('gun' + s, p.root.children[0]); if (p.held?.visible) add('magazine' + s, p.held); add('action' + s, p.act.children[0]); add('cylinder' + s, p.drum?.children[0]); };
    const mesh = (o) => (o.isMesh ? o : o.children.find((c) => c.isMesh));
    if (vm.rig?.blade) { add('blade', mesh(vm.rig.blade)); add('handle', mesh(vm.rig.free)); add('grip', vm.body); }
    else if (vm.parts) { gun(vm.parts, ''); if (vm.dual) gun(vm.partsL, ' left'); }
    else add('gun', vm.model);
    for (const right of [true, false]) { const p = fist(right); if (p) list[right ? 'right hand' : 'left hand'] = { q: new T.Quaternion(), ps: [seen(p)] }; }
    return list;
  };
  const LIMIT = { gun: 12.5, spin: 16.5, strike: 19.5, travel: 16 };
  /** The most every part turns (degrees) and travels (% of the picture's height) in a 60 Hz frame, while it's in the picture. */
  const speed = async (R) => {
    const tr = [];
    await play(R, 1 / HZ, () => tr.push(parts()));
    const half = 50 * vm.camera.aspect, on = (p) => p && Math.abs(p[1]) < 50 && Math.abs(p[0]) < half;
    const strike = ['cuts', 'stab', 'kill'].includes(R.name), out = [];
    for (const n of new Set(tr.flatMap(Object.keys))) {
      let turn = [0, 0], go = [0, 0];
      for (let i = FRAME; i < tr.length; i++) {
        const a = tr[i - FRAME][n], b = tr[i][n], t = (i - FRAME / 2) / HZ;
        if (!a || !b || (a.ps && !a.ps.some(on) && !b.ps.some(on))) continue;
        const d = (a.q.angleTo(b.q) * 180) / Math.PI, c = a.ps?.[0], e = b.ps?.[0];
        if (d > turn[0]) turn = [d, t];
        if (c && e && (on(c) || on(e)) && Math.hypot(c[0] - e[0], c[1] - e[1]) > go[0]) go = [Math.hypot(c[0] - e[0], c[1] - e[1]), t];
      }
      const fast = turn[0] > (strike ? LIMIT.strike : LIMIT.spin), far = go[0] > LIMIT.travel, spin = !strike && !fast && turn[0] > LIMIT.gun;
      if (fast || far || spin || LAB.all) out.push(`    ${n}: ${turn[0].toFixed(0)}° at ${turn[1].toFixed(2)} s, ${go[0].toFixed(0)} % at ${go[1].toFixed(2)} s${fast || far ? '  <- TOO FAST' : spin ? '  (fine only if this is a full spin)' : ''}`);
    }
    return `  ${R.name}${R.note ?? ''}: ${out.length ? '\n' + out.join('\n') : 'ok'}`;
  };
  const audit = async (id) => {
    const o = [id], go = async (name, x, note) => { let R; try { R = move(id, name, x); } catch { return; } o.push(await speed({ ...R, note })); };
    if (KNIFE_MOVES[id]) {
      // The button held, then clicks further and further apart: a later one takes over from a hand on its way home.
      for (const gap of [AGAIN, 0.45, 0.5, 0.55, 0.6, 0.7, 0.8, 1]) await go('cuts', { gap }, `, every ${gap} s`);
      for (const n of ['stab', 'kill', 'draw', 'look']) await go(n);
    } else for (const n of ['reload', 'empty', 'draw', 'look', 'cycle', 'flourish']) await go(n);
    return o.join('\n');
  };

  // ------------------------------------------------------------- which way the edge looks, and where the hands are

  const edge = async (id) => {
    const o = [];
    for (const name of ['cuts', 'stab']) {
      const R = move(id, name), dt = 1 / 240, rows = [], swing = vm.onSwing;
      let was = null, t0 = 0, click = 9;
      vm.onSwing = function (...a) { click = 0; swing.apply(this, a); };
      await play(R, dt, (t) => {
        const inv = settle(), m = vm.rig.mid.matrixWorld, tip = vm.rig.tip.getWorldPosition(V()).applyMatrix4(inv);
        const way = (x, y, z) => V(x, y, z).transformDirection(m).transformDirection(inv), along = way(0, 0, -1);
        if (was) { const d = tip.clone().sub(was), v = d.length() / dt; d.addScaledVector(along, -d.dot(along)); if ((click += dt) < 0.3 && v > 1.2 && t - t0 > 0.018) { t0 = t; const p = seen(tip) ?? [0, 0]; rows.push(`    ${t.toFixed(3)} s  ${((d.angleTo(way(0, -1, 0)) * 180) / Math.PI).toFixed(0)}°  ${v.toFixed(1)} m/s  tip at ${p[0].toFixed(0)}, ${p[1].toFixed(0)} %`); } }
        was = tip;
      });
      delete vm.onSwing;
      o.push(`${id} ${name} (0° = the edge goes first, 180° = its back does${name === 'stab' && id !== 'tomahawk' ? '; a thrust goes along the point, so this says little' : ''})\n${rows.join('\n')}`);
    }
    return o.join('\n');
  };
  /** Both fists in the camera's frame (m: x right, y up, z towards you). Under the picture: y below −0.52 × the distance. */
  const where = async (id, name, o = {}) => {
    const R = move(id, name, o), at = range(o.from ?? 0, o.to ?? R.len, o.n ?? 20), rows = [];
    let c = 0;
    await play(R, 1 / 240, (t) => {
      while (c < at.length && t >= at[c] - 1e-6) {
        settle();
        const say = (p) => { if (!p) return 'not there'; const s = seen(p); return `${[p.x, p.y, p.z].map((v) => v.toFixed(3)).join(', ')} ${!s || Math.abs(s[1]) > 50 || Math.abs(s[0]) > 50 * vm.camera.aspect ? '(out of the picture)' : `(${s[0].toFixed(0)}, ${s[1].toFixed(0)} %)`}`; };
        rows.push(`  ${at[c].toFixed(2)} s  right ${say(fist(true))}   left ${say(fist(false))}`);
        c++;
      }
    });
    return `${id} ${name}\n${rows.join('\n')}`;
  };

  window.LAB = { vm, gl, T, CH, WEAPONS, GUN_MOVES, KNIFE_MOVES, STILL, all: false, range, put, size, draw, move, play, film, poses, speed, audit, edge, where, ids: () => [...Object.keys(GUN_MOVES), ...Object.keys(KNIFE_MOVES)] };
})()
