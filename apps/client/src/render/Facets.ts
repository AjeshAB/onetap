import * as THREE from 'three';

/** A point (mm). */
export type Pt = [x: number, y: number, z: number];
/** A corner of a side view (mm): towards you, up. */
export type Corner = readonly [z: number, y: number];

const A = new THREE.Vector3(), B = new THREE.Vector3(), N = new THREE.Vector3();

/**
 * Flat-faced solids with a colour per face, for guns built in code (HandCannon.ts), in millimetres. Two ways to make one:
 * `skin` pulls a skin over cross-sections, `slab` cuts a side view out of a plate and breaks its edges.
 */
export class Facets {
  private p: number[] = [];
  private c: number[] = [];
  private col = new THREE.Color();
  private marks: Record<string, [number, number]> = {};

  /** What `make` adds is a part of its own (it moves): which vertices, by name. */
  part(name: string, make: () => void): this {
    const from = this.p.length / 3;
    make();
    this.marks[name] = [from, this.p.length / 3 - from];
    return this;
  }

  private tri(a: Pt, b: Pt, c: Pt, hex: number, flip = false) {
    A.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    B.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    if (N.crossVectors(A, B).lengthSq() < 1e-6) return;
    this.col.set(hex);
    for (const v of flip ? [a, c, b] : [a, b, c]) {
      this.p.push(v[0] / 1000, v[1] / 1000, v[2] / 1000);
      this.c.push(this.col.r, this.col.g, this.col.b);
    }
  }

  /**
   * A closed skin over rings of the same number of points, in the same order. It may turn in on itself (a barrel's bore).
   * `paint(ring, side)` = the colour of the face from that ring to the next; `ends` = the two caps', null = open there (a tube; a
   * frame, whose last ring is the first one again).
   */
  skin(rings: Pt[][], paint: number | ((ring: number, side: number) => number), ends: readonly [first?: number | null, last?: number | null] = []): this {
    const n = rings[0]!.length, hex = typeof paint === 'number' ? () => paint : paint, last = rings.length - 1;
    const mid = (r: Pt[]): Pt => [0, 1, 2].map((k) => r.reduce((s, v) => s + v[k]!, 0) / n) as Pt;
    const faces: [Pt, Pt, Pt, number][] = [];
    for (let i = 0; i < last; i++)
      for (let k = 0; k < n; k++) {
        const l = (k + 1) % n, a = rings[i]!, b = rings[i + 1]!;
        faces.push([a[k]!, a[l]!, b[l]!, hex(i, k)], [a[k]!, b[l]!, b[k]!, hex(i, k)]);
      }
    const a = mid(rings[0]!), b = mid(rings[last]!);
    for (let k = 0; k < n; k++) {
      const l = (k + 1) % n;
      if (ends[0] !== null) faces.push([a, rings[0]![l]!, rings[0]![k]!, ends[0] ?? hex(0, 0)]);
      if (ends[1] !== null) faces.push([b, rings[last]![k]!, rings[last]![l]!, ends[1] ?? hex(last - 1, 0)]);
    }
    // All wound the same way: if the solid's volume comes out negative, that way was inside out.
    let vol = 0;
    for (const [u, v, w] of faces) vol += u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0]);
    for (const [u, v, w, h] of faces) this.tri(u, v, w, h, vol < 0);
    return this;
  }

  /**
   * A plate from x0 to x1 in the shape of `outline` (any shape, corners in order), its edges broken by `bevel`. `holes` go
   * right through.
   */
  slab(outline: readonly Corner[], x0: number, x1: number, bevel: number, hex: number, holes: readonly (readonly Corner[])[] = []): this {
    const area = (o: readonly Corner[]) => o.reduce((s, a, i) => { const b = o[(i + 1) % o.length]!; return s + a[0] * b[1] - b[0] * a[1]; }, 0);
    const turn = (o: readonly Corner[], ccw: boolean) => (area(o) > 0 === ccw ? [...o] : [...o].reverse());
    const loops = [turn(outline, true), ...holes.map((h) => turn(h, false))];
    /** The way each edge looks, and the loop moved in by `d`. */
    const out = (o: Corner[], i: number): [number, number] => { const a = o[i]!, b = o[(i + 1) % o.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; };
    const inset = (o: Corner[], d: number): Corner[] => o.map((v, i) => {
      const p = out(o, (i + o.length - 1) % o.length), q = out(o, i), k = d / Math.max(0.35, 1 + p[0] * q[0] + p[1] * q[1]);
      return [v[0] - (p[0] + q[0]) * k, v[1] - (p[1] + q[1]) * k];
    });
    const lids = loops.map((o) => inset(o, bevel));
    const at = (x: number, v: Corner): Pt => [x, v[1], v[0]];
    loops.forEach((o, j) => {
      const lid = lids[j]!;
      for (let i = 0; i < o.length; i++) {
        const l = (i + 1) % o.length;
        const rows: [number, Corner[]][] = bevel > 0 ? [[x0, lid], [x0 + bevel, o], [x1 - bevel, o], [x1, lid]] : [[x0, o], [x1, o]];
        for (let r = 0; r + 1 < rows.length; r++) {
          const [xa, a] = rows[r]!, [xb, b] = rows[r + 1]!;
          this.tri(at(xa, a[i]!), at(xa, a[l]!), at(xb, b[l]!), hex, true);
          this.tri(at(xa, a[i]!), at(xb, b[l]!), at(xb, b[i]!), hex, true);
        }
      }
    });
    const v2 = (o: Corner[]) => o.map(([z, y]) => new THREE.Vector2(z, y)), flat = lids.flat();
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(v2(lids[0]!), lids.slice(1).map(v2))) {
      const t = [flat[a!]!, flat[b!]!, flat[c!]!] as const, ccw = area(t) > 0;
      this.tri(at(x0, t[0]), at(x0, t[1]), at(x0, t[2]), hex, !ccw);
      this.tri(at(x1, t[0]), at(x1, t[1]), at(x1, t[2]), hex, ccw);
    }
    return this;
  }

  /** A flat pane, seen from both sides (glass). */
  pane(ring: readonly Pt[], hex: number): this {
    for (let i = 1; i + 1 < ring.length; i++) for (const flip of [false, true]) this.tri(ring[0]!, ring[i]!, ring[i + 1]!, hex, flip);
    return this;
  }

  /** The same plate on both sides of the gun. */
  pair(outline: readonly Corner[], x0: number, x1: number, bevel: number, hex: number): this {
    return this.slab(outline, x0, x1, bevel, hex).slab(outline, -x1, -x0, bevel, hex);
  }

  geometry(): { geometry: THREE.BufferGeometry; parts: Record<string, [number, number]> } {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeVertexNormals();
    return { geometry: g, parts: this.marks };
  }
}
