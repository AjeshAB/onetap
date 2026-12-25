import * as THREE from 'three';
import { SUPPRESSOR, type AttSlot, type AttachmentSet } from '@blockops/shared';
import { ATT_VISUALS, attFile, visualFor } from '../game/WeaponCatalog.ts';
import { mountOptic, mountRail } from '../render/Fittings.ts';
import { WEAPON_MATERIAL, loadWeaponModel, preloadWeaponFiles } from '../render/WeaponModels.ts';
import { idle } from '../assets/Preload.ts';

/**
 * Thumbnails rendered once from the real 3D models with a throwaway renderer and cached:
 *   weaponIcon(id)        side view of a gun (loadout cards)
 *   weaponSilhouette(id)  the same in flat white (HUD, kill feed)
 *   attachmentIcon(id)    a part on its own (MODIFY)
 *   weaponPreview(id, …)  a gun with its parts on, big, and where they are in the picture (MODIFY)
 * Renders are queued so only one WebGL context exists at a time.
 */
const cache = new Map<string, Promise<unknown>>();
/** Finished renders by promise, so a card can paint a ready icon in the same frame (showIcon). */
const resolved = new WeakMap<Promise<unknown>, unknown>();
let queue: Promise<unknown> = Promise.resolve();

/**
 * Renders run one at a time (one WebGL context), but the model files they need start downloading as soon as the
 * render is asked for (`files`), so a queue of icons never waits on the network one file at a time.
 */
function queued<T>(key: string, job: () => Promise<T>, files: string[] = []): Promise<T> {
  let p = cache.get(key) as Promise<T> | undefined;
  if (!p) {
    void preloadWeaponFiles(files);
    p = queue.then(job);
    queue = p.catch(() => {});
    const q = p;
    q.then((v) => resolved.set(q, v)).catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

/**
 * Puts an icon on an <img>: at once if it's already rendered (no flash of an empty card), otherwise it fades in
 * when ready. `isCurrent`: still wanted when it arrives (a reused card may show another gun by then).
 */
export function showIcon(img: HTMLImageElement, p: Promise<string>, isCurrent: () => boolean = () => true) {
  const now = resolved.get(p) as string | undefined;
  if (now !== undefined) {
    img.classList.remove('icon-wait');
    if (img.src !== now) img.src = now;
    return;
  }
  img.classList.add('icon-wait');
  void p.then((url) => {
    if (!isCurrent()) return;
    img.src = url;
    img.classList.remove('icon-wait');
    img.classList.add('icon-in');
  });
}

/** The value if this render is already done (for markup built as strings). */
export function iconNow<T>(p: Promise<T>): T | undefined {
  return resolved.get(p) as T | undefined;
}

/**
 * Snapshot of the canvas as a blob URL: the PNG is encoded off the main thread (toDataURL blocks for the big
 * previews). The snapshot is taken at the call, so the renderer can move on at once.
 */
function snap(canvas: HTMLCanvasElement): Promise<string> {
  return new Promise((res) => canvas.toBlob((b) => res(b ? URL.createObjectURL(b) : canvas.toDataURL('image/png')), 'image/png'));
}

let renderer: THREE.WebGLRenderer | null = null;
let disposeTimer = 0;

function getRenderer(w: number, h: number) {
  clearTimeout(disposeTimer);
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  }
  renderer.setSize(w, h, false);
  return renderer;
}

function releaseSoon() {
  // Free the context shortly after the last render.
  disposeTimer = window.setTimeout(() => {
    renderer?.dispose();
    renderer?.forceContextLoss();
    renderer = null;
  }, 2000);
}

function lit(): THREE.Scene {
  // Bright, even lighting + a rim light so dark gun parts keep their edges on any background.
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a99, 2.8));
  const key = new THREE.DirectionalLight(0xffffff, 1.8);
  key.position.set(2, 3, 1);
  const rim = new THREE.DirectionalLight(0xffffff, 1.2);
  rim.position.set(-1, 1.5, -2);
  scene.add(key, rim);
  return scene;
}

/** Side view (from +X) framing `obj`'s bounding box in a w×h image with a margin. */
function frame(obj: THREE.Object3D, w: number, h: number, margin = 1.08, minHalfW = 0): THREE.OrthographicCamera {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const aspect = w / h;
  const halfW = Math.max(size.z / 2, (size.y / 2) * aspect, minHalfW) * margin;
  const cam = new THREE.OrthographicCamera(-halfW, halfW, halfW / aspect, -halfW / aspect, 0.01, 10);
  cam.position.set(center.x + 3, center.y, center.z);
  cam.lookAt(center);
  cam.updateMatrixWorld(true);
  return cam;
}

export function weaponIcon(id: string): Promise<string> {
  return queued(`w:${id}`, async () => {
    const W = 200, H = 100;
    const r = getRenderer(W, H);
    const scene = lit();
    const v = visualFor(id);
    const wm = await loadWeaponModel(v.file, v.length);
    const mesh = new THREE.Mesh(wm.geometry, WEAPON_MATERIAL);
    mesh.rotation.x = -0.12;
    const obj = new THREE.Group();
    obj.add(mesh);
    scene.add(obj);
    r.render(scene, frame(obj, W, H));
    const url = snap(r.domElement);
    releaseSoon();
    return url;
  }, [visualFor(id).file]);
}

/**
 * HUD / kill-feed silhouette (docs/design/HUD.md): the real model in flat white, side view, barrel to the right,
 * no tilt. Same cache and renderer queue as the icons.
 */
export function weaponSilhouette(id: string): Promise<string> {
  return queued(`s:${id}`, async () => {
    const W = 240, H = 80;
    const r = getRenderer(W, H);
    const scene = new THREE.Scene();
    const v = visualFor(id);
    // The knives are longer than life for first person; on the HUD they're drawn nearer their real size.
    const wm = await loadWeaponModel(v.file, v.kind === 'knife' ? v.length * SIL_KNIFE : v.length);
    const mesh = new THREE.Mesh(wm.geometry, SILHOUETTE);
    scene.add(mesh);
    const cam = frame(mesh, W, H, 1.02, SIL_MIN_SPAN / 2);
    r.render(scene, cam);
    const url = snap(r.domElement);
    releaseSoon();
    return url;
  }, [visualFor(id).file]);
}
const SILHOUETTE = new THREE.MeshBasicMaterial({ color: 0xffffff });
/**
 * Silhouettes of anything shorter than this (m) are drawn at this span, so knives and pistols keep their size
 * relative to the guns instead of filling the box (owner: a knife looked bigger than the rifles).
 */
const SIL_MIN_SPAN = 0.6;
const SIL_KNIFE = 0.66;

/** A part on its card. Every gun has a suppressor of its own, and its own finish of the rest. */
export function attachmentIcon(id: string, gunId: string): Promise<string> {
  const gun = visualFor(gunId), sup = id === SUPPRESSOR ? gun.suppressor : undefined, file = sup?.file ?? attFile(id, gun);
  return queued(`a:${id}:${file}`, async () => {
    const W = 160, H = 100;
    const r = getRenderer(W, H), scene = lit();
    const m = sup ? await loadWeaponModel(file, sup.length) : await loadWeaponModel(file, ATT_VISUALS[id]!.length, { native: true });
    const mesh = new THREE.Mesh(m.geometry, WEAPON_MATERIAL);
    scene.add(mesh);
    r.render(scene, frame(mesh, W, H, 1.6));
    const url = snap(r.domElement);
    releaseSoon();
    return url;
  }, [file]);
}

export interface WeaponPreview {
  url: string;
  /** Where each place for a part is in the picture, 0..1 (x right, y down). */
  markers: Partial<Record<AttSlot, [number, number]>>;
}
/** The pistols are drawn at least this far apart (half the picture, m): a small gun looks small. */
const PREVIEW_MIN_HALF_W = 0.24;

export function weaponPreview(id: string, att: AttachmentSet): Promise<WeaponPreview> {
  const v = visualFor(id), { optic, rail } = att, sup = v.suppressor, files = [v.file];
  if (optic) files.push(attFile(optic, v));
  if (rail) files.push(attFile(rail, v));
  if (sup && att.barrel) files.push(sup.file);
  return queued(`p:${id}:${optic ?? ''}:${att.barrel ?? ''}:${rail ?? ''}`, async () => {
    const W = 640, H = 270;
    // (Everything loaded first: another picture may not use the renderer in between, but its context may go meanwhile.)
    const wm = await loadWeaponModel(v.file, v.length), at: Partial<Record<AttSlot, THREE.Vector3>> = {};
    const group = new THREE.Group(), mid = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
    group.add(new THREE.Mesh(wm.geometry, WEAPON_MATERIAL));
    const om = v.mounts?.optic, rm = v.mounts?.rail;
    if (om) {
      const o = optic ? await mountOptic(optic, v, 1, false) : null;
      if (o) group.add(o.group);
      at.optic = o?.window.clone() ?? new THREE.Vector3(om[0], om[1] + 0.03, om[2]);
    }
    if (sup) {
      at.barrel = wm.muzzle.clone();
      if (att.barrel) {
        const mesh = new THREE.Mesh((await loadWeaponModel(sup.file, sup.length)).geometry, WEAPON_MATERIAL);
        mesh.position.set(wm.muzzle.x, wm.muzzle.y, wm.muzzle.z - sup.length / 2 + 0.007);
        group.add(mesh);
        at.barrel = mesh.position.clone();
      }
    }
    if (rm) {
      const part = rail ? await mountRail(rail, v, 1) : null;
      if (part) group.add(part.group);
      at.rail = part ? mid(part.group) : new THREE.Vector3(rm.at[0], rm.at[1] - (rm.side === 'under' ? 0.015 : 0), rm.at[2]);
    }
    const r = getRenderer(W, H), scene = lit(), cam = frame(group, W, H, 1.08, PREVIEW_MIN_HALF_W);
    scene.add(group);
    r.render(scene, cam);
    const url = await snap(r.domElement);
    releaseSoon();
    const markers: WeaponPreview['markers'] = {};
    for (const [slot, p] of Object.entries(at) as [AttSlot, THREE.Vector3][]) {
      p.project(cam);
      markers[slot] = [(p.x + 1) / 2, (1 - p.y) / 2];
    }
    return { url, markers };
  }, files);
}

/**
 * Draws pictures ahead of time, one per idle moment so the menu stays smooth (docs/design/LOADING.md).
 * `pause` is checked between renders: nothing is drawn while it says so (in a match, every frame matters).
 */
export async function warmPictures(jobs: readonly (() => Promise<unknown>)[], pause: () => boolean = () => false): Promise<void> {
  for (const job of jobs) {
    while (pause()) await new Promise((r) => setTimeout(r, 1000));
    await idle(300);
    await job().catch(() => null);
  }
}
