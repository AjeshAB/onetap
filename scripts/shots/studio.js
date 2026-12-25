(async () => {
  const g = blockops;
  const src = await (await fetch('/src/game/Game.ts')).text();
  const url = (re) => [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]).find((u) => re.test(u));
  const THREE = await import(url(/deps\/three\.js/));
  const { Character } = await import(url(/character\/Character\.ts/) ?? '/src/render/character/Character.ts');
  const Skins = await import('/src/render/character/DefaultSkins.ts');
  const Water = await import(url(/Water\.ts/));
  const { waterUniforms } = await import('/src/render/WaterShader.ts');
  const shared = await import(url(/shared/));
  const gl = g.renderer.gl, scene = g.scene;
  document.querySelectorAll('body > *').forEach((e) => { if (!e.contains(gl.domElement) && e !== gl.domElement) e.style.display = 'none'; });
  g.updateMenuCamera = () => {};
  g.renderer.adapt = () => {};
  const cast = new THREE.Group(); scene.add(cast);
  const rim = new THREE.DirectionalLight(0xffffff, 0); scene.add(rim, rim.target);
  const V = (a) => new THREE.Vector3(...a);
  const S = { THREE, g, cast, people: [], Water };
  S.clear = () => { cast.clear(); S.people = []; };
  S.map = async (id, time) => {
    S.clear();
    const m = shared.MAPS.find((x) => x.id === id);
    g.setMap(shared.mapAt(m.def, time)); await g.mapReady; await new Promise((r) => setTimeout(r, 1500));
    return g.map.name;
  };
  /** A player: { skin, gun, at: [x, y, z], yaw (deg), pitch, pose: {speed, crouched, ads, sprint…}, fired, swing } */
  S.op = async (o) => {
    const c = new Character(Skins.defaultSkinTexture(o.skin ?? 'sas'));
    if (o.gun !== null) c.setWeapon(o.gun ?? 'longbow');
    const n = new THREE.Group(); n.add(c.root); cast.add(n);
    const p = o.pose ?? {}, at = V(o.at), yaw = (o.yaw ?? 0) * Math.PI / 180;
    const anim = { moveX: p.mx ?? 0, moveZ: p.mz ?? -1, sprinting: !!p.sprint, ads: !!p.ads, reloading: false };
    const step = (k) => { for (let i = 0; i < k; i++) c.update(1 / 60, at, yaw, o.pitch ?? 0, p.speed ?? 0, !!p.crouched, p.grounded ?? true, !!p.sliding, anim); };
    step(30); await new Promise((r) => setTimeout(r, 900)); step(30 + (o.t ?? 0));
    if (o.fired) { c.fire(); step(2); }
    if (o.swing) { c.swing(false); step(o.swing); } // (a knife, so many frames into a slash)
    const e = { c, o, muzzle: new THREE.Vector3(), dir: new THREE.Vector3() }; S.people.push(e); return e;
  };
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false;
  const qs = new THREE.Scene(); qs.add(quad); const qc = new THREE.Camera();
  const vs = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const depthMat = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, uniforms: { t: { value: null }, n: { value: 0 }, f: { value: 0 } }, vertexShader: vs, fragmentShader: `
    varying vec2 vUv; uniform sampler2D t; uniform float n, f;
    void main(){ float z = texture2D(t, vUv).r * 2.0 - 1.0; float d = 2.0 * n * f / (f + n - z * (f - n)); float v = clamp(d / 200.0, 0.0, 0.9999) * 255.0; float a = floor(v); v = (v - a) * 255.0; float b = floor(v); gl_FragColor = vec4(a / 255.0, b / 255.0, v - b, 1.0); }` });
  const NS = 6, NP = 8;
  const volMat = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, uniforms: {
    t: { value: null }, sh: { value: null }, shM: { value: new THREE.Matrix4() }, iP: { value: new THREE.Matrix4() }, iV: { value: new THREE.Matrix4() }, cam: { value: new THREE.Vector3() },
    sunD: { value: new THREE.Vector3(0, 1, 0) }, sunC: { value: new THREE.Vector3() }, amb: { value: new THREE.Vector3() }, hg: { value: 0.5 }, far: { value: 60 }, h0: { value: 0 }, hk: { value: 0 }, ext: { value: 0.02 }, gain: { value: 1 }, box: { value: new THREE.Vector4(-1e3, 1e3, -1e3, 1e3) },
    sP: { value: Array.from({ length: NS }, () => new THREE.Vector3()) }, sD: { value: Array.from({ length: NS }, () => new THREE.Vector3(0, 0, 1)) }, sC: { value: Array.from({ length: NS }, () => new THREE.Vector3()) }, sA: { value: Array.from({ length: NS }, () => new THREE.Vector2(0.9, 0.98)) },
    pP: { value: Array.from({ length: NP }, () => new THREE.Vector3()) }, pC: { value: Array.from({ length: NP }, () => new THREE.Vector4()) } }, vertexShader: vs, fragmentShader: `
    varying vec2 vUv; uniform sampler2D t, sh; uniform mat4 shM, iP, iV; uniform vec3 cam, sunD, sunC, amb; uniform float hg, far, h0, hk, ext, gain; uniform vec4 box;
    uniform vec3 sP[${NS}], sD[${NS}], sC[${NS}]; uniform vec2 sA[${NS}]; uniform vec3 pP[${NP}]; uniform vec4 pC[${NP}];
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); float r = 0.0; for (int k = 0; k < 8; k++) { vec3 o = vec3(k & 1, (k >> 1) & 1, (k >> 2) & 1); vec3 w = mix(1.0 - f, f, o); r += w.x*w.y*w.z * fract(sin(dot(i + o, vec3(12.99, 78.23, 37.72))) * 43758.5453); } return r; }
    void main(){
      float z = texture2D(t, vUv).r * 2.0 - 1.0; vec4 v = iP * vec4(vUv * 2.0 - 1.0, z, 1.0); v /= v.w; vec3 w = (iV * v).xyz; vec3 d = w - cam; float L = min(length(d), far); d = normalize(d);
      const int N = 160; float st = L / float(N); float t0 = h(gl_FragCoord.xy) * st; vec3 sum = vec3(0.0); float T = 1.0;
      float c = dot(d, sunD); float ph = (1.0 - hg*hg) / pow(1.0 + hg*hg - 2.0*hg*c, 1.5);
      for (int i = 0; i < N; i++) {
        vec3 p = cam + d * (t0 + st * float(i));
        float den = exp(-max(0.0, p.y - h0) * hk) * (0.7 + 0.6 * n3(p * 0.7)); vec3 l = amb;
        if (sunC.r + sunC.g + sunC.b > 0.0 && p.x > box.x && p.x < box.y && p.z > box.z && p.z < box.w) { vec4 q = shM * vec4(p, 1.0); q.xyz = q.xyz / q.w * 0.5 + 0.5; float lit = 1.0; if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) lit = step(q.z - 0.0006, texture2D(sh, q.xy).r); l += sunC * ph * lit; }
        for (int k = 0; k < ${NS}; k++) { if (sC[k].r + sC[k].g + sC[k].b <= 0.0) continue; vec3 a = p - sP[k]; float r = length(a); a /= r; l += sC[k] * smoothstep(sA[k].x, sA[k].y, dot(a, sD[k])) / (0.25 + r * r * 0.12); }
        for (int k = 0; k < ${NP}; k++) { if (pC[k].w <= 0.0) continue; vec3 a = p - pP[k]; float r2 = dot(a, a); l += pC[k].rgb / (0.03 + r2) * max(0.0, 1.0 - r2 / (pC[k].w * pC[k].w)); }
        sum += T * l * den * st; T *= exp(-ext * den * st);
      }
      gl_FragColor = vec4(sqrt(clamp(sum * gain, 0.0, 1.0)), 1.0);
    }` });
  let rt = null, srt = null; const scam = new THREE.OrthographicCamera(-50, 50, 50, -50, 1, 220);
  const pass = (mat) => { quad.material = mat; gl.setRenderTarget(null); gl.clear(); gl.render(qs, qc); return gl.domElement.toDataURL('image/png'); };
  S.layers = {};
  /**
   * One picture, in layers. o: { pos, to, mm | fov, near, w, h, fog: [near, far, color], rimDir, rimC, rim,
   *  vol: { sunDir, sun, amb, hg, far, h0, hk, ext, gain, box, spots, pts } }
   */
  const at = (p) => typeof p === 'string' ? S.gunTip(+p.slice(3)) : p;
  S.shot = (o) => {
    o = { ...o, vol: o.vol && { ...o.vol, pts: (o.vol.pts ?? []).map((p) => [at(p[0]), ...p.slice(1)]) } };
    const w = o.w ?? 1920, h = o.h ?? 840, cam = g.camera;
    const keep = { fov: cam.fov, near: cam.near, far: cam.far };
    cam.fov = o.fov ?? (2 * Math.atan((18 / o.mm) * (h / w)) * 180) / Math.PI; cam.near = o.near ?? 0.05; cam.far = 300; cam.aspect = w / h;
    cam.position.set(...o.pos); cam.up.set(Math.sin((o.roll ?? 0) * Math.PI / 180), Math.cos((o.roll ?? 0) * Math.PI / 180), 0); cam.lookAt(...o.to); cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
    g.sky.position.copy(cam.position);
    gl.setPixelRatio(1); gl.setSize(w, h, false);
    const fog = scene.fog, fk = [fog.near, fog.far, fog.color.clone()];
    g.lightViewmodel?.();
    const hemi = g.hemi?.intensity;
    if (o.hemi != null && g.hemi) g.hemi.intensity = o.hemi;
    if (o.fog) { fog.near = o.fog[0]; fog.far = o.fog[1]; if (o.fog[2] != null) fog.color.setHex(o.fog[2]); }
    rim.intensity = o.rim ?? 0; if (o.rim) { rim.color.setHex(o.rimC ?? 0xffffff); rim.position.set(...o.rimDir).multiplyScalar(60); rim.target.position.set(0, 0, 0); rim.target.updateMatrixWorld(); }
    const spots = o.vol?.spots ?? [];
    // the water: { wave: how much taller the waves are, t: the moment } for the picture only
    const wAt = waterUniforms.uWaterAt.value, wKeep = [wAt.map((v) => v.w), waterUniforms.uWaterTime.value];
    if (o.water) { wAt.forEach((v) => (v.w *= o.water.wave ?? 1)); if (o.water.t != null) waterUniforms.uWaterTime.value = o.water.t; }
    Water.prepareWater(gl, scene, cam);
    gl.setRenderTarget(null); gl.clear(); gl.render(scene, cam);
    // (the water leaves notes for itself in the alpha, which would show as white lines in a PNG)
    const raw = gl.getContext(); raw.colorMask(false, false, false, true); raw.clearColor(0, 0, 0, 1); raw.clear(raw.COLOR_BUFFER_BIT); raw.colorMask(true, true, true, true); gl.resetState();
    S.layers.color = gl.domElement.toDataURL('image/png');
    if (!rt || rt.width !== w || rt.height !== h) { rt?.dispose(); rt = new THREE.WebGLRenderTarget(w, h); rt.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType); }
    g.sky.visible = false;
    gl.setRenderTarget(rt); gl.clear(); gl.render(scene, cam);
    depthMat.uniforms.t.value = rt.depthTexture; depthMat.uniforms.n.value = cam.near; depthMat.uniforms.f.value = cam.far; S.layers.depth = pass(depthMat);
    if (o.vol) {
      const v = o.vol, u = volMat.uniforms;
      if (v.sunDir) {
        if (!srt) { srt = new THREE.WebGLRenderTarget(4096, 4096); srt.depthTexture = new THREE.DepthTexture(4096, 4096, THREE.FloatType); }
        const c = V(v.center ?? o.to), D = V(v.sunDir).normalize(), R = v.size ?? 40; Object.assign(scam, { left: -R, right: R, top: R, bottom: -R }); scam.position.copy(c).addScaledVector(D, 100); scam.up.set(0, Math.abs(D.y) > 0.95 ? 0 : 1, Math.abs(D.y) > 0.95 ? 1 : 0); scam.lookAt(c); scam.updateProjectionMatrix(); scam.updateMatrixWorld(true);
        const hid = []; for (const nme of v.hide ?? []) scene.traverse((x) => { if (x.name === nme && x.visible) { x.visible = false; hid.push(x); } });
        const wasFog = scene.fog; gl.setRenderTarget(srt); gl.clear(); gl.render(scene, scam); hid.forEach((x) => (x.visible = true)); scene.fog = wasFog;
        u.sh.value = srt.depthTexture; u.shM.value.multiplyMatrices(scam.projectionMatrix, scam.matrixWorldInverse); u.sunD.value.copy(D);
      }
      u.sunC.value.set(...(v.sunDir ? v.sun : [0, 0, 0])); u.amb.value.set(...(v.amb ?? [0, 0, 0])); u.hg.value = v.hg ?? 0.5; u.far.value = v.far ?? 60; u.h0.value = v.h0 ?? 0; u.hk.value = v.hk ?? 0; u.ext.value = v.ext ?? 0.02; u.gain.value = v.gain ?? 1; u.box.value.set(...(v.box ?? [-1e3, 1e3, -1e3, 1e3]));
      u.t.value = rt.depthTexture; u.iP.value.copy(cam.projectionMatrixInverse); u.iV.value.copy(cam.matrixWorld); u.cam.value.copy(cam.position);
      for (let k = 0; k < NS; k++) { const s = spots[k]; u.sC.value[k].set(0, 0, 0); if (s) { u.sP.value[k].set(...s[0]); u.sD.value[k].set(...s[1]).normalize(); u.sC.value[k].set(...s[2]); u.sA.value[k].set(...(s[3] ?? [0.93, 0.985])); } }
      for (let k = 0; k < NP; k++) { const p = (v.pts ?? [])[k]; u.pC.value[k].w = 0; if (p) { u.pP.value[k].set(...p[0]); u.pC.value[k].set(...p[1], p[2] ?? 6); } }
      S.layers.vol = pass(volMat);
    } else S.layers.vol = null;
    wAt.forEach((v, i) => (v.w = wKeep[0][i])); waterUniforms.uWaterTime.value = wKeep[1];
    g.sky.visible = true; rim.intensity = 0; if (g.hemi) g.hemi.intensity = hemi;
    fog.near = fk[0]; fog.far = fk[1]; fog.color.copy(fk[2]); Object.assign(cam, keep); cam.up.set(0, 1, 0);
    g.renderer.resize(); cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix();
    return [w, h, spots.length];
  };
  S.gunTip = (i) => { const e = S.people[i], p = new THREE.Vector3(); e.c.gun.updateWorldMatrix(true, false); return p.copy(e.c.muzzle).applyMatrix4(e.c.gun.matrixWorld).toArray(); };
  S.names = () => { const s = new Set(); scene.traverse((x) => x.name && s.add(x.name)); return [...s].slice(0, 60); };
  window.S = S;
  return 'studio ready';
})()
