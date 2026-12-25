/**
 * Dev tool: look at a map on its own, without touching the game.
 * Open http://localhost:5174/mapview.html (?map=saffron, ?time=night)
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AFTERHOURS_AREAS, PLAYER, PlayerBody, SAFFRON_AREAS, mapAt, mapById, TICK_DT, createMapWorld, initPhysics, type MapDef } from '@blockops/shared';
import { buildMapMeshes } from '../render/MapBuilder.ts';
import { createSky } from '../render/Sky.ts';
import { updateClub } from '../render/ClubShow.ts';
import { enableShotLights } from '../render/ShotLights.ts';
import { prepareWater, updateWater, wade, waterCross, waterState, setWaterQuality } from '../render/Water.ts';

// ?map=saffron picks the map, ?time=night the time of day (where the map has one)
const params = new URLSearchParams(location.search);
const picked = mapById(params.get('map') ?? 'saffron');
let map: MapDef = mapAt(picked.def, params.get('time'));
// ?raw: a seamless map drawn box by box, to compare (skin.ts)
if (params.has('raw')) map = { ...map, seamless: false };
const AREAS: Record<string, { name: string; p: [number, number] }[]> = { saffron: SAFFRON_AREAS, afterhours: AFTERHOURS_AREAS };
const areas = AREAS[picked.id] ?? [];
/** Blocks whose underside is above this are treated as roofs (hidden with R). */
const ROOF_Y = 4.7;

document.getElementById('name')!.textContent = `${map.name} · ${map.blocks.length} blocks`;

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(map.fog.color, map.fog.near, map.fog.far);
const sky = createSky(map);
scene.add(sky);
scene.add(new THREE.HemisphereLight(map.ambient.sky, map.ambient.ground, map.ambient.intensity));
const sun = new THREE.DirectionalLight(map.sun.color, map.sun.intensity);
sun.position.set(...map.sun.dir).normalize().multiplyScalar(90);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
const half = Math.max(map.size[0], map.size[1]) * 0.75;
Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 220 });
sun.shadow.bias = -0.0004;
scene.add(sun);

const aniso = renderer.capabilities.getMaxAnisotropy();
const isRoof = (b: MapDef['blocks'][number]) => b.p[1] - b.s[1] / 2 >= ROOF_Y;
const body = buildMapMeshes(map, aniso, { only: (b) => !isRoof(b) });
const roofs = buildMapMeshes(map, aniso, { only: isRoof, props: false });
if (map.club || map.water) for (const g of [body, roofs]) enableShotLights(g, { club: !!map.club, water: !!map.water });
scene.add(body, roofs);
/** A club's song position (s): runs by itself, or held still for a picture (mapview.song). */
let songAt: number | null = null, songName = '';
/** A blackout, held still for a picture: 'out' in the dark, 'after' the slam. */
let power: 'on' | 'out' | 'after' = 'on';
function clubAt(t: number, dt: number) {
  if (!map.club) return;
  const dark = power === 'on' ? undefined : power === 'out' ? ([t - 1, t + 9] as [number, number]) : ([t - 60, t - 50] as [number, number]);
  updateClub({ song: power === 'out' ? null : songName || Object.keys(map.club.set.songs)[0]!, t, clock: t }, dark, dt);
}
/** A test's own work each frame (mapview.each): something wading through the water, say. */
let perFrame: ((dt: number) => void) | null = null;

// Spawn markers
for (const s of map.spawns) {
  const m = new THREE.Mesh(
    new THREE.ConeGeometry(0.35, 1.1, 4),
    new THREE.MeshBasicMaterial({ color: s.p[2] < 0 ? 0x2f9a93 : 0xe8842c }),
  );
  m.position.set(s.p[0], s.p[1] + 2.4, s.p[2]);
  m.rotation.x = Math.PI;
  m.name = 'spawn-marker';
  scene.add(m);
}

// Area labels
const labels = new THREE.Group();
for (const a of areas) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.font = 'bold 44px "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(0,0,0,.8)';
  ctx.strokeText(a.name.toUpperCase(), 256, 48);
  ctx.fillStyle = '#fff';
  ctx.fillText(a.name.toUpperCase(), 256, 48);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  s.scale.set(8, 1.5, 1);
  s.position.set(a.p[0], 9, a.p[1]);
  s.renderOrder = 10;
  labels.add(s);
}
scene.add(labels);

const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 600);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.495;

function view(pos: [number, number, number], target: [number, number, number]) {
  camera.position.set(...pos);
  controls.target.set(...target);
  controls.update();
}
const VIEWS: Record<string, () => void> = {
  KeyT: () => view([0, 95, 0.01], [0, 0, 0]),
  Digit1: () => view([0, 1.6, -30], [0, 1.6, 0]), // north yard → mid
  Digit2: () => view([-34, -0.8, -21], [-34, -0.8, 21]), // down the canal
  Digit3: () => view([0, 1.6, -11], [0, 1.6, 12]), // through the bazaar
  Digit4: () => view([32, 1.6, -26], [32, 1.6, 26]), // down the alley
  Digit5: () => view([12.5, 1.6, -9], [22, 3, -16]), // workshop hall
  Digit6: () => view([29.5, 4.8, -14], [33, 1, 6]), // from the balcony
};
view([-48, 52, 62], [0, 0, 0]);

addEventListener('keydown', (e) => {
  VIEWS[e.code]?.();
  if (e.code === 'KeyR') roofs.visible = !roofs.visible;
  if (e.code === 'KeyL') labels.visible = !labels.visible;
});

function resize() {
  const w = innerWidth;
  const h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ── Walk mode: F drops you in at a spawn with the game's real movement and collision ──
const keys = new Set<string>();
let walker: PlayerBody | null = null;
let walking = false;
let yaw = Math.PI;
let pitch = 0;
let jumpQueued = false;
let acc = 0;
let last = performance.now();
let spawnIdx = 0;
/** Camera offset that glides over steps, as in the game (Player.tick). */
let stepEye = 0;

async function startWalk() {
  if (!walker) {
    await initPhysics();
    walker = new PlayerBody(createMapWorld(map));
  }
  const sp = map.spawns[spawnIdx++ % map.spawns.length]!;
  walker.teleport(...sp.p);
  yaw = (sp.yaw * Math.PI) / 180;
  pitch = 0;
  walking = true;
  controls.enabled = false;
  labels.visible = false;
  roofs.visible = true;
  camera.fov = 75;
  camera.updateProjectionMatrix();
  void canvas.requestPointerLock();
}
function stopWalk() {
  walking = false;
  controls.enabled = true;
  camera.fov = 55;
  camera.updateProjectionMatrix();
  if (document.pointerLockElement) document.exitPointerLock();
  view([-48, 52, 62], [0, 0, 0]);
}
addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'KeyF') void startWalk();
  if (e.code === 'KeyG' && walking) stopWalk();
  if (e.code === 'Space' && walking) jumpQueued = true;
});
addEventListener('keyup', (e) => keys.delete(e.code));
canvas.addEventListener('click', () => walking && !document.pointerLockElement && void canvas.requestPointerLock());
addEventListener('mousemove', (e) => {
  if (!walking || document.pointerLockElement !== canvas) return;
  yaw -= e.movementX * 0.0022;
  pitch = Math.max(-1.5, Math.min(1.5, pitch - e.movementY * 0.0022));
});

function walkFrame(now: number) {
  acc = Math.min(acc + (now - last) / 1000, 0.1);
  while (acc >= TICK_DT) {
    acc -= TICK_DT;
    const ev = walker!.tick(
      {
        forward: (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0),
        right: (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0),
        jump: keys.has('Space'),
        crouch: keys.has('KeyC') || keys.has('ControlLeft'),
        sprint: keys.has('ShiftLeft'),
        ads: false,
        yaw,
      },
      jumpQueued,
      TICK_DT,
    );
    stepEye = (stepEye - ev.stepped) * (1 - TICK_DT * 18);
    jumpQueued = false;
  }
  const f = walker!.feet;
  if (f.y < -20) walker!.teleport(...map.spawns[0]!.p);
  camera.position.set(f.x, f.y + walker!.currentHeight - (PLAYER.standHeight - 1.62) + stepEye, f.z);
  camera.rotation.set(pitch, yaw, 0, 'YXZ');
}

function frame(now: number) {
  if (walking && walker) walkFrame(now);
  else controls.update();
  clubAt(songAt ?? now / 1000, songAt === null ? (now - last) / 1000 : 1);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (walking && walker) wade(0, walker.feet.x, walker.feet.y, walker.feet.z, dt);
  perFrame?.(dt);
  updateWater(dt);
  sky.position.copy(camera.position);
  prepareWater(renderer, scene, camera);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Scripted screenshots: mapview.view('Digit2'); mapview.shot()
Object.assign(window, {
  mapview: {
    /** Every triangle edge that no other triangle shares (a watertight map has none): the first few, and how many. */
    openEdges: () => {
      const open = new Map<string, number>();
      scene.updateMatrixWorld(true);
      for (const root of [body, roofs])
        for (const o of root.children) {
          const m = o as THREE.Mesh;
          if (!m.isMesh || !m.name.startsWith('map:') || m.name.startsWith('map:props')) continue;
          const pos = m.geometry.getAttribute('position'), idx = m.geometry.index!;
          const v = (i: number) => `${pos.getX(i)},${pos.getY(i)},${pos.getZ(i)}`;
          for (let i = 0; i < idx.count; i += 3)
            for (let k = 0; k < 3; k++) {
              const a = v(idx.getX(i + k)), b = v(idx.getX(i + ((k + 1) % 3)));
              const back = `${b}|${a}`, n = open.get(back) ?? 0;
              if (n > 1) open.set(back, n - 1);
              else if (n) open.delete(back);
              else open.set(`${a}|${b}`, (open.get(`${a}|${b}`) ?? 0) + 1);
            }
        }
      return { n: open.size, list: [...open.keys()] };
    },
    view: (k: string) => VIEWS[k]?.(),
    /** Inspect a dark map: fog off and the exposure turned up (`debug(false)` restores the real look). */
    debug: (on: boolean, exposure = 6, keepFog = false) => {
      scene.fog = on && !keepFog ? null : new THREE.Fog(map.fog.color, map.fog.near, map.fog.far);
      renderer.toneMapping = on ? THREE.LinearToneMapping : THREE.NoToneMapping;
      renderer.toneMappingExposure = exposure;
      scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (m) m.needsUpdate = true;
      });
    },
    /** A club: hold the light show at this moment of the song (s; null = let it run). */
    /** Water: wade(id, x, y, z, dt), waterCross(a → b) for a bullet; `each` runs something every frame. */
    wade, waterCross, waterState, setWaterQuality,
    each: (f: ((dt: number) => void) | null) => (perFrame = f),
    song: (t: number | null, name = '') => { songAt = t; songName = name; clubAt(t ?? 0, 1); },
    /** A club's power: 'on', 'out' (a blackout) or 'after' the slam. */
    power: (p: 'on' | 'out' | 'after') => { power = p; clubAt(songAt ?? 0, 5); },
    /** Camera at `pos` looking at `target`; `fov` in degrees to zoom in for a picture, from behind a wall if `near` cuts it away. */
    at: (pos: [number, number, number], target: [number, number, number], fov = 55, near = 0.05) => { camera.fov = fov; camera.near = near; camera.updateProjectionMatrix(); view(pos, target); },
    roofs: (on: boolean) => (roofs.visible = on),
    /** Show / hide the parts of the scene called `name` (map:club:lasers, map:glass…). */
    show: (name: string, on: boolean) => scene.traverse((o) => o.name === name && (o.visible = on)),
    /** Show / hide the spawn markers (hidden for map-picker thumbnails). */
    markers: (on: boolean) => scene.traverse((o) => o.name === 'spawn-marker' && (o.visible = on)),
    labels: (on: boolean) => (labels.visible = on),
    /**
     * Pinholes: looks all round from each point [x, y, z] with every surface one flat colour and nothing behind it, and
     * counts the pixels where the background shows through a joint (patches of up to 12 pixels). Far-off railings can make
     * such patches too: with `only` = [yaw, pitch] it returns the picture of that one view instead, to go and look.
     */
    holes: (points: [number, number, number][], only?: [yaw: number, pitch: number]) => {
      const flat = new THREE.MeshBasicMaterial({ color: 0x00ff00, fog: false });
      const cam = new THREE.PerspectiveCamera(90, camera.aspect, 0.05, 400);
      const gl = renderer.getContext(), w = canvas.width, h = canvas.height;
      const px = new Uint8Array(w * h * 4);
      const hide: THREE.Object3D[] = [sky, labels];
      scene.traverse((o) => { if (o.name === 'map:city' || o.name === 'spawn-marker') hide.push(o); });
      const was = hide.map((o) => o.visible);
      for (const o of hide) o.visible = false;
      const toneMapping = renderer.toneMapping;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setClearColor(0xff00ff, 1);
      scene.overrideMaterial = flat;
      const out: { p: number[]; yaw: number; pitch: number; n: number; at: number[] }[] = [];
      let image = '';
      for (const p of points)
        for (const [yaw, pitch] of [[0, 0], [1, 0], [2, 0], [3, 0], [0.5, 0.9], [1.5, 0.9], [2.5, 0.9], [3.5, 0.9], [0.5, -0.9], [2.5, -0.9]] as const) {
          if (only && (yaw !== only[0] || pitch !== only[1])) continue;
          cam.position.set(...p);
          cam.rotation.set(pitch, (yaw * Math.PI) / 2 + 0.13, 0, 'YXZ');
          renderer.render(scene, cam);
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
          if (only) image = canvas.toDataURL();
          const bg = (i: number) => px[i * 4]! > 24;
          // Patches of background: a real opening makes a big one, a pinhole a few pixels
          let n = 0, at = [0, 0];
          const done = new Uint8Array(w * h);
          for (let s = 0; s < w * h; s++) {
            if (done[s] || !bg(s)) continue;
            const stack = [s];
            let size = 0;
            done[s] = 1;
            while (stack.length) {
              const i = stack.pop()!, x = i % w, y = (i - x) / w;
              size++;
              for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                const a = x + dx, b = y + dy, k = b * w + a;
                if (a < 0 || b < 0 || a >= w || b >= h || done[k] || !bg(k)) continue;
                done[k] = 1;
                stack.push(k);
              }
            }
            if (size <= 12) { n += size; at = [s % w, h - Math.floor(s / w)]; }
          }
          if (n) out.push({ p: [...p], yaw, pitch, n, at });
        }
      scene.overrideMaterial = null;
      renderer.toneMapping = toneMapping;
      hide.forEach((o, i) => (o.visible = was[i]!));
      return only ? image : out;
    },
    /**
     * Dotted lines: something bright but thinner than a pixel (the edge of a light strip seen side-on) breaks up into dots
     * that crawl as you move. Counts lone bright pixels in the real picture, looking round from each point.
     */
    dots: (points: [number, number, number][], only?: [yaw: number, pitch: number]) => {
      const cam = new THREE.PerspectiveCamera(75, camera.aspect, 0.05, 400);
      const gl = renderer.getContext(), w = canvas.width, h = canvas.height;
      const px = new Uint8Array(w * h * 4);
      scene.traverse((o) => { if (o.name === 'map:city' || o.name === 'spawn-marker') o.visible = false; });
      labels.visible = false;
      const out: { p: number[]; yaw: number; pitch: number; n: number; at: number[][] }[] = [];
      for (const p of points)
        for (const [yaw, pitch] of [[0, 0], [1, 0], [2, 0], [3, 0], [0.5, 0.3], [1.5, 0.3], [2.5, 0.3], [3.5, 0.3]] as const) {
          if (only && (yaw !== only[0] || pitch !== only[1])) continue;
          cam.position.set(...p);
          cam.rotation.set(pitch, (yaw * Math.PI) / 2 + 0.13, 0, 'YXZ');
          renderer.render(scene, cam);
          if (only) return canvas.toDataURL();
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
          const lum = (i: number) => px[i * 4]! + px[i * 4 + 1]! + px[i * 4 + 2]!;
          const at: number[][] = [];
          for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
            const i = y * w + x, l = lum(i);
            if (l < 150) continue;
            // Brighter than everything two pixels away in all eight directions
            let near = 0;
            for (let dy = -2; dy <= 2; dy += 2) for (let dx = -2; dx <= 2; dx += 2) if (dx || dy) near = Math.max(near, lum(i + dy * w + dx));
            if (l - near > 90) at.push([x, h - y]);
          }
          if (at.length) out.push({ p: [...p], yaw, pitch, n: at.length, at: at.slice(0, 60) });
        }
      return out.sort((a, b) => b.n - a.n);
    },
    shot: (w?: number, h?: number) => {
      controls.update();
      sky.position.copy(camera.position);
      renderer.render(scene, camera);
      if (!w || !h) return canvas.toDataURL('image/jpeg', 0.85);
      // Scaled + centre-cropped to w × h (map-picker thumbnails)
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const k = Math.max(w / canvas.width, h / canvas.height);
      const sw = w / k, sh = h / k;
      c.getContext('2d')!.drawImage(canvas, (canvas.width - sw) / 2, (canvas.height - sh) / 2, sw, sh, 0, 0, w, h);
      return c.toDataURL('image/jpeg', 0.86);
    },
  },
});
