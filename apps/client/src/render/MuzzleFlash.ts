import * as THREE from 'three';

/**
 * Muzzle flashes, out of blocks: the orange plus with a pale core that BlockOps always had, and a family grown from it, one kind for
 * every gun and bigger for the big ones (owner, 2026-12-23, of the spiky star that replaced it for a day: "I also liked the flash of the
 * gunshots better than our latest ones. You can add more variety in that style. Big flash for big guns").
 *
 * Each kind comes in a few shapes, never the same one twice in a row. The big ones have a second step: the core is gone and the blocks fly
 * apart.
 *
 * Every flash is the same left and right, and the same up and down (owner, 2026-12-24: "just skewed towards the top looks weird"; "pancaked
 * into horizontal / vertical r fine"). That's in the tools they're drawn with (`rays`, `loose`): there's no way to draw a lopsided one.
 *
 * All of it is one set of triangles on the graphics card; a flash is one draw call showing its bit of it.
 */
const EDGE = 0xff9a2e, CORE = 0xfff1a8, MID = 0xffc552, EMBER = 0xff6f1c;
/** Shapes per kind. */
const SHAPES = 4;

const PI = Math.PI, UP = PI / 2, X = PI / 4;
type Rand = (from: number, to: number) => number;
/** One flash in the making (m, the barrel along −z, `size` 1 = the plus as it always was on a rifle). */
class Blocks {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  private c = new THREE.Color();
  /** `n`: which of its shapes this is. */
  constructor(readonly rnd: Rand, readonly size: number, readonly n: number) {}

  /** A block `w` × `h` × `d` with its middle at x, y, z; `rz`: turned about the barrel. */
  box(color: number, w: number, h: number, d: number, x = 0, y = 0, z = 0, rz = 0) {
    const s = this.size, cos = Math.cos(rz), sin = Math.sin(rz);
    this.c.setHex(color);
    for (let i = 0; i < 8; i++) {
      const px = x + (i & 1 ? w : -w) / 2, py = y + (i & 2 ? h : -h) / 2, pz = z + (i & 4 ? d : -d) / 2;
      this.pos.push((px * cos - py * sin) * s, (px * sin + py * cos) * s, pz * s);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
  }
  /** The plus: two bars, `wide` across and `high` up. `t`: how thick. */
  plus(color: number, wide: number, high: number, t: number, z = 0) {
    this.box(color, wide, t, t, 0, 0, z);
    this.box(color, t, high, t, 0, 0, z);
  }
  /**
   * Arms out from the middle in steps, thinner and redder each time: one at `angle` and its mirror images, left and right, up and down
   * (0: two arms, sideways; a quarter turn: two, up and down; anything between: four). `back`: how far they're swept back at the end.
   */
  rays(angle: number, long: number, t: number, steps = 2, back = 0, z = 0) {
    const all = angle === 0 ? [0, PI] : angle === UP ? [UP, -UP] : [angle, -angle, PI - angle, PI + angle];
    for (const a of all)
      for (let k = 0, at = 0; k < steps; k++) {
        const len = (long / steps) * (k ? 1 : 1.15), w = t * (1 - k * 0.32);
        this.box(k === steps - 1 && steps > 1 ? EMBER : k || steps === 1 ? EDGE : MID, len, w, w * 1.1, at + len / 2, 0, z + (back * k) / steps, a);
        at += len * 0.94;
      }
  }
  /** What comes straight out of the barrel, in steps. */
  tongue(long: number, t: number, steps = 1) {
    for (let k = 0, at = -0.02; k < steps; k++) {
      const len = long / steps, w = t * (1 - k * 0.28);
      this.box(k === steps - 1 && steps > 1 ? EMBER : k || steps === 1 ? EDGE : MID, w, w, len, 0, 0, -(at + len / 2));
      at += len * 0.92;
    }
  }
  /** Loose blocks, `fours` times one and its three mirror images, `r` out from the barrel and up to `ahead` in front of it. */
  loose(fours: number, r: number, ahead: number, s: number) {
    for (let i = 0; i < fours; i++) {
      const a = ((i + this.rnd(0.2, 0.8)) / fours) * UP, q = r * this.rnd(0.8, 1.2), w = s * this.rnd(0.7, 1.25), z = -ahead * this.rnd(0.1, 1);
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) this.box([EDGE, EMBER, MID][i % 3]!, w, w, w, sx * Math.cos(a) * q, sy * Math.sin(a) * q, z);
    }
  }
  core(s: number, d = s * 1.1) {
    this.box(CORE, s, s, d);
  }
}

interface Kind {
  /** How long it's there (s). */
  secs: number;
  /** Its light on the gun and the world: 1 = a rifle's. */
  light: number;
  /** It may lie on its side too: what's wide is as often tall. */
  turns: boolean;
  first(b: Blocks): void;
  /** The second step (the big ones): what's left of it, flying apart. */
  then?(b: Blocks): void;
}

/** How far across and how far up: as wide as high for the first and third shape, pancaked for the others. */
const flat = (b: Blocks, long: number): [number, number] => (b.n % 2 ? [long * b.rnd(1.3, 1.45), long * b.rnd(0.6, 0.7)] : [long, long]);
const KINDS = {
  /** The one it all comes from. */
  plus: {
    secs: 0.045, light: 0.8, turns: true,
    first(b) {
      // The plus, a long one, one with a small x behind it, and an x.
      if (b.n === 3) b.rays(X, 0.064, 0.03, 1);
      else b.plus(EDGE, ...flat(b, 0.112), 0.03);
      if (b.n === 2) b.rays(X, 0.044, 0.021, 1, 0, 0.01);
      b.tongue(b.rnd(0.1, 0.16), 0.03);
      b.core(0.045, 0.05);
    },
  },
  /** Small, and mostly forwards: the fast little guns. */
  spit: {
    secs: 0.04, light: 0.8, turns: true,
    first(b) {
      if (b.n === 2) b.rays(X, 0.058, 0.026, 1);
      else b.plus(EDGE, ...flat(b, 0.1), 0.026);
      b.tongue(b.rnd(0.14, 0.26), 0.032, 2);
      b.core(0.042, 0.06);
      if (b.n === 3) b.loose(1, 0.058, 0.1, 0.014);
    },
  },
  /** A long tongue and a small plus: long barrels. */
  lance: {
    secs: 0.05, light: 1.05, turns: true,
    first(b) {
      if (b.n === 2) b.rays(X, 0.064, 0.03);
      else b.plus(EDGE, ...flat(b, 0.106), 0.028);
      b.tongue(b.rnd(0.2, 0.34), 0.038, 3);
      b.core(0.046, 0.06);
      if (b.n === 3) b.loose(1, 0.07, 0.14, 0.016);
    },
  },
  /** Fat arms in steps and a few loose blocks: the big pistols. */
  fat: {
    secs: 0.06, light: 1.25, turns: true,
    first(b) {
      const [w, h] = flat(b, 0.09);
      if (b.n === 2) b.rays(X, 0.095, 0.042);
      else { b.rays(0, w, 0.042); b.rays(UP, h, 0.042); }
      b.tongue(0.19, 0.046, 2);
      b.core(0.066, 0.07);
      b.loose(1, 0.088, 0.08, 0.018);
    },
    then(b) { b.plus(EDGE, 0.09, 0.09, 0.026, -0.05); b.loose(2, 0.115, 0.16, 0.02); },
  },
  /** Out of both sides of a muzzle brake, swept back, and straight ahead: the Longbow. */
  brake: {
    secs: 0.09, light: 1.8, turns: false,
    first(b) {
      b.rays(0, b.rnd(0.17, 0.21), 0.056, 3, 0.07);
      b.rays(b.rnd(0.4, 0.55), b.rnd(0.09, 0.12), 0.036, 2, 0.03);
      b.rays(UP, b.rnd(0.065, 0.085), 0.036);
      b.tongue(b.rnd(0.34, 0.42), 0.066, 3);
      b.core(0.068, 0.09);
      b.loose(2, 0.12, 0.2, 0.022);
    },
    then(b) {
      for (let k = 0; k < 3; k++) {
        const s = 0.04 - k * 0.008, x = (0.09 + k * 0.065) * b.rnd(0.9, 1.15);
        for (const side of [-1, 1]) b.box([MID, EDGE, EMBER][k]!, s, s, 0.04, side * x, 0, 0.03 + k * 0.03);
      }
      b.box(EDGE, 0.045, 0.045, 0.12, 0, 0, -0.26);
      b.loose(3, 0.15, 0.4, 0.026);
    },
  },
} satisfies Record<string, Kind>;

/** Every gun: its kind, and how big. */
const GUNS: Record<string, readonly [kind: keyof typeof KINDS, size: number]> = {
  service: ['plus', 0.52], whisper: ['plus', 0.55], g18: ['spit', 0.45], handcannon: ['fat', 0.8], sixer: ['fat', 0.8],
  sparrow: ['lance', 1.25], longbow: ['brake', 1.2],
};
const DEFAULT = 'service';

/** Where each gun's shapes are among the triangles: [step][shape] → [first, how many]. */
interface Cut { kind: Kind; steps: (readonly [number, number])[][] }
let shared: { geo: THREE.BufferGeometry; mat: THREE.Material; cuts: Record<string, Cut> } | null = null;

function build() {
  let seed = 20261223;
  const next = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
  const rnd: Rand = (a, b) => a + next() * (b - a);
  const pos: number[] = [], col: number[] = [], index: number[] = [], cuts: Record<string, Cut> = {};
  const FACES = [0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5];
  for (const [gun, [name, size]] of Object.entries(GUNS)) {
    const kind: Kind = KINDS[name], steps: Cut['steps'] = [];
    for (const draw of [kind.first, kind.then]) {
      if (!draw) continue;
      steps.push(Array.from({ length: SHAPES }, (_, n) => {
        const b = new Blocks(rnd, size, n), first = index.length;
        draw.call(kind, b);
        const base = pos.length / 3;
        for (let v = 0; v < b.pos.length / 3; v += 8) for (const f of FACES) index.push(base + v + f);
        for (const p of b.pos) pos.push(p);
        for (const c of b.col) col.push(c);
        return [first, index.length - first] as const;
      }));
    }
    cuts[gun] = { kind, steps };
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(index);
  return { geo, mat: new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }), cuts };
}

/** How bright a gun's flash is on what's around it: 1 = a rifle's. */
export const flashLight = (gun: string): number => KINDS[(GUNS[gun] ?? GUNS[DEFAULT]!)[0]].light;

/** The flash at the end of one barrel. Hidden until `fire`. */
export class MuzzleFlash extends THREE.Group {
  private geo = new THREE.BufferGeometry();
  private cut: Cut;
  private shape = 0;
  private left = 0;
  /** Not drawn yet: at least one frame of it, however slow the picture. */
  private fresh = false;

  constructor(gun = DEFAULT) {
    super();
    const { geo, mat, cuts } = (shared ??= build());
    // Its own window (drawRange) on the triangles they all share.
    this.geo.setAttribute('position', geo.getAttribute('position'));
    this.geo.setAttribute('color', geo.getAttribute('color'));
    this.geo.setIndex(geo.getIndex());
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -0.15), 0.6);
    this.cut = cuts[DEFAULT]!;
    const mesh = new THREE.Mesh(this.geo, mat);
    mesh.userData.ownRender = true; // (it is the light: no torch shines on it)
    this.add(mesh);
    this.visible = false;
    this.fit(gun);
  }

  /** On this gun's barrel from now on. */
  fit(gun: string) {
    this.cut = shared!.cuts[gun] ?? shared!.cuts[DEFAULT]!;
    this.show(0);
    this.end();
  }

  /** A shot: another shape than the last one, a little bigger or smaller. */
  fire() {
    const { kind } = this.cut;
    this.shape = (this.shape + 1 + Math.floor(Math.random() * (SHAPES - 1))) % SHAPES;
    this.left = kind.secs;
    this.fresh = true;
    this.show(0);
    this.rotation.z = kind.turns && Math.random() < 0.5 ? UP : 0;
    this.scale.setScalar(0.85 + Math.random() * 0.35);
    this.visible = true;
  }

  /** `dt` s later. How much light there is off it now (0 = none). */
  step(dt: number): number {
    if (this.left <= 0) return 0;
    if (this.fresh) this.fresh = false;
    else this.left -= dt;
    if (this.left <= 0) {
      this.end();
      return 0;
    }
    const { kind, steps } = this.cut, k = this.left / kind.secs;
    if (steps.length > 1 && k < 0.5) this.show(1);
    return kind.light * (0.4 + 0.6 * k);
  }

  private end() {
    this.left = 0;
    this.visible = false;
  }

  private show(step: number) {
    const [from, n] = this.cut.steps[step]![this.shape]!;
    this.geo.setDrawRange(from, n);
  }
}
