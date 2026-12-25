import * as THREE from 'three';

/**
 * The four knives (docs/design/WEAPONS.md → Knives; owner, 2026-12-22: the karambit is gone, the butterfly is the
 * default), built in code. Chamfered bars and ground blades with flat faces and vertex colours, so they sit next to
 * the gun pack's models. Blade along −Z, edge down (−Y), handle at +Z, in metres; `buildKnife` scales and centres
 * them like any other weapon model. How they move is in KnifeMoves.ts.
 */
type Pt = [number, number, number];
type Ring = Pt[];
/** Hex colour of one face: ring index along the part, side index around it. */
type Paint = (ring: number, side: number) => number;
/** One station of a blade: z, the spine's height, where the bevel starts, the edge's height, thickness. */
type Station = [z: number, top: number, grind: number, edge: number, t: number];
/** One station of a bar: z, half width, half height, centre height. */
type Bar = [z: number, w: number, h: number, y?: number];

/**
 * The guns' own greys (owner, 2026-12-23: the knives looked lighter than the guns): grips like their bodies, steel like
 * their slides and barrels. Only the ground edges are brighter, so a blade still reads in a dim club.
 */
const INK = 0x1d1f22, INK_LIGHT = 0x2b2e32;
const STEEL = 0x5f6367, STEEL_DARK = 0x45494d, BRIGHT = 0x8a8f93;
/** Black-coated blade steel: dark, but never as dark as the grips. */
const COAT = 0x33373b, COAT_DARK = 0x282b2e;
const SLOT = 0x15171a;

const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3();
const col = new THREE.Color();

class Mesh {
  readonly p: number[] = [];
  readonly c: number[] = [];

  /** One face, wound so it looks away from `inside`. */
  private tri(a: Pt, b: Pt, c: Pt, hex: number, inside: THREE.Vector3) {
    A.set(...a);
    B.set(...b);
    C.set(...c);
    N.copy(B).sub(A).cross(C.clone().sub(A));
    if (N.length() < 1e-10) return;
    if (N.dot(A.add(B).add(C).divideScalar(3).sub(inside)) < 0) [b, c] = [c, b];
    col.set(hex);
    for (const v of [a, b, c]) {
      this.p.push(...v);
      this.c.push(col.r, col.g, col.b);
    }
  }

  /** Skins a row of rings (the same number of points each), closed at both ends. */
  loft(rings: Ring[], paint: Paint): this {
    const mid = (r: Ring) => r.reduce((s, v) => s.add(N.set(...v)), new THREE.Vector3()).divideScalar(r.length);
    for (let i = 0; i + 1 < rings.length; i++) {
      const a = rings[i]!, b = rings[i + 1]!, inside = mid(a).add(mid(b)).multiplyScalar(0.5);
      for (let k = 0; k < a.length; k++) {
        const l = (k + 1) % a.length, hex = paint(i, k);
        this.tri(a[k]!, a[l]!, b[l]!, hex, inside);
        this.tri(a[k]!, b[l]!, b[k]!, hex, inside);
      }
    }
    const cap = (r: Ring, next: Ring, i: number) => {
      const c = mid(r), inside = mid(next).add(c).multiplyScalar(0.5), at = c.toArray() as Pt;
      for (let k = 0; k < r.length; k++) this.tri(at, r[k]!, r[(k + 1) % r.length]!, paint(i, 0), inside);
    };
    cap(rings[0]!, rings[1]!, 0);
    cap(rings[rings.length - 1]!, rings[rings.length - 2]!, rings.length - 2);
    return this;
  }

  /** A chamfered bar along Z. */
  bar(st: Bar[], paint: Paint | number, chamfer = 0.35): this {
    const rings = st.map(([z, w, h, y = 0]): Ring => {
      const c = Math.min(w, h) * chamfer * 2;
      const pts: [number, number][] = [[w, h - c], [w, -h + c], [w - c, -h], [-w + c, -h], [-w, -h + c], [-w, h - c], [-w + c, h], [w - c, h]];
      return pts.map(([x, yy]) => [x, yy + y, z]);
    });
    return this.loft(rings, typeof paint === 'number' ? () => paint : paint);
  }

  /** A blade: flat sides, a ground bevel down to the edge, a spine. */
  blade(st: Station[], flat: number, bevel: number, spine: number): this {
    const rings = st.map(([z, top, grind, edge, t]): Ring => [[t / 2, top, z], [t / 2, grind, z], [0, edge, z], [-t / 2, grind, z], [-t / 2, top, z]]);
    return this.loft(rings, (_, k) => (k === 0 || k === 3 ? flat : k === 4 ? spine : bevel));
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number, rx = 0): this {
    const m = new THREE.Matrix4().makeRotationX(rx).setPosition(x, y, z);
    const ring = (zz: number): Ring => {
      const pts: [number, number][] = [[w / 2, h / 2], [w / 2, -h / 2], [-w / 2, -h / 2], [-w / 2, h / 2]];
      return pts.map(([a, b]) => new THREE.Vector3(a, b, zz).applyMatrix4(m).toArray() as Pt);
    };
    return this.loft([ring(d / 2), ring(-d / 2)], () => hex);
  }

  add(o: Mesh): this {
    for (const v of o.p) this.p.push(v);
    for (const v of o.c) this.c.push(v);
    return this;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeVertexNormals();
    return g;
  }
}

/** Combat knife: black clip point with a bright ground edge and a saw back, ribbed grip, steel guard and pommel. */
function combat(): Mesh {
  const m = new Mesh().blade([
    [0, 0.0155, -0.006, -0.0155, 0.0075], [-0.022, 0.0155, -0.006, -0.0155, 0.0075], [-0.026, 0.0155, -0.004, -0.0195, 0.0075],
    [-0.118, 0.0165, -0.003, -0.02, 0.0072], [-0.146, 0.0105, -0.002, -0.0175, 0.0062], [-0.172, 0.006, -0.0008, -0.0115, 0.0045],
    [-0.194, 0.0032, 0.0012, -0.0035, 0.0025], [-0.203, 0.0022, 0.0022, 0.0022, 0],
  ], COAT, BRIGHT, COAT_DARK);
  for (const s of [1, -1]) m.box(0.0006, 0.0052, 0.086, s * 0.0038, 0.0072, -0.068, 0x1f2226); // fuller
  for (let i = 0; i < 6; i++) m.box(0.0078, 0.0035, 0.0045, 0, 0.0165, -0.032 - i * 0.009, COAT_DARK, 0.5); // saw back
  m.bar([[0.012, 0.0085, 0.026], [0, 0.0085, 0.026]], STEEL_DARK); // guard
  const grip: Bar[] = [[0.012, 0.0115, 0.0145]];
  for (let i = 0; i < 7; i++) {
    const z = 0.016 + i * 0.0145, b = 0.0008 * Math.sin((i / 6) * Math.PI);
    grip.push([z, 0.0112, 0.0142], [z + 0.002, 0.0132 + b, 0.0168 + b], [z + 0.0105, 0.0132 + b, 0.0168 + b], [z + 0.0125, 0.0112, 0.0142]);
  }
  m.bar(grip, (i) => (i % 4 === 2 ? INK_LIGHT : INK));
  return m.bar([[0.118, 0.012, 0.0155], [0.122, 0.0145, 0.019], [0.134, 0.0145, 0.019], [0.139, 0.011, 0.015]], STEEL_DARK);
}

/** The butterfly's two handles sit this far above and below the middle, each on its own pin (PIN_Z) at the blade's root. */
const HANDLE_Y = 0.0088, PIN_Z = 0.0045;

/** Butterfly: a slim bright blade between two slotted steel handles, each turning on a pin. */
function butterflyParts(): { blade: Mesh; free: Mesh; held: Mesh } {
  const blade = new Mesh().blade([
    [0.012, 0.012, -0.004, -0.012, 0.006], [-0.012, 0.012, -0.004, -0.012, 0.006], [-0.018, 0.0118, 0.0005, -0.0142, 0.006],
    [-0.1, 0.0125, 0.0015, -0.0142, 0.0058], [-0.128, 0.0095, 0.002, -0.0115, 0.0048], [-0.152, 0.0055, 0.002, -0.0045, 0.003],
    [-0.17, 0.0022, 0.0022, 0.0022, 0],
  ], STEEL, BRIGHT, STEEL_DARK);
  for (const s of [1, -1]) blade.box(0.0006, 0.0045, 0.062, s * 0.0031, 0.0066, -0.058, 0x3b4046); // groove
  const handle = (y: number) => {
    const h = new Mesh().bar([[0.004, 0.0075, 0.0058, y], [0.012, 0.0085, 0.0075, y], [0.135, 0.0085, 0.0075, y], [0.142, 0.0065, 0.0055, y]], STEEL_DARK);
    for (let i = 0; i < 5; i++) for (const s of [1, -1]) h.box(0.0006, 0.0072, 0.015, s * 0.0087, y, 0.032 + i * 0.022, SLOT);
    return h.bar([[0.0005, 0.0098, 0.0042, y], [0.0085, 0.0098, 0.0042, y]], BRIGHT); // pin
  };
  return { blade, free: handle(HANDLE_Y), held: handle(-HANDLE_Y) };
}

/** Tanto: a long, slightly curved black blade with an angular tip and a pale temper line, square guard, wrapped grip. */
function tanto(): Mesh {
  const curve = (z: number, top: number, grind: number, edge: number, t: number): Station => {
    const c = 0.13 * z * z;
    return [z, top + c, grind + c, edge + c, t];
  };
  const m = new Mesh().blade([
    curve(0, 0.0135, -0.002, -0.0135, 0.0075), curve(-0.05, 0.0135, -0.002, -0.0135, 0.0073), curve(-0.1, 0.0133, -0.0018, -0.0133, 0.007),
    curve(-0.15, 0.013, -0.0016, -0.013, 0.0067), curve(-0.196, 0.0128, -0.0012, -0.0126, 0.0063), curve(-0.236, 0.0123, 0.0112, 0.0085, 0.003),
    curve(-0.243, 0.012, 0.012, 0.012, 0),
  ], COAT, BRIGHT, COAT_DARK);
  m.bar([[0, 0.0062, 0.0152], [-0.014, 0.0058, 0.0148]], STEEL); // collar
  m.bar([[0.007, 0.0175, 0.0225], [0, 0.0175, 0.0225]], INK_LIGHT, 0.3); // guard
  const grip: Bar[] = [];
  for (let i = 0; i <= 10; i++) {
    const k = Math.cos((i / 10) * Math.PI * 2);
    grip.push([0.007 + i * 0.0128, 0.0118 + 0.0006 * k, 0.0152 + 0.0008 * k]);
  }
  m.bar(grip, INK);
  for (let i = 0; i < 6; i++) for (const s of [1, -1]) m.box(0.0012, 0.0098, 0.0098, s * 0.0119, 0, 0.0205 + i * 0.0196, 0x6e7377, Math.PI / 4); // the wrap's diamonds
  return m.bar([[0.135, 0.0135, 0.0172], [0.146, 0.0135, 0.0172], [0.15, 0.0105, 0.0142]], STEEL_DARK);
}

/** Tomahawk: a bearded head with a bright edge, a back spike, a black shaft with a ribbed grip. */
function tomahawk(): Mesh {
  const m = new Mesh();
  const bend = (z: number) => -0.21 * (z - 0.02) * (z - 0.02);
  const shaft: Bar[] = [];
  for (let i = 0; i <= 12; i++) {
    const z = 0.13 - i * 0.0262;
    shaft.push([z, 0.0088, 0.0135 + (i < 1 ? 0.004 : 0), bend(z)]);
  }
  m.bar(shaft, INK);
  for (let i = 0; i < 6; i++) {
    const z = 0.108 - i * 0.017;
    m.bar([[z, 0.0102, 0.015, bend(z)], [z - 0.0095, 0.0102, 0.015, bend(z - 0.0095)]], INK_LIGHT);
  }
  // The head, lofted down through the shaft: [height, front, back, half thickness].
  const hz = -0.152, hy = bend(hz);
  const ring = ([y, f, b, t]: number[]): Ring => [[t!, hy + y!, hz + f!], [t!, hy + y!, hz + b!], [-t!, hy + y!, hz + b!], [-t!, hy + y!, hz + f!]];
  const part = (st: number[][], hex: number) => m.loft(st.map(ring), () => hex);
  part([[0.02, -0.017, 0.017, 0.0125], [-0.02, -0.017, 0.017, 0.0125]], COAT_DARK);
  part([[-0.018, -0.0165, 0.0165, 0.0095], [-0.034, -0.02, 0.018, 0.0062], [-0.052, -0.028, 0.03, 0.005]], COAT);
  part([[-0.052, -0.028, 0.03, 0.005], [-0.07, -0.036, 0.042, 0.0002]], BRIGHT);
  part([[0.018, -0.014, 0.014, 0.0095], [0.034, -0.011, 0.011, 0.0065]], COAT);
  part([[0.034, -0.011, 0.011, 0.0065], [0.068, 0.004, 0.0065, 0.0004]], BRIGHT);
  return m;
}

const BUILD: Record<string, () => Mesh> = {
  combat,
  butterfly: () => {
    const { blade, free, held } = butterflyParts();
    return blade.add(free).add(held);
  },
  tanto,
  tomahawk,
};
/** Two points on each blade (model units), tip and middle: the trail runs between them (KnifeTrail.ts). */
const EDGE: Record<string, [Pt, Pt]> = {
  combat: [[0, 0.002, -0.2], [0, -0.004, -0.09]],
  butterfly: [[0, 0.0022, -0.168], [0, 0, -0.075]],
  tanto: [[0, 0.019, -0.24], [0, 0.001, -0.11]],
  tomahawk: [[0, -0.076, -0.186], [0, -0.071, -0.112]],
};

export const isKnifeModel = (name: string) => name in BUILD;

const v = new THREE.Vector3();
/** One knife's geometry in model units, and the scale and shift that make it `length` long and centred. */
function fitted(name: string, length: number) {
  const geometry = BUILD[name]!().geometry();
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  box.getSize(v);
  return { geometry, scale: length / Math.max(v.x, v.y, v.z), centre: box.getCenter(new THREE.Vector3()) };
}

/** The whole knife as one geometry (third person, icons). */
export function knifeGeometry(name: string, length: number): THREE.BufferGeometry {
  const { geometry, scale, centre } = fitted(name, length);
  return geometry.translate(-centre.x, -centre.y, -centre.z).scale(scale, scale, scale);
}

/**
 * The knife in the first-person hand, in model units (its blood goes by them: KnifeBlood.ts), with two points on the
 * blade for the trail (`tip`, `mid`). The butterfly comes in three parts: the held handle stays in the fist; `blade`
 * turns on its pin and carries the other handle, which turns on the second pin (`free`). 0 / 0 is open, PI / −PI shut.
 */
export interface KnifeRig {
  root: THREE.Object3D;
  tip: THREE.Object3D;
  mid: THREE.Object3D;
  blade: THREE.Object3D | null;
  free: THREE.Object3D | null;
}
const rigs = new Map<string, KnifeRig>();
export function knifeRig(name: string, length: number, material: THREE.Material): KnifeRig {
  const key = `${name}@${length}`;
  const have = rigs.get(key);
  if (have) return have;
  const { scale, centre } = fitted(name, length);
  const root = new THREE.Group();
  root.scale.setScalar(scale);
  root.position.copy(centre).multiplyScalar(-scale);
  const tip = new THREE.Object3D(), mid = new THREE.Object3D();
  tip.position.set(...EDGE[name]![0]);
  mid.position.set(...EDGE[name]![1]);
  const rig: KnifeRig = { root, tip, mid, blade: null, free: null };
  if (name === 'butterfly') {
    const parts = butterflyParts();
    const mesh = (m: Mesh, y: number, z: number) => {
      const o = new THREE.Mesh(m.geometry(), material);
      o.position.set(0, y, z);
      return o;
    };
    const blade = new THREE.Group(), free = new THREE.Group();
    blade.position.set(0, -HANDLE_Y, PIN_Z);
    free.position.set(0, HANDLE_Y * 2, 0);
    for (const o of [tip, mid]) o.position.add(v.set(0, HANDLE_Y, -PIN_Z));
    free.add(mesh(parts.free, -HANDLE_Y, -PIN_Z));
    blade.add(mesh(parts.blade, HANDLE_Y, -PIN_Z), free, tip, mid);
    root.add(mesh(parts.held, 0, 0), blade);
    rig.blade = blade;
    rig.free = free;
  } else root.add(new THREE.Mesh(BUILD[name]!().geometry(), material), tip, mid);
  rigs.set(key, rig);
  return rig;
}
