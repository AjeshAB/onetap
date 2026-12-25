import { PLAYER_BODY_FILTER, RAPIER } from './world.ts';

/**
 * The solid boxes around a player, with exact maths to move an upright cylinder among them (ADR-0002, 2026-12-22).
 *
 * Maps are made of boxes, nearly all of them square to the axes, so like Minecraft we collide with the boxes
 * themselves instead of asking a general physics solver: no contact skins, tilted edge normals or cancelled moves.
 * Rapier only answers "which boxes are near". The body is round seen from above (it slides round corners), flat
 * underneath (a stair is either under it or beside it, never half way) and domed on top (the head slips past the edge
 * of a low roof on the way down some steps).
 *
 * Rotated boxes (ramps, leaning trees, logs) work too: they are cut to the height range that matters.
 */

/** A height difference this small (m) is level: neighbouring blocks' tops differ by float rounding. */
const LEVEL = 1e-3;
/** Closer to a wall than this (m) is touching it. */
const TOUCH = 1e-4;
/** Steepest slope (cosine) that is a floor: 50°. Steeper is a wall. */
const FLOOR_NY = Math.cos((50 * Math.PI) / 180);

/** A convex outline seen from above, counter-clockwise in (x, z). */
interface Outline {
  n: number;
  x: Float64Array;
  z: Float64Array;
}
const outline = (max: number): Outline => ({ n: 0, x: new Float64Array(max), z: new Float64Array(max) });

/** A sloped or turned face: its outline and its plane, y = y0 + ax·x + az·z. */
interface Face {
  o: Outline;
  y0: number;
  ax: number;
  az: number;
}

export interface Solid {
  minX: number; maxX: number;
  minY: number; maxY: number;
  minZ: number; maxZ: number;
  /** Only for boxes that aren't square to the axes. */
  turned: {
    /** 8 corners, x y z each; bit 0 / 1 / 2 of the index = which side on the box's own x / y / z. */
    corners: Float64Array;
    /** Upper and lower face (null if it's too steep to be a floor). */
    top: Face | null;
    bottom: Face | null;
    /** Turned round the vertical only: every cut looks the same. */
    upright: boolean;
  } | null;
}

/** The 12 edges of a box, as pairs of corner indices. */
const EDGES = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];

// Scratch (single-threaded; nothing here is kept between calls)
const rect = outline(4);
const cut = outline(40);
const px = new Float64Array(40), pz = new Float64Array(40);
const order: number[] = [];
const near = { d: 0, x: 0, z: 0 };
const hit = { t: 0, nx: 0, nz: 0 };

/** Convex hull of the first `n` scratch points (px, pz) into `out`. */
function hull(n: number, out: Outline) {
  order.length = 0;
  for (let i = 0; i < n; i++) order.push(i);
  order.sort((a, b) => px[a]! - px[b]! || pz[a]! - pz[b]!);
  let k = 0;
  const turn = (i: number) => (out.x[k - 1]! - out.x[k - 2]!) * (pz[i]! - out.z[k - 2]!) - (out.z[k - 1]! - out.z[k - 2]!) * (px[i]! - out.x[k - 2]!);
  const add = (i: number, floor: number) => {
    while (k >= floor && turn(i) <= 1e-9) k--;
    out.x[k] = px[i]!;
    out.z[k++] = pz[i]!;
  };
  for (let j = 0; j < n; j++) add(order[j]!, 2);
  const lower = k + 1;
  for (let j = n - 2; j >= 0; j--) add(order[j]!, lower);
  out.n = Math.max(0, k - 1);
}

/** Nearest point of an outline to (x, z) → `near`; distance 0 = inside it. */
function nearest(o: Outline, x: number, z: number) {
  let best = Infinity, inside = true;
  for (let i = 0; i < o.n; i++) {
    const j = i + 1 === o.n ? 0 : i + 1;
    const ax = o.x[i]!, az = o.z[i]!;
    const ex = o.x[j]! - ax, ez = o.z[j]! - az;
    const rx = x - ax, rz = z - az;
    if (ex * rz - ez * rx < 0) inside = false;
    const s = Math.max(0, Math.min(1, (rx * ex + rz * ez) / (ex * ex + ez * ez)));
    const qx = ax + ex * s, qz = az + ez * s;
    const d2 = (x - qx) * (x - qx) + (z - qz) * (z - qz);
    if (d2 < best) {
      best = d2;
      near.x = qx;
      near.z = qz;
    }
  }
  if (inside) {
    near.x = x;
    near.z = z;
    near.d = 0;
  } else near.d = Math.sqrt(best);
}

/** First touch of a circle (radius r) going from (x, z) by (dx, dz) with an outline → `hit`. False = no touch. */
function sweep(o: Outline, x: number, z: number, dx: number, dz: number, r: number): boolean {
  nearest(o, x, z);
  if (near.d === 0) return false; // inside it (a gate shut on us): let us walk out
  if (near.d <= r + TOUCH) {
    // Already touching: only moving further in counts. (Outlines are convex, so any other way only gets further off.)
    const nx = (x - near.x) / near.d, nz = (z - near.z) / near.d;
    if (dx * nx + dz * nz > -1e-9) return false;
    hit.t = 0;
    hit.nx = nx;
    hit.nz = nz;
    return true;
  }
  const dd = dx * dx + dz * dz;
  hit.t = Infinity;
  for (let i = 0; i < o.n; i++) {
    const j = i + 1 === o.n ? 0 : i + 1;
    const ax = o.x[i]!, az = o.z[i]!;
    const ex = o.x[j]! - ax, ez = o.z[j]! - az;
    const len = Math.sqrt(ex * ex + ez * ez);
    const nx = ez / len, nz = -ex / len;
    const rx = x - ax, rz = z - az;
    // The side
    const into = dx * nx + dz * nz;
    if (into < 0) {
      const t = (rx * nx + rz * nz - r) / -into;
      const s = ((rx + dx * t) * ex + (rz + dz * t) * ez) / len;
      if (t >= 0 && t < hit.t && s >= 0 && s <= len) {
        hit.t = t;
        hit.nx = nx;
        hit.nz = nz;
      }
    }
    // The corner
    const b = rx * dx + rz * dz;
    const disc = b * b - dd * (rx * rx + rz * rz - r * r);
    if (b < 0 && disc >= 0) {
      const t = (-b - Math.sqrt(disc)) / dd;
      if (t >= 0 && t < hit.t) {
        hit.t = t;
        hit.nx = (rx + dx * t) / r;
        hit.nz = (rz + dz * t) / r;
      }
    }
  }
  return hit.t <= 1;
}

function makeSolid(c: RAPIER.Collider): Solid {
  const h = c.halfExtents();
  // Loud on purpose: a map collider of another shape would otherwise be thin air to players.
  if (!h) throw new Error('Player movement only knows box colliders');
  const p = c.translation(), q = c.rotation();
  const half = [h.x, h.y, h.z];
  // Rotation matrix, m[row][column]
  const m = [
    [1 - 2 * (q.y * q.y + q.z * q.z), 2 * (q.x * q.y - q.z * q.w), 2 * (q.x * q.z + q.y * q.w)],
    [2 * (q.x * q.y + q.z * q.w), 1 - 2 * (q.x * q.x + q.z * q.z), 2 * (q.y * q.z - q.x * q.w)],
    [2 * (q.x * q.z - q.y * q.w), 2 * (q.y * q.z + q.x * q.w), 1 - 2 * (q.x * q.x + q.y * q.y)],
  ] as const;
  const reach = m.map((row) => Math.abs(row[0]!) * h.x + Math.abs(row[1]!) * h.y + Math.abs(row[2]!) * h.z);
  const s: Solid = {
    minX: p.x - reach[0]!, maxX: p.x + reach[0]!,
    minY: p.y - reach[1]!, maxY: p.y + reach[1]!,
    minZ: p.z - reach[2]!, maxZ: p.z + reach[2]!,
    turned: null,
  };
  // Square to the axes (also after quarter turns): the bounds are the box.
  if (m.every((row) => row.every((v) => Math.abs(v) < 1e-5 || Math.abs(v) > 1 - 1e-5))) return s;

  const corners = new Float64Array(24);
  for (let i = 0; i < 8; i++) {
    const l = [i & 1 ? h.x : -h.x, i & 2 ? h.y : -h.y, i & 4 ? h.z : -h.z];
    corners[i * 3] = p.x + m[0][0]! * l[0]! + m[0][1]! * l[1]! + m[0][2]! * l[2]!;
    corners[i * 3 + 1] = p.y + m[1][0]! * l[0]! + m[1][1]! * l[1]! + m[1][2]! * l[2]!;
    corners[i * 3 + 2] = p.z + m[2][0]! * l[0]! + m[2][1]! * l[1]! + m[2][2]! * l[2]!;
  }
  // The box's own axis that points most nearly up: its two faces are the top and the bottom.
  let axis = 0;
  for (let a = 1; a < 3; a++) if (Math.abs(m[1][a]!) > Math.abs(m[1][axis]!)) axis = a;
  const face = (up: boolean): Face | null => {
    const sign = m[1][axis]! > 0 === up ? 1 : -1;
    const nx = m[0][axis]! * sign, ny = m[1][axis]! * sign, nz = m[2][axis]! * sign;
    if (Math.abs(ny) < FLOOR_NY) return null;
    let n = 0;
    for (let i = 0; i < 8; i++) {
      if (((i >> axis) & 1) !== (sign > 0 ? 1 : 0)) continue;
      px[n] = corners[i * 3]!;
      pz[n++] = corners[i * 3 + 2]!;
    }
    const o = outline(5);
    hull(4, o);
    const cx = p.x + nx * half[axis]!, cy = p.y + ny * half[axis]!, cz = p.z + nz * half[axis]!;
    return { o, y0: cy + (nx * cx + nz * cz) / ny, ax: -nx / ny, az: -nz / ny };
  };
  s.turned = { corners, top: face(true), bottom: face(false), upright: Math.abs(m[1][axis]!) > 1 - 1e-6 };
  return s;
}

/** Solids per world, by collider handle. Map colliders never move, and a removed one's handle isn't used again. */
const CACHE = new WeakMap<RAPIER.World, Map<number, Solid | null>>();

const collides = (c: RAPIER.Collider) => {
  const g = c.collisionGroups();
  return ((g >>> 16) & PLAYER_BODY_FILTER & 0xffff) !== 0 && (g & (PLAYER_BODY_FILTER >>> 16)) !== 0;
};

export class Solids {
  /** Where the last `slide` ended, and whether it touched a wall. */
  readonly end = { x: 0, z: 0, wall: false };
  /** Did the last `floor` find a slope? */
  sloped = false;

  private readonly list: Solid[] = [];
  private readonly cache: Map<number, Solid | null>;
  private readonly centre = { x: 0, y: 0, z: 0 };
  private readonly half = { x: 0, y: 0, z: 0 };

  constructor(private readonly world: RAPIER.World) {
    let cache = CACHE.get(world);
    if (!cache) CACHE.set(world, (cache = new Map()));
    this.cache = cache;
  }

  private readonly add = (c: RAPIER.Collider) => {
    let s = this.cache.get(c.handle);
    if (s === undefined) this.cache.set(c.handle, (s = collides(c) ? makeSolid(c) : null));
    if (s) this.list.push(s);
    return true;
  };

  /** Collect everything solid (the map, walls for people only) in this range. The other methods only know about what was collected last. */
  gather(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
    this.list.length = 0;
    const c = this.centre, h = this.half;
    c.x = (x0 + x1) / 2; c.y = (y0 + y1) / 2; c.z = (z0 + z1) / 2;
    h.x = (x1 - x0) / 2; h.y = (y1 - y0) / 2; h.z = (z1 - z0) / 2;
    this.world.collidersWithAabbIntersectingAabb(c, h, this.add);
  }

  /**
   * Move a circle (radius r) from (x, z) by (dx, dz), sliding along everything solid between the heights lo and hi
   * (hi: the top of the head, whose dome narrows towards it). The result is in `end`.
   */
  slide(x: number, z: number, dx: number, dz: number, r: number, lo: number, hi: number) {
    this.end.wall = false;
    let lastX = 0, lastZ = 0;
    for (let pass = 0; pass < 4; pass++) {
      const len = Math.sqrt(dx * dx + dz * dz);
      if (len < 1e-7) break;
      let t = Infinity, nx = 0, nz = 0;
      const m = r + TOUCH;
      const x0 = Math.min(x, x + dx) - m, x1 = Math.max(x, x + dx) + m;
      const z0 = Math.min(z, z + dz) - m, z1 = Math.max(z, z + dz) + m;
      for (const s of this.list) {
        if (s.minX > x1 || s.maxX < x0 || s.minZ > z1 || s.maxZ < z0 || s.minY > hi - LEVEL || s.maxY < lo + LEVEL) continue;
        // A roof that only the top of the head would touch: as wide as the dome is at that height.
        const over = hi - s.minY;
        const wide = over < r && !s.turned ? Math.sqrt(over * (2 * r - over)) : r;
        // Two at the same moment (a corner): always the same one, whatever order Rapier names them in.
        if (sweep(this.outlineOf(s, lo, hi), x, z, dx, dz, wide) && (hit.t < t || (hit.t === t && (hit.nx < nx || (hit.nx === nx && hit.nz < nz))))) {
          t = hit.t;
          nx = hit.nx;
          nz = hit.nz;
        }
      }
      if (t > 1) {
        x += dx;
        z += dz;
        break;
      }
      this.end.wall = true;
      t = Math.max(0, t - TOUCH / 2 / len); // stop a hair short
      x += dx * t;
      z += dz * t;
      // What's left of the move goes along the wall.
      const into = dx * nx + dz * nz;
      dx = dx * (1 - t) - nx * into * (1 - t);
      dz = dz * (1 - t) - nz * into * (1 - t);
      // Back into the wall we just left: a corner, nowhere to go.
      if (pass > 0 && dx * lastX + dz * lastZ < -1e-9) break;
      lastX = nx;
      lastZ = nz;
    }
    this.end.x = x;
    this.end.z = z;
  }

  /** The highest floor under a circle, with its top between lo and hi (-Infinity if there's none). */
  floor(x: number, z: number, r: number, lo: number, hi: number): number {
    let best = -Infinity;
    this.sloped = false;
    for (const s of this.list) {
      if (s.maxY < lo || s.maxY <= best || (s.maxY > hi && !s.turned)) continue;
      const y = this.surface(s, true, x, z, r);
      if (y >= lo && y <= hi && y > best) {
        best = y;
        this.sloped = s.turned !== null && !s.turned.upright;
      }
    }
    return best;
  }

  /**
   * How high the top of a domed head (radius r) can go: the lowest ceiling over it, counted between lo and hi
   * (Infinity if there's none). Off to the side it's the dome that touches, so its middle gets that much higher.
   */
  ceiling(x: number, z: number, r: number, lo: number, hi: number): number {
    let best = Infinity;
    for (const s of this.list) {
      if (s.minY > hi || s.minY >= best) continue;
      const y = this.surface(s, false, x, z, r);
      if (y >= lo && y <= hi && y < best) best = y;
    }
    return best;
  }

  /** Height of a box's top (or underside, see `ceiling`) at a circle (NaN if it's clear of it). Slopes: at its middle. */
  private surface(s: Solid, top: boolean, x: number, z: number, r: number): number {
    const dx = Math.max(s.minX - x, 0, x - s.maxX), dz = Math.max(s.minZ - z, 0, z - s.maxZ);
    let d2 = dx * dx + dz * dz;
    if (d2 >= r * r) return NaN;
    let y = top ? s.maxY : s.minY;
    if (s.turned) {
      const f = top ? s.turned.top : s.turned.bottom;
      if (!f) return NaN;
      nearest(f.o, x, z);
      d2 = near.d * near.d;
      if (d2 >= r * r) return NaN;
      y = f.y0 + f.ax * near.x + f.az * near.z;
    }
    return top ? y : y + r - Math.sqrt(r * r - d2);
  }

  /** Seen from above: the part of a box between two heights. */
  private outlineOf(s: Solid, lo: number, hi: number): Outline {
    const t = s.turned;
    if (!t) {
      rect.n = 4;
      rect.x[0] = rect.x[3] = s.minX;
      rect.x[1] = rect.x[2] = s.maxX;
      rect.z[0] = rect.z[1] = s.minZ;
      rect.z[2] = rect.z[3] = s.maxZ;
      return rect;
    }
    if (t.upright && t.top) return t.top.o;
    const c = t.corners;
    let n = 0;
    for (let i = 0; i < 24; i += 3) {
      if (c[i + 1]! < lo || c[i + 1]! > hi) continue;
      px[n] = c[i]!;
      pz[n++] = c[i + 2]!;
    }
    for (let e = 0; e < 24; e += 2) {
      const a = EDGES[e]! * 3, b = EDGES[e + 1]! * 3;
      const ya = c[a + 1]!, yb = c[b + 1]!;
      for (let k = 0; k < 2; k++) {
        const y = k ? hi : lo;
        if ((ya < y) === (yb < y)) continue; // doesn't cross this height
        const u = (y - ya) / (yb - ya);
        px[n] = c[a]! + (c[b]! - c[a]!) * u;
        pz[n++] = c[a + 2]! + (c[b + 2]! - c[a + 2]!) * u;
      }
    }
    if (n < 3) cut.n = 0;
    else hull(n, cut);
    return cut;
  }
}
