/**
 * Dev tool: every default skin as a character, plus a slot for any skin file you drop in. Pose / weapon / pitch
 * controls and the shared hitboxes drawn over the models. Open http://localhost:5174/characters.html
 * `window.charview` exposes the scene for scripted checks (render(t) draws one frame).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ARENA, CHARACTER } from '@blockops/shared';
import { createSky } from '../render/Sky.ts';
import { Character } from '../render/character/Character.ts';
import { DEFAULT_SKINS, defaultSkin, defaultSkinTexture } from '../render/character/DefaultSkins.ts';
import { SkinError, decodeSkin, skinTexture, type Skin } from '../render/character/SkinTexture.ts';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(ARENA.fog.color, 30, 80);
scene.add(createSky(ARENA));
scene.add(new THREE.HemisphereLight(ARENA.ambient.sky, ARENA.ambient.ground, ARENA.ambient.intensity));
const sun = new THREE.DirectionalLight(ARENA.sun.color, ARENA.sun.intensity);
sun.position.set(...ARENA.sun.dir).multiplyScalar(20);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
scene.add(sun);

const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 200);
camera.position.set(0, 1.6, 7.5);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 1.0, 0);
controls.enableDamping = true;

const floor = new THREE.Mesh(new THREE.BoxGeometry(16, 0.2, 8), new THREE.MeshLambertMaterial({ color: 0xd9d0bc }));
floor.position.y = -0.1;
floor.receiveShadow = true;
scene.add(floor);

// ---- characters ---------------------------------------------------------------------------------------------------
interface Slot { char: Character; x: number; hit: THREE.Group; name: string }
const slots: Slot[] = [];
const ids = [...DEFAULT_SKINS.map((d) => d.id), 'custom'];
const spacing = 1.25;
ids.forEach((id, i) => {
  const tex = id === 'custom' ? defaultSkinTexture('dummy') : defaultSkinTexture(id);
  const char = new Character(tex);
  const x = (i - (ids.length - 1) / 2) * spacing;
  scene.add(char.root);
  const hit = hitboxes();
  hit.position.x = x;
  scene.add(hit);
  slots.push({ char, x, hit, name: id });
});

/** The shared hitboxes (combat.ts rayHitPlayer) as wireframes: body column + head, with zone lines. */
function hitboxes(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.LineBasicMaterial({ color: 0xff3b3b, depthTest: false, transparent: true, opacity: 0.85 });
  const box = (w: number, h: number, y: number, name: string) => {
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, w)), mat);
    l.position.y = y + h / 2;
    l.name = name;
    g.add(l);
  };
  box(0.6, 1, 0, 'body');
  box(CHARACTER.headSize, CHARACTER.headSize, 0, 'head');
  box(0.6, 0.001, 0, 'hips');
  box(0.6, 0.001, 0, 'stomach');
  g.renderOrder = 10;
  g.visible = false;
  return g;
}
function layoutHitboxes(g: THREE.Group, crouched: boolean) {
  const sh = crouched ? CHARACTER.crouchShoulders : CHARACTER.shoulders;
  const hips = crouched ? CHARACTER.crouchHips : CHARACTER.hips;
  const body = g.getObjectByName('body')!, head = g.getObjectByName('head')!;
  body.scale.y = sh;
  body.position.y = sh / 2;
  head.position.y = sh + CHARACTER.headSize / 2;
  g.getObjectByName('hips')!.position.y = hips;
  g.getObjectByName('stomach')!.position.y = hips + CHARACTER.stomachTop - CHARACTER.hips;
}

// ---- controls -----------------------------------------------------------------------------------------------------
type Pose = { speed: number; crouched: boolean; grounded: boolean; sliding: boolean; mx?: number; mz?: number; sprint?: boolean; ads?: boolean };
const POSES: Record<string, Pose> = {
  idle: { speed: 0, crouched: false, grounded: true, sliding: false },
  walk: { speed: 3, crouched: false, grounded: true, sliding: false },
  run: { speed: 6.2, crouched: false, grounded: true, sliding: false },
  sprint: { speed: 8.4, crouched: false, grounded: true, sliding: false, sprint: true },
  aim: { speed: 0, crouched: false, grounded: true, sliding: false, ads: true },
  'aim walk': { speed: 2.5, crouched: false, grounded: true, sliding: false, ads: true },
  'strafe right': { speed: 5, crouched: false, grounded: true, sliding: false, mx: 1, mz: 0 },
  backpedal: { speed: 4, crouched: false, grounded: true, sliding: false, mx: 0, mz: 1 },
  crouch: { speed: 0, crouched: true, grounded: true, sliding: false },
  'crouch walk': { speed: 2.2, crouched: true, grounded: true, sliding: false },
  air: { speed: 4, crouched: false, grounded: false, sliding: false },
  slide: { speed: 8, crouched: true, grounded: true, sliding: true },
};
const WEAPONS = ['longbow', 'sparrow', 'service', 'whisper', 'g18', 'handcannon', 'sixer', 'butterfly', 'combat', 'tanto', 'tomahawk', '(none)'];
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const poseSel = $<HTMLSelectElement>('pose'), weaponSel = $<HTMLSelectElement>('weapon');
for (const p of Object.keys(POSES)) poseSel.add(new Option(p, p));
for (const w of WEAPONS) weaponSel.add(new Option(w, w));
const state = { pose: 'idle', weapon: 'longbow', pitch: 0, turn: false, hit: false };
const applyWeapon = () => slots.forEach((s) => s.char.setWeapon(state.weapon === '(none)' ? null : state.weapon));
poseSel.onchange = () => (state.pose = poseSel.value);
weaponSel.onchange = () => { state.weapon = weaponSel.value; applyWeapon(); };
$<HTMLInputElement>('pitch').oninput = (e) => (state.pitch = (+(e.target as HTMLInputElement).value * Math.PI) / 180);
$<HTMLInputElement>('turn').onchange = (e) => (state.turn = (e.target as HTMLInputElement).checked);
$<HTMLInputElement>('hit').onchange = (e) => { state.hit = (e.target as HTMLInputElement).checked; slots.forEach((s) => (s.hit.visible = state.hit)); };
applyWeapon();

// ---- custom skin --------------------------------------------------------------------------------------------------
const msg = $('msg'), preview = $<HTMLCanvasElement>('skin'), slimBox = $<HTMLInputElement>('slim');
let custom: Skin = defaultSkin('dummy');
function showSkin(skin: Skin) {
  const g = preview.getContext('2d')!;
  g.clearRect(0, 0, 64, 64);
  g.drawImage(skin.canvas, 0, 0);
}
function applyCustom() {
  slots[slots.length - 1]!.char.setSkin(skinTexture(custom), custom.slim);
  showSkin(custom);
}
async function loadFile(f: File) {
  try {
    custom = await decodeSkin(f);
    slimBox.checked = custom.slim;
    msg.textContent = '';
    applyCustom();
  } catch (e) {
    msg.textContent = e instanceof SkinError ? e.message : String(e);
  }
}
slimBox.onchange = () => { custom = { ...custom, slim: slimBox.checked }; applyCustom(); };
const drop = $('drop'), file = $<HTMLInputElement>('file');
drop.onclick = () => file.click();
file.onchange = () => file.files?.[0] && loadFile(file.files[0]);
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer?.files[0]; if (f) void loadFile(f); };
showSkin(defaultSkin(DEFAULT_SKINS[0]!.id));

// ---- loop ---------------------------------------------------------------------------------------------------------
const pos = new THREE.Vector3();
const anim = { moveX: 0, moveZ: -1, sprinting: false, ads: false, reloading: false };
const acts = {
  fire: () => slots.forEach((s) => s.char.fire()),
  reload: () => { anim.reloading = !anim.reloading; $('a-reload').classList.toggle('on', anim.reloading); },
  slash: () => slots.forEach((s) => s.char.swing(false)),
  stab: () => slots.forEach((s) => s.char.swing(true)),
  switch: () => { const w = state.weapon; slots.forEach((s) => { s.char.setWeapon(null); s.char.setWeapon(w === '(none)' ? null : w); }); },
};
for (const k of Object.keys(acts) as (keyof typeof acts)[]) $(`a-${k}`).onclick = acts[k];
let last = 0, yaw = 0;
function render(t: number) {
  const dt = last ? Math.min(0.05, (t - last) / 1000) : 1 / 60;
  last = t;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  if (state.turn) yaw += dt * 0.6;
  const p = POSES[state.pose]!;
  for (const s of slots) {
    pos.set(s.x, 0, 0);
    anim.moveX = p.mx ?? 0;
    anim.moveZ = p.mz ?? -1;
    anim.sprinting = !!p.sprint;
    anim.ads = !!p.ads;
    s.char.update(dt, pos, yaw, state.pitch, p.speed, p.crouched, p.grounded, p.sliding, anim);
    layoutHitboxes(s.hit, p.crouched && !p.sliding);
  }
  controls.update();
  renderer.render(scene, camera);
}
let auto = true;
function loop(t: number) {
  if (auto) render(t);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

/** Scripted access: charview.set({ pose, weapon, pitch, hit, view }) then charview.render(t). */
(window as unknown as { charview: unknown }).charview = {
  scene, camera, controls, renderer, slots, state, render, acts, anim,
  stopAuto: () => (auto = false),
  set(o: Partial<typeof state> & { view?: [number, number, number, number, number, number] }) {
    Object.assign(state, o);
    if (o.weapon) applyWeapon();
    if (o.hit !== undefined) slots.forEach((s) => (s.hit.visible = !!o.hit));
    if (o.view) { camera.position.set(o.view[0], o.view[1], o.view[2]); controls.target.set(o.view[3], o.view[4], o.view[5]); }
  },
  loadUrl: async (url: string) => loadFile(new File([await (await fetch(url)).blob()], 'skin.png', { type: 'image/png' })),
};
