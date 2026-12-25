import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { boxes, type Part } from './ProcModels.ts';
import { CH } from './HandMoves.ts';
import { WEAPON_MATERIAL, loadWeaponModel, type WeaponModel } from './WeaponModels.ts';
import type { WeaponVisual } from '../game/WeaponCatalog.ts';

/**
 * The guns in your hands, taken apart (docs/design/WEAPONS.md → Guns in your hands). A gun's model is baked into one
 * mesh, but the pack built it from separate pieces, and those are still in there: the slide, the bolt, the
 * cylinder. They're found by where they are, cut out once, and moved by the channels in HandMoves.ts.
 * What a model doesn't have (a sniper rifle's magazine, the stem of its bolt) is made of boxes here.
 * First person only: everyone else sees the whole gun.
 */
type V3 = readonly [number, number, number];
/** Pieces that lie inside [x0, x1, y0, y1, z0, z1] (mm, gun space: barrel −Z, up +Y, centred). */
type Box = readonly [number, number, number, number, number, number];

export interface GunSpec {
  /** The part that goes back and forth. `cycle` = it does with every shot, this long (s); `turn` = a bolt's axis [x, y]. */
  act?: { pick?: Box[]; skip?: Box[]; make?: Part[]; travel: number; hand: V3; cycle?: number; slide?: boolean; turn?: readonly [number, number] };
  /** The revolver: its cylinder, what it swings out about, its middle, and the hammer. */
  cyl?: { pick: Box; hinge: readonly [number, number]; mid: V3; radius: number; hammer: Box; pin: readonly [number, number] };
  /** More of the gun itself that the model lacks. */
  more?: Part[];
  /** Where spent cases leave, and which kind (none: they stay in till it's opened). */
  port?: { at: V3; kind: keyof typeof CASES };
}

/** Spent cases: length and width (m), colour. */
export const CASES = {
  rifle: { len: 0.031, wide: 0.0085, color: 0x9a7f42 },
  pistol: { len: 0.018, wide: 0.0085, color: 0x9a7f42 },
} as const;

const STEEL = 0x6f757c, DARK = 0x2a2d31, BLACK = 0x17191c, BRASS = 0xb08a3c;
/** A slide: everything above the frame but the barrel. */
const slide = (y0: number, barrel: Box, travel: number, y: number, z: number): NonNullable<GunSpec['act']> => ({
  pick: [[-40, 40, y0, 200, -130, 130]], skip: [barrel], travel, hand: [-0.05, y, z + 0.015], cycle: 0.085, slide: true,
});
export const GUN_SPECS: Record<string, GunSpec> = {
  longbow: {
    more: [{ size: [0.026, 0.075, 0.075], pos: [-0.015, -0.02, 0.09], color: DARK }, { size: [0.03, 0.01, 0.082], pos: [-0.015, -0.058, 0.09], color: BLACK }, { size: [0.012, 0.01, 0.05], pos: [-0.015, 0.02, 0.085], color: BRASS }],
    act: { pick: [[-40, 50, -2, 45, 174, 198]], make: [{ size: [0.02, 0.02, 0.1], pos: [-0.015, 0.025, 0.14], color: STEEL }], travel: 0.095, hand: [0.075, -0.005, 0.2], turn: [-0.015, 0.025] },
    port: { at: [0.005, 0.045, 0.12], kind: 'rifle' },
  },
  sparrow: {
    more: [{ size: [0.024, 0.065, 0.065], pos: [-0.013, -0.005, 0.07], color: DARK }, { size: [0.028, 0.01, 0.072], pos: [-0.013, -0.04, 0.07], color: BLACK }, { size: [0.011, 0.01, 0.045], pos: [-0.013, 0.03, 0.065], color: BRASS }],
    act: { pick: [[-37, 48, 15, 59, 160, 183]], make: [{ size: [0.019, 0.019, 0.1], pos: [-0.013, 0.04, 0.125], color: STEEL }], travel: 0.09, hand: [0.073, 0.01, 0.185], turn: [-0.013, 0.04] },
    port: { at: [0.005, 0.058, 0.1], kind: 'rifle' },
  },
  service: { act: slide(22, [-10, 10, 28, 50, -92, -50], 0.032, 0.055, 0.06), port: { at: [0.012, 0.05, -0.012], kind: 'pistol' } },
  g18: { act: slide(24, [-10, 10, 30, 52, -92, -50], 0.032, 0.055, 0.06), port: { at: [0.012, 0.05, -0.012], kind: 'pistol' } },
  whisper: { act: slide(20.5, [-10, 10, 25, 46, -112, -72], 0.036, 0.05, 0.06), port: { at: [0.013, 0.045, -0.01], kind: 'pistol' } },
  handcannon: { act: { travel: 0.045, hand: [-0.05, 0.065, 0.085], slide: true, cycle: 0.11 }, port: { at: [0.022, 0.075, 0.014], kind: 'pistol' } },
  sixer: {
    cyl: { pick: [-32, 32, -1, 52, 0, 59], hinge: [-0.012, 0], mid: [0, 0.0255, 0.03], radius: 0.0165, hammer: [-9, 9, 23, 51, 62, 103], pin: [0.03, 0.07] },
    // The dark in the frame's window with the cylinder out. (Slim enough to be gone inside the cylinder when it's shut.)
    more: [{ size: [0.024, 0.036, 0.05], pos: [0, 0.026, 0.03], color: BLACK }],
  },
};

const inside = (b: Box, lo: THREE.Vector3, hi: THREE.Vector3) =>
  lo.x * 1000 >= b[0] && hi.x * 1000 <= b[1] && lo.y * 1000 >= b[2] && hi.y * 1000 <= b[3] && lo.z * 1000 >= b[4] && hi.z * 1000 <= b[5];

/** The separate pieces of a mesh without an index: the triangles (first vertex) of each, and how far it reaches. */
function pieces(geo: THREE.BufferGeometry): { tris: number[]; lo: THREE.Vector3; hi: THREE.Vector3 }[] {
  const p = geo.attributes.position!, n = p.count;
  const root: number[] = [], ids = new Map<number, number>(), vert = new Int32Array(n);
  const find = (a: number) => {
    while (root[a] !== a) a = root[a] = root[root[a]!]!;
    return a;
  };
  // Welded by place, to 0.05 mm: 16 bits each way is enough for a gun.
  const q = (v: number) => Math.round(v * 2e4) + 32768;
  for (let i = 0; i < n; i++) {
    const key = (q(p.getX(i)) * 65536 + q(p.getY(i))) * 65536 + q(p.getZ(i));
    let id = ids.get(key);
    if (id === undefined) {
      id = root.length;
      root.push(id);
      ids.set(key, id);
    }
    vert[i] = id;
  }
  for (let t = 0; t < n; t += 3) {
    const a = find(vert[t]!);
    root[find(vert[t + 1]!)] = a;
    root[find(vert[t + 2]!)] = a;
  }
  const out = new Map<number, { tris: number[]; lo: THREE.Vector3; hi: THREE.Vector3 }>();
  const v = new THREE.Vector3();
  for (let t = 0; t < n; t += 3) {
    const r = find(vert[t]!);
    let o = out.get(r);
    if (!o) out.set(r, (o = { tris: [], lo: new THREE.Vector3(9, 9, 9), hi: new THREE.Vector3(-9, -9, -9) }));
    o.tris.push(t);
    for (let k = 0; k < 3; k++) {
      v.fromBufferAttribute(p, t + k);
      o.lo.min(v);
      o.hi.max(v);
    }
  }
  return [...out.values()];
}

const NAMES = ['position', 'normal', 'color'] as const;
function cut(geo: THREE.BufferGeometry, tris: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const name of NAMES) {
    const src = geo.attributes[name]!.array as Float32Array, arr = new Float32Array(tris.length * 9);
    tris.forEach((t, k) => arr.set(src.subarray(t * 3, t * 3 + 9), k * 9));
    g.setAttribute(name, new THREE.BufferAttribute(arr, 3));
  }
  return g;
}
const join = (...g: (THREE.BufferGeometry | null)[]) => {
  const all = g.filter((x): x is THREE.BufferGeometry => !!x && x.attributes.position!.count > 0);
  return all.length > 1 ? mergeGeometries(all)! : (all[0] ?? null);
};

interface CutGun { spec: GunSpec; body: THREE.BufferGeometry; act: THREE.BufferGeometry | null; cyl: THREE.BufferGeometry | null; rounds: THREE.BufferGeometry | null; hammer: THREE.BufferGeometry | null }
const cache = new Map<string, CutGun>();

/** A gun's pieces, cut once (call ahead of time for every gun a match can show). Null: nothing on it moves. */
export function gunParts(id: string, wm: WeaponModel): CutGun | null {
  const spec = GUN_SPECS[id];
  if (!spec) return null;
  const key = `${id}@${wm.length}`;
  let g = cache.get(key);
  if (g) return g;
  const body: number[] = [], act: number[] = [], cyl: number[] = [], hammer: number[] = [];
  if (wm.parts) {
    // Built in code: it says itself what's what.
    const n = wm.geometry.attributes.position!.count, on = (name: string, t: number) => { const r = wm.parts![name]; return !!r && t >= r[0] && t < r[0] + r[1]; };
    for (let t = 0; t < n; t += 3) (on('act', t) ? act : body).push(t);
  } else for (const { tris, lo, hi } of pieces(wm.geometry)) {
    const on = (b?: Box) => !!b && inside(b, lo, hi);
    const to = on(spec.cyl?.pick) ? cyl : on(spec.cyl?.hammer) ? hammer : spec.act?.pick?.some(on) && !spec.act.skip?.some(on) ? act : body;
    for (const t of tris) to.push(t);
  }
  const from = (tris: number[]) => (tris.length ? cut(wm.geometry, tris) : null);
  const made = (parts?: Part[]) => (parts ? boxes(parts) : null);
  let drum = from(cyl), rounds: THREE.BufferGeometry | null = null;
  if (spec.cyl) {
    // The chambers, seen from behind: dark, a cartridge in each that's loaded.
    const { mid, radius } = spec.cyl, holes: Part[] = [], full: Part[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2, x = mid[0] - Math.sin(a) * radius, y = mid[1] + Math.cos(a) * radius;
      holes.push({ size: [0.0125, 0.0125, 0.002], pos: [x, y, 0.0568], color: BLACK });
      full.push({ size: [0.0135, 0.0135, 0.004], pos: [x, y, 0.0585], color: BRASS }, { size: [0.005, 0.005, 0.001], pos: [x, y, 0.061], color: 0x7d5f28 });
    }
    drum = join(drum, boxes(holes))!.translate(-mid[0], -mid[1], 0);
    rounds = boxes(full).translate(-mid[0], -mid[1], 0);
  }
  g = { spec, body: join(from(body), made(spec.more))!, act: join(from(act), made(spec.act?.make)), cyl: drum, rounds, hammer: spec.cyl ? from(hammer)!.translate(0, -spec.cyl.pin[0], -spec.cyl.pin[1]) : null };
  cache.set(key, g);
  return g;
}

/** The model you see in your own hands: a sniper rifle's without its glass (the eyepiece is a lens: Viewmodel). */
export const handModel = (v: WeaponVisual): Promise<WeaponModel> => loadWeaponModel(v.file, v.length, v.kind === 'sniper' && v.scope ? { stripGlass: true } : {});

/** Every gun a match can put in your hands, baked and cut while the loading tablet is up. Never rejects. */
export async function prepareGuns(guns: Iterable<WeaponVisual>): Promise<void> {
  for (const v of guns) {
    if (!GUN_SPECS[v.id]) continue;
    try {
      gunParts(v.id, await handModel(v));
    } catch { /* (it's fetched again when it's drawn) */ }
    await new Promise((r) => setTimeout(r)); // (the bar keeps moving)
  }
}

const mesh = (g: THREE.BufferGeometry) => {
  const m = new THREE.Mesh(g, WEAPON_MATERIAL);
  m.frustumCulled = false;
  return m;
};

/** One gun on screen: its pieces, put where the hand move says. */
export class GunRig {
  readonly root = new THREE.Group();
  readonly spec: GunSpec;
  /** The part that goes back and forth; a sight on a pistol's slide rides on it. */
  readonly act = new THREE.Group();
  private drum: THREE.Group | null = null;
  private rounds: THREE.Mesh | null = null;
  private hammer: THREE.Mesh | null = null;
  /** A hand's place on the moving part (gun space). */
  readonly actAt = new THREE.Vector3();

  constructor(parts: CutGun) {
    const { spec } = parts;
    this.spec = spec;
    this.root.add(mesh(parts.body), this.act);
    if (parts.act) this.act.add(mesh(parts.act));
    if (parts.cyl && parts.rounds && spec.cyl) {
      this.drum = new THREE.Group();
      this.rounds = mesh(parts.rounds);
      this.drum.add(mesh(parts.cyl), this.rounds);
      this.root.add(this.drum);
    }
    if (parts.hammer && spec.cyl) {
      const [y, z] = spec.cyl.pin;
      this.hammer = mesh(parts.hammer);
      this.hammer.position.set(0, y, z);
      this.root.add(this.hammer);
    }
  }

  /**
   * `v` = the hand move, `act` / `drum` / `hammer` what firing adds to it.
   */
  pose(v: Float32Array, act: number, drum: number, hammer: number) {
    const { spec } = this;
    // The moving part.
    const at = spec.act;
    if (at) {
      const back = Math.max(v[CH.act]!, act) * at.travel, up = v[CH.lift]!;
      this.act.position.set(0, 0, back);
      this.actAt.set(at.hand[0], at.hand[1], at.hand[2] + back);
      if (at.turn) {
        const [ax, ay] = at.turn, r = up * LIFT, s = Math.sin(r), c = Math.cos(r);
        this.act.rotation.z = r;
        this.act.position.x = ax - (ax * c - ay * s);
        this.act.position.y = ay - (ax * s + ay * c);
        const dx = at.hand[0] - ax, dy = at.hand[1] - ay;
        this.actAt.x = ax + dx * c - dy * s;
        this.actAt.y = ay + dx * s + dy * c;
      }
    }
    if (this.drum) {
      const c = spec.cyl!, r = v[CH.cyl]! * OUT, s = Math.sin(r), k = Math.cos(r), dx = c.mid[0] - c.hinge[0], dy = c.mid[1] - c.hinge[1];
      this.drum.position.set(c.hinge[0] + dx * k - dy * s, c.hinge[1] + dx * s + dy * k, 0);
      this.drum.rotation.z = drum + v[CH.drum]!;
      this.hammer!.rotation.x = hammer;
    }
  }
}
/** How far a cylinder swings out, and a bolt handle turns up (rad). */
const OUT = 1.85, LIFT = 1.05;
