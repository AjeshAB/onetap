import * as THREE from 'three';
import { SKIN_LAYOUT, SKIN_PRESETS, faceRect, partWidth, type SkinChoice, type SkinPart } from '@blockops/shared';
import { Character } from '../render/character/Character.ts';
import { DEFAULT_SKINS, defaultSkin, defaultSkinTexture } from '../render/character/DefaultSkins.ts';
import { SkinError, decodeSkin, skinPng, skinTexture, type Skin } from '../render/character/SkinTexture.ts';
import { DEFAULT_SETTINGS, MAX_UPLOADS, type Settings, type SkinSetting, type SkinUpload } from './settings.ts';

/**
 * Main-menu character: a 3D stage with your character holding your primary, and the locker (skin picker + upload).
 * docs/design/CHARACTERS.md → Locker screen. Renders only while the menu is open.
 */

// ---------------------------------------------------------------------------------------------- 3D stage

export class CharacterStage {
  readonly canvas = document.createElement('canvas');
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
  private char: Character;
  private yaw = Math.PI - 0.55;
  private yawVel = 0;
  private spin = 0;
  private dragging = false;
  private lastX = 0;
  private running = false;
  private last = 0;
  private pos = new THREE.Vector3();
  private idleT = 0;

  constructor(private host: HTMLElement, tex: THREE.Texture) {
    this.canvas.className = 'stage-canvas';
    host.append(this.canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene.add(new THREE.HemisphereLight(0xdce8ff, 0x5a4c3a, 1.35));
    const key = new THREE.DirectionalLight(0xfff1dc, 2.2);
    key.position.set(2.5, 4, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -1.5, right: 1.5, top: 2.5, bottom: -0.5, near: 0.5, far: 12 });
    key.shadow.bias = -0.0005;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x8fd8ff, 1.4);
    rim.position.set(-3, 2.5, -3);
    this.scene.add(rim);

    // Blocky pedestal: dark slate with a yellow trim.
    const ped = new THREE.Group();
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.16, 1.3), new THREE.MeshLambertMaterial({ color: 0x2a313d }));
    top.position.y = -0.08;
    top.receiveShadow = true;
    const trim = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.05, 1.36), new THREE.MeshLambertMaterial({ color: 0xf5c518, emissive: 0x3a2c06 }));
    trim.position.y = -0.185;
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.2, 1.2), new THREE.MeshLambertMaterial({ color: 0x1c222b }));
    base.position.y = -0.31;
    ped.add(top, trim, base);
    this.scene.add(ped);

    this.char = new Character(tex);
    this.char.headPitch = 0.02;
    this.scene.add(this.char.root);
    // Close in: the character fills the CHARACTER tab (owner: larger).
    this.camera.position.set(0, 1.0, 5.0);
    this.camera.lookAt(0, 0.93, 0);

    // Drag to turn (with a little inertia).
    this.canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.lastX = e.clientX;
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      this.lastX = e.clientX;
      this.yaw += dx * 0.012;
      this.yawVel = dx * 0.012 * 60;
    });
    const up = () => (this.dragging = false);
    this.canvas.addEventListener('pointerup', up);
    this.canvas.addEventListener('pointercancel', up);
  }

  setSkin(tex: THREE.Texture, slim: boolean, celebrate = true) {
    this.char.setSkin(tex, slim);
    if (celebrate) this.spin = 1;
  }

  setWeapon(id: string | null) {
    this.char.setWeapon(id);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const loop = (t: number) => {
      if (!this.running) return;
      this.frame(t);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
  }

  /** One frame (also used by scripted tests). */
  frame(t: number) {
    const dt = Math.min(0.05, Math.max(0, (t - this.last) / 1000));
    this.last = t;
    this.idleT += dt;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (w > 0 && h > 0 && (this.canvas.width !== Math.round(w * this.renderer.getPixelRatio()) || this.canvas.height !== Math.round(h * this.renderer.getPixelRatio()))) {
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      // Keep the whole character in frame on narrow stages.
      this.camera.fov = w / h < 0.62 ? 26 * (0.62 / (w / h)) : 26;
      this.camera.updateProjectionMatrix();
    }
    if (!this.dragging) {
      this.yaw += this.yawVel * dt;
      this.yawVel *= Math.exp(-dt * 4);
      // Drift back toward a 3/4 view, with a slow sway.
      const rest = Math.PI - 0.55 + Math.sin(this.idleT * 0.35) * 0.25;
      const d = Math.atan2(Math.sin(rest - this.yaw), Math.cos(rest - this.yaw));
      if (Math.abs(this.yawVel) < 0.3) this.yaw += d * Math.min(1, dt * 0.8);
    }
    let yaw = this.yaw;
    if (this.spin > 0) {
      this.spin = Math.max(0, this.spin - dt * 1.6);
      const k = 1 - this.spin;
      yaw += (1 - (1 - k) * (1 - k)) * Math.PI * 2; // ease-out full turn
    }
    const hop = this.spin > 0 ? Math.sin((1 - this.spin) * Math.PI) * 0.12 : 0;
    this.pos.set(0, hop, 0);
    // Low ready: gun angled down so it doesn't point at you and the arms stay visible.
    this.char.update(dt, this.pos, yaw, -0.62 + Math.sin(this.idleT * 0.6) * 0.04, 0, false, true, false);
    this.renderer.render(this.scene, this.camera);
  }
}

// ---------------------------------------------------------------------------------------------- thumbnails

/** A flat front view of a skin (16 × 32 px canvas, both layers), shown pixelated by CSS. */
export function skinThumb(skin: Skin): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 32;
  const g = c.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  const aw = partWidth('armR', skin.slim);
  // Viewer's left = the character's right.
  const parts: [SkinPart, number, number][] = [
    ['head', 4, 0],
    ['body', 4, 8],
    ['armR', 4 - aw, 8],
    ['armL', 12, 8],
    ['legR', 4, 20],
    ['legL', 8, 20],
  ];
  for (const layer of [0, 1] as const) {
    for (const [part, x, y] of parts) {
      const l = SKIN_LAYOUT[part];
      const [u, v] = layer ? l.overlay : l.base;
      const [sx, sy, sw, sh] = faceRect(u, v, partWidth(part, skin.slim), l.size[1], l.size[2], 'front');
      g.drawImage(skin.canvas, sx, sy, sw, sh, x, y, sw, sh);
    }
  }
  return c;
}

// ---------------------------------------------------------------------------------------------- locker

export interface LockerHost {
  settings: Settings;
  save(): void;
  /** Your skin changed (send it to the room). */
  onChange(choice: SkinChoice): void;
}

const dataUrlToBytes = (url: string): Uint8Array => {
  const bin = atob(url.slice(url.indexOf(',') + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const bytesToDataUrl = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]!);
  return 'data:image/png;base64,' + btoa(s);
};

/** The skin picker card: tiles for our skins and your uploads, plus upload / drop and arm width. */
export class Locker {
  readonly stage: CharacterStage;
  private uploads: (Skin | null)[] = [];
  private uploadTex: (THREE.Texture | null)[] = [];
  /** What you're wearing right now (texture + arm width); a new object whenever it changes. */
  current: { tex: THREE.Texture; slim: boolean } = { tex: defaultSkinTexture('swat'), slim: false };

  constructor(
    private host: LockerHost,
    private grid: HTMLElement,
    stageEl: HTMLElement,
    private armsEl: HTMLElement,
    private msg: HTMLElement,
    private file: HTMLInputElement,
    dropZone: HTMLElement,
  ) {
    this.stage = new CharacterStage(stageEl, defaultSkinTexture('swat'));
    file.addEventListener('change', () => {
      const f = file.files?.[0];
      file.value = '';
      if (f) void this.upload(f);
    });
    // Drop a skin anywhere on the menu.
    dropZone.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      dropZone.classList.add('dropping');
    });
    dropZone.addEventListener('dragleave', (e) => {
      if (e.target === dropZone) dropZone.classList.remove('dropping');
    });
    dropZone.addEventListener('drop', (e) => {
      dropZone.classList.remove('dropping');
      const f = e.dataTransfer?.files[0];
      if (!f) return;
      e.preventDefault();
      void this.upload(f);
    });
    armsEl.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b || b.disabled) return;
      this.setSlim(b.dataset.arms === 'slim');
    });
    void this.loadUploads().then(() => this.render(false));
  }

  private async loadUploads() {
    const list = this.host.settings.skinUploads;
    this.uploads = await Promise.all(
      list.map((u) => decodeSkin(new Blob([dataUrlToBytes(u.png) as Uint8Array<ArrayBuffer>], { type: 'image/png' })).then((s) => ({ ...s, slim: u.slim })).catch(() => null)),
    );
    this.uploadTex = this.uploads.map((s) => (s ? skinTexture(s) : null));
  }

  /** The current choice as sent to the room. */
  choice(): SkinChoice {
    const k = this.host.settings.skin;
    if (k.kind === 'preset') return { preset: k.id };
    if (k.kind === 'upload') {
      const u = this.host.settings.skinUploads[k.index];
      if (u) return { png: dataUrlToBytes(u.png), slim: u.slim };
    }
    return null;
  }

  private pick(s: SkinSetting) {
    this.host.settings.skin = s;
    this.host.save();
    this.msg.textContent = '';
    this.render(true);
    this.host.onChange(this.choice());
  }

  private setSlim(slim: boolean) {
    const k = this.host.settings.skin;
    if (k.kind !== 'upload') return;
    const u = this.host.settings.skinUploads[k.index];
    const s = this.uploads[k.index];
    if (!u || !s || u.slim === slim) return;
    u.slim = slim;
    s.slim = slim;
    // The arm width decides which pixels are body (forced opaque), so rebuild the texture.
    this.uploadTex[k.index]?.dispose();
    this.uploadTex[k.index] = skinTexture(s);
    this.host.save();
    this.render(false);
    this.host.onChange(this.choice());
  }

  private async upload(f: File) {
    this.msg.className = 'locker-msg';
    this.msg.textContent = 'Reading skin…';
    try {
      const skin = await decodeSkin(f);
      const png = await skinPng(skin);
      const entry: SkinUpload = { png: bytesToDataUrl(png), slim: skin.slim, name: f.name.replace(/\.png$/i, '').slice(0, 32) || 'My skin' };
      const s = this.host.settings;
      s.skinUploads = [entry, ...s.skinUploads].slice(0, MAX_UPLOADS);
      this.uploads = [skin, ...this.uploads].slice(0, MAX_UPLOADS);
      for (const t of this.uploadTex.slice(MAX_UPLOADS - 1)) t?.dispose();
      this.uploadTex = [skinTexture(skin), ...this.uploadTex].slice(0, MAX_UPLOADS);
      this.pick({ kind: 'upload', index: 0 });
      this.msg.textContent = skin.slim ? 'Saved. Looks like a slim-arm skin: switch below if the arms look wrong.' : 'Saved to your skins.';
    } catch (e) {
      this.msg.className = 'locker-msg error';
      this.msg.textContent = e instanceof SkinError ? e.message : "Couldn't use that file.";
    }
  }

  private remove(index: number) {
    const s = this.host.settings;
    s.skinUploads.splice(index, 1);
    this.uploads.splice(index, 1);
    this.uploadTex.splice(index, 1)[0]?.dispose();
    const k = s.skin;
    if (k.kind === 'upload') {
      if (k.index === index) s.skin = { ...DEFAULT_SETTINGS.skin };
      else if (k.index > index) s.skin = { kind: 'upload', index: k.index - 1 };
    }
    this.host.save();
    this.render(true);
    this.host.onChange(this.choice());
  }

  private render(celebrate: boolean) {
    const s = this.host.settings;
    const k = s.skin;
    const tiles: HTMLElement[] = [];
    const tile = (label: string, thumb: HTMLCanvasElement, selected: boolean, onPick: () => void, extra?: (el: HTMLElement) => void) => {
      const el = document.createElement('button');
      el.className = 'skin-tile' + (selected ? ' on' : '');
      const pic = document.createElement('span');
      pic.className = 'skin-pic';
      pic.append(thumb);
      const name = document.createElement('span');
      name.className = 'skin-name';
      name.textContent = label;
      el.append(pic, name);
      el.addEventListener('click', onPick);
      extra?.(el);
      tiles.push(el);
    };

    for (const id of SKIN_PRESETS) {
      const d = DEFAULT_SKINS.find((x) => x.id === id)!;
      tile(d.name, skinThumb(defaultSkin(id)), k.kind === 'preset' && k.id === id, () => this.pick({ kind: 'preset', id }));
    }
    s.skinUploads.forEach((u, i) => {
      const skin = this.uploads[i];
      if (!skin) return;
      tile(u.name, skinThumb(skin), k.kind === 'upload' && k.index === i, () => this.pick({ kind: 'upload', index: i }), (el) => {
        el.classList.add('mine');
        const x = document.createElement('span');
        x.className = 'skin-del';
        x.title = 'Remove this skin';
        x.textContent = '×';
        x.addEventListener('click', (e) => {
          e.stopPropagation();
          this.remove(i);
        });
        el.append(x);
      });
    });
    const add = document.createElement('button');
    add.className = 'skin-tile add';
    add.innerHTML = '<span class="skin-pic"><b>+</b></span><span class="skin-name">Upload</span>';
    add.title = 'Upload a 64×64 skin PNG';
    add.addEventListener('click', () => this.file.click());
    tiles.push(add);
    this.grid.replaceChildren(...tiles);

    // Arm width applies to your uploads.
    const up = k.kind === 'upload' ? s.skinUploads[k.index] : null;
    for (const b of this.armsEl.querySelectorAll('button')) {
      b.disabled = !up;
      b.classList.toggle('on', !!up && (b.dataset.arms === 'slim') === up.slim);
    }
    this.armsEl.classList.toggle('disabled', !up);

    // Preview (and your first-person arms offline).
    if (k.kind === 'preset') this.current = { tex: defaultSkinTexture(k.id), slim: false };
    else if (k.kind === 'upload' && this.uploadTex[k.index]) this.current = { tex: this.uploadTex[k.index]!, slim: s.skinUploads[k.index]!.slim };
    this.stage.setSkin(this.current.tex, this.current.slim, celebrate);
  }
}
