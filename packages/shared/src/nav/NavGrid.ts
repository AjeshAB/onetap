import { STATIC_FILTER, RAPIER } from '../physics/world.ts';
import { STEP_HEIGHT } from '../physics/PlayerBody.ts';
import type { MapDef } from '../map.ts';

/**
 * Bot navigation (docs/design/BOTS.md, docs/adr/0008 + 0009): a walkable grid built automatically from a map's colliders, so any map gets
 * bot support without hand-placed waypoints. Built once per map per server process (cached; rooms share it).
 *
 * Every 0.5 m column is scanned top to bottom for floors (multi-storey buildings give several nodes per column). A
 * floor is a node if a standing player fits on it. Nodes link to their 8 neighbours by walking (≤ step height),
 * jumping (≤ 1.05 m up) or dropping (≤ 3.6 m down, one way). A* runs on typed arrays; paths are then string-pulled
 * into a few straight legs.
 */

/** Grid spacing (m). */
export const NAV_CELL = 0.5;
const CELL = NAV_CELL;
/** Clearance radius tested at each node (player radius is 0.35: a little tighter keeps 1 m doorways open). */
const CLEAR_R = 0.3;
const STAND_H = 1.8;
/** Highest ledge a bot jumps onto (jump apex ≈ 1.18 m). */
const JUMP_UP = 1.05;
/** Highest drop a bot walks off on purpose. */
const DROP_DOWN = 3.6;
const MAX_LAYERS = 6;

export const NAV_WALK = 0;
export const NAV_JUMP = 1;
export const NAV_DROP = 2;

export interface NavPoint {
  x: number;
  y: number;
  z: number;
  /** How the bot gets onto this point from the previous one (NAV_WALK / JUMP / DROP). */
  how: number;
}

export class NavGrid {
  readonly nx: number;
  readonly nz: number;
  readonly x0: number;
  readonly z0: number;
  /** Node positions (feet). */
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  /** Column → first node index / node count (nodes of a column are contiguous, top first). */
  /** Column → first node index / node count. */
  colStart: Int32Array;
  colCount: Uint8Array;
  /** CSR adjacency: edges of node i are edgeTo[edgeStart[i] .. edgeStart[i+1]). */
  edgeStart: Int32Array;
  edgeTo: Int32Array;
  edgeCost: Float32Array;
  /** NAV_WALK / NAV_JUMP / NAV_DROP per edge. */
  edgeHow: Uint8Array;
  /** Connected component id per node (walk + jump edges both ways; drops ignored). */
  comp: Int32Array;
  /** Nodes of the main component (the one most spawns stand in): roam targets. */
  roam: Int32Array;
  count: number;
  buildMs: number;

  // A* scratch (reused; generation stamps avoid clearing).
  private g: Float32Array;
  private from: Int32Array;
  private stamp: Uint32Array;
  private closed: Uint32Array;
  private gen = 0;
  private heap: Int32Array;
  private heapF: Float32Array;

  constructor(private world: RAPIER.World, map: MapDef) {
    const t0 = performance.now();
    // Bounds from the collidable blocks (ignores tall boundary walls' extra width by clamping to the map size).
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxY = -Infinity, minY = Infinity;
    for (const b of map.blocks) {
      if (b.noCollide) continue;
      const r = Math.hypot(b.s[0], b.s[2]) / 2;
      minX = Math.min(minX, b.p[0] - r); maxX = Math.max(maxX, b.p[0] + r);
      minZ = Math.min(minZ, b.p[2] - r); maxZ = Math.max(maxZ, b.p[2] + r);
      maxY = Math.max(maxY, b.p[1] + b.s[1] / 2);
      minY = Math.min(minY, b.p[1] - b.s[1] / 2);
    }
    this.x0 = Math.floor(minX);
    this.z0 = Math.floor(minZ);
    this.nx = Math.ceil((maxX - this.x0) / CELL);
    this.nz = Math.ceil((maxZ - this.z0) / CELL);
    const cols = this.nx * this.nz;

    // ---- 1. floors per column
    const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    // Clearance from just above step height to head height: steps and kerbs under STEP_HEIGHT are walked up, so they
    // mustn't count as walls (a 0.4 m stair riser 0.25 m away would otherwise drop every other stair row).
    const CLEAR_LO = STEP_HEIGHT + 0.05, CLEAR_HI = STAND_H - 0.02;
    const capsule = new RAPIER.Capsule((CLEAR_HI - CLEAR_LO - CLEAR_R * 2) / 2, CLEAR_R);
    const rot = { x: 0, y: 0, z: 0, w: 1 };
    const pos = { x: 0, y: 0, z: 0 };
    const xs: number[] = [], ys: number[] = [], zs: number[] = [];
    this.colStart = new Int32Array(cols);
    this.colCount = new Uint8Array(cols);
    const up = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    /** Solid right on top of this point (it's inside or under another collider, not a floor anyone stands on). */
    const coveredAt = (x: number, y: number, z: number) => {
      up.origin.x = x; up.origin.y = y + 0.01; up.origin.z = z;
      return world.castRay(up, 0.08, true, undefined, STATIC_FILTER) !== null;
    };
    const top = maxY + 1;
    const bottom = minY - 1;
    for (let iz = 0; iz < this.nz; iz++) {
      for (let ix = 0; ix < this.nx; ix++) {
        const c = iz * this.nx + ix;
        this.colStart[c] = xs.length;
        const x = this.x0 + (ix + 0.5) * CELL, z = this.z0 + (iz + 0.5) * CELL;
        let y = top;
        let layers = 0;
        // The collider whose top the last hit was: the scan then steps into it, so the next hit on the same collider
        // is its underside.
        let lastTop = -1;
        for (let guard = 0; guard < 24 && y > bottom && layers < MAX_LAYERS; guard++) {
          ray.origin.x = x; ray.origin.y = y; ray.origin.z = z;
          // solid = false: a ray starting inside a block reports where it leaves it (its underside) — that's how the
          // scan steps through a floor to find the storey below.
          const hit = world.castRayAndGetNormal(ray, y - bottom, false, undefined, STATIC_FILTER);
          if (!hit) break;
          const hy = y - hit.timeOfImpact;
          const handle = hit.collider.handle;
          const underside = handle === lastTop;
          lastTop = -1;
          if (hit.normal.y > 0.7) {
            pos.x = x; pos.y = hy + (CLEAR_LO + CLEAR_HI) / 2; pos.z = z;
            // A thin floor's underside also passes the body test (the body starts above the slab's top), but nobody
            // stands there. It never uses up one of the column's MAX_LAYERS (otherwise a building of stacked 0.3 m
            // slabs, Afterhours, runs out of layers before its basement). On maps with `navNoUndersides` it isn't a
            // node at all: left in, a stair ending beside a slab links to that phantom instead of the floor on top.
            // Other maps keep it, so their bots' routes stay exactly as they were.
            // (With `navNoUndersides`, also not a floor buried under another block: a slab laid on a solid block
            // leaves the block's top 0 m below the slab's, and stairs linked to that instead.)
            const buried = map.navNoUndersides && coveredAt(x, hy, z);
            if ((!underside || !map.navNoUndersides) && !buried && !world.intersectionWithShape(pos, rot, capsule, undefined, STATIC_FILTER)) {
              xs.push(x); ys.push(hy); zs.push(z);
              if (!underside) layers++;
            }
            if (!underside) lastTop = handle;
          }
          y = hy - 0.02;
        }
        this.colCount[c] = xs.length - this.colStart[c]!;
      }
    }
    const n = (this.count = xs.length);
    this.px = Float32Array.from(xs);
    this.py = Float32Array.from(ys);
    this.pz = Float32Array.from(zs);

    // ---- 2. edges to the 8 neighbours
    const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
    const eStart = new Int32Array(n + 1);
    const eTo: number[] = [], eCost: number[] = [], eHow: number[] = [];
    const seg = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
    const blocked = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
      const dx = bx - ax, dy = by - ay, dz = bz - az;
      const len = Math.hypot(dx, dy, dz);
      seg.origin.x = ax; seg.origin.y = ay; seg.origin.z = az;
      seg.dir.x = dx / len; seg.dir.y = dy / len; seg.dir.z = dz / len;
      return world.castRay(seg, len, true, undefined, STATIC_FILTER) !== null;
    };
    for (let iz = 0; iz < this.nz; iz++) {
      for (let ix = 0; ix < this.nx; ix++) {
        const c = iz * this.nx + ix;
        for (let a = this.colStart[c]!, ae = a + this.colCount[c]!; a < ae; a++) {
          eStart[a] = eTo.length;
          const ax = this.px[a]!, ay = this.py[a]!, az = this.pz[a]!;
          for (const [dx, dz] of DIRS) {
            const jx = ix + dx, jz = iz + dz;
            if (jx < 0 || jz < 0 || jx >= this.nx || jz >= this.nz) continue;
            const diag = dx !== 0 && dz !== 0;
            const b = this.nodeNear(jx, jz, ay, JUMP_UP, DROP_DOWN);
            if (b < 0) continue;
            const dy = this.py[b]! - ay;
            // Diagonals only where both straight neighbours are open at about this height (no corner cutting).
            if (diag && (this.nodeNear(ix + dx, iz, ay, STEP_HEIGHT, STEP_HEIGHT) < 0 || this.nodeNear(ix, iz + dz, ay, STEP_HEIGHT, STEP_HEIGHT) < 0)) continue;
            const hi = Math.max(ay, this.py[b]!);
            const bx = this.px[b]!, bz = this.pz[b]!;
            // Thin walls / railings between the two centres: knee and chest height.
            if (blocked(ax, hi + 0.55, az, bx, hi + 0.55, bz) || blocked(ax, hi + 1.3, az, bx, hi + 1.3, bz)) continue;
            const flat = diag ? CELL * Math.SQRT2 : CELL;
            let how = NAV_WALK, cost = flat;
            if (dy > STEP_HEIGHT) {
              // Jump: needs head room above the take-off point.
              if (blocked(ax, ay + 1.0, az, ax, ay + STAND_H + dy + 0.1, az)) continue;
              how = NAV_JUMP;
              cost = flat + 2;
            } else if (dy < -STEP_HEIGHT) {
              how = NAV_DROP;
              cost = flat + 0.5 - dy * 0.3;
            }
            eTo.push(b); eCost.push(cost); eHow.push(how);
          }
        }
      }
    }
    eStart[n] = eTo.length;
    this.edgeStart = eStart;
    this.edgeTo = Int32Array.from(eTo);
    this.edgeCost = Float32Array.from(eCost);
    this.edgeHow = Uint8Array.from(eHow);

    // ---- 3. components (two-way edges only: a drop you can't climb back up doesn't join areas)
    this.comp = new Int32Array(n).fill(-1);
    const stack: number[] = [];
    let comps = 0;
    for (let s = 0; s < n; s++) {
      if (this.comp[s]! >= 0) continue;
      this.comp[s] = comps;
      stack.push(s);
      while (stack.length) {
        const a = stack.pop()!;
        for (let e = eStart[a]!; e < eStart[a + 1]!; e++) {
          const b = this.edgeTo[e]!;
          if (this.edgeHow[e] === NAV_DROP || this.comp[b]! >= 0) continue;
          this.comp[b] = comps;
          stack.push(b);
        }
      }
      comps++;
    }
    const votes = new Map<number, number>();
    for (const sp of map.spawns) {
      const k = this.nearest(sp.p[0], sp.p[1], sp.p[2]);
      if (k >= 0) votes.set(this.comp[k]!, (votes.get(this.comp[k]!) ?? 0) + 1);
    }
    const main = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
    const roam: number[] = [];
    for (let i = 0; i < n; i++) if (this.comp[i] === main) roam.push(i);
    this.roam = Int32Array.from(roam);

    this.g = new Float32Array(n);
    this.from = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.heap = new Int32Array(Math.max(16, eTo.length + 1));
    this.heapF = new Float32Array(this.heap.length);
    this.buildMs = performance.now() - t0;
  }

  /** The node in column (ix, iz) closest to height y within [y − down, y + up], or −1. */
  nodeNear(ix: number, iz: number, y: number, up: number, down: number): number {
    if (ix < 0 || iz < 0 || ix >= this.nx || iz >= this.nz) return -1;
    const c = iz * this.nx + ix;
    let best = -1, bestD = Infinity;
    for (let k = this.colStart[c]!, e = k + this.colCount[c]!; k < e; k++) {
      const dy = this.py[k]! - y;
      if (dy > up || dy < -down) continue;
      const d = Math.abs(dy);
      if (d < bestD) { bestD = d; best = k; }
    }
    return best;
  }

  /** Nearest node to a point (same column ± a few cells, preferring a floor at or just below the feet). */
  /** Grid column of a world position (may be outside the grid). */
  cellX(x: number): number {
    return Math.floor((x - this.x0) / CELL);
  }
  cellZ(z: number): number {
    return Math.floor((z - this.z0) / CELL);
  }

  nearest(x: number, y: number, z: number): number {
    const cx = Math.floor((x - this.x0) / CELL), cz = Math.floor((z - this.z0) / CELL);
    let best = -1, bestD = Infinity;
    for (let r = 0; r <= 4 && best < 0; r++) {
      for (let iz = cz - r; iz <= cz + r; iz++) {
        for (let ix = cx - r; ix <= cx + r; ix++) {
          if (Math.max(Math.abs(ix - cx), Math.abs(iz - cz)) !== r) continue;
          const k = this.nodeNear(ix, iz, y + 0.6, 0.6, 4);
          if (k < 0) continue;
          const d = Math.hypot(this.px[k]! - x, (this.py[k]! - y) * 2, this.pz[k]! - z);
          if (d < bestD) { bestD = d; best = k; }
        }
      }
    }
    return best;
  }

  /** The node under (x, z) closest to height y within [y − down, y + up], or −1 (world coordinates). */
  nodeAt(x: number, z: number, y: number, up = STEP_HEIGHT, down = STEP_HEIGHT): number {
    return this.nodeNear(Math.floor((x - this.x0) / CELL), Math.floor((z - this.z0) / CELL), y, up, down);
  }

  /** Is there floor at about height y under (x, z)? (Used to keep string-pulled legs off ledges.) */
  floorAt(x: number, z: number, y: number, tol = STEP_HEIGHT): boolean {
    const ix = Math.floor((x - this.x0) / CELL), iz = Math.floor((z - this.z0) / CELL);
    return this.nodeNear(ix, iz, y, tol, tol) >= 0;
  }

  randomRoamNode(rand: () => number = Math.random): number {
    return this.roam.length ? this.roam[Math.floor(rand() * this.roam.length)]! : -1;
  }

  /**
   * Weighted A* from node a to node b. Returns node indices (a first) or null. `maxExpand` bounds the work: paths on our maps
   * expand a few thousand nodes at most (well under a millisecond).
   */
  findPath(a: number, b: number, maxExpand = 40000): number[] | null {
    if (a < 0 || b < 0) return null;
    if (a === b) return [a];
    const gen = ++this.gen;
    const { px, py, pz, g, from, stamp, closed, heap, heapF, edgeStart, edgeTo, edgeCost } = this;
    const tx = px[b]!, ty = py[b]!, tz = pz[b]!;
    // Weighted A* (heuristic × 1.4): a few % longer paths at worst, far fewer nodes expanded (bots don't need optimal).
    const h = (i: number) => {
      const dx = px[i]! - tx, dy = (py[i]! - ty) * 0.5, dz = pz[i]! - tz;
      return Math.sqrt(dx * dx + dy * dy + dz * dz) * 1.4;
    };
    let size = 0;
    const push = (i: number, f: number) => {
      let k = size++;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (heapF[p]! <= f) break;
        heap[k] = heap[p]!; heapF[k] = heapF[p]!;
        k = p;
      }
      heap[k] = i; heapF[k] = f;
    };
    const pop = () => {
      const top = heap[0]!;
      const li = heap[--size]!, lf = heapF[size]!;
      let k = 0;
      for (;;) {
        let c = k * 2 + 1;
        if (c >= size) break;
        if (c + 1 < size && heapF[c + 1]! < heapF[c]!) c++;
        if (heapF[c]! >= lf) break;
        heap[k] = heap[c]!; heapF[k] = heapF[c]!;
        k = c;
      }
      heap[k] = li; heapF[k] = lf;
      return top;
    };
    g[a] = 0; stamp[a] = gen; from[a] = -1;
    push(a, h(a));
    let expanded = 0;
    while (size > 0) {
      const cur = pop();
      if (closed[cur] === gen) continue;
      closed[cur] = gen;
      if (cur === b) {
        const out: number[] = [];
        for (let k = b; k >= 0; k = from[k]!) out.push(k);
        return out.reverse();
      }
      if (++expanded > maxExpand) return null;
      const gc = g[cur]!;
      for (let e = edgeStart[cur]!; e < edgeStart[cur + 1]!; e++) {
        const nb = edgeTo[e]!;
        if (closed[nb] === gen) continue;
        const ng = gc + edgeCost[e]!;
        if (stamp[nb] !== gen || ng < g[nb]!) {
          stamp[nb] = gen; g[nb] = ng; from[nb] = cur;
          if (size < heap.length) push(nb, ng + h(nb));
        }
      }
    }
    return null;
  }

  /** How an edge a→b is travelled (NAV_WALK / JUMP / DROP). */
  howBetween(a: number, b: number): number {
    for (let e = this.edgeStart[a]!; e < this.edgeStart[a + 1]!; e++) if (this.edgeTo[e] === b) return this.edgeHow[e]!;
    return NAV_WALK;
  }

  /**
   * Turn a node path into a few waypoints: keep a straight leg going while it stays on flat-ish floor with nothing in
   * the way at knee and chest height. Jumps and drops always keep their own waypoint.
   */
  smooth(path: number[]): NavPoint[] {
    const { px, py, pz } = this;
    const out: NavPoint[] = [];
    let i = 0;
    const seg = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
    const clear = (a: number, b: number) => {
      const ay = py[a]!, by = py[b]!;
      if (Math.abs(ay - by) > 1.2) return false;
      const dx = px[b]! - px[a]!, dz = pz[b]! - pz[a]!;
      const len = Math.hypot(dx, dz);
      if (len < 1e-3) return true;
      for (const hgt of [0.55, 1.3]) {
        seg.origin.x = px[a]!; seg.origin.y = Math.max(ay, by) + hgt; seg.origin.z = pz[a]!;
        seg.dir.x = dx / len; seg.dir.y = 0; seg.dir.z = dz / len;
        // A capsule's width of clearance: test the centre line and both sides.
        for (const side of [0, CLEAR_R, -CLEAR_R]) {
          seg.origin.x = px[a]! - (dz / len) * side; seg.origin.z = pz[a]! + (dx / len) * side;
          if (this.world.castRay(seg, len, true, undefined, STATIC_FILTER)) return false;
        }
      }
      // Floor all along (no shortcuts over gaps or off ledges), height changing smoothly.
      const steps = Math.ceil(len / (CELL * 0.75));
      for (let s = 1; s < steps; s++) {
        const k = s / steps;
        if (!this.floorAt(px[a]! + dx * k, pz[a]! + dz * k, ay + (by - ay) * k)) return false;
      }
      return true;
    };
    out.push({ x: px[path[0]!]!, y: py[path[0]!]!, z: pz[path[0]!]!, how: NAV_WALK });
    while (i < path.length - 1) {
      let j = i + 1;
      // Never smooth across a jump / drop edge.
      if (this.howBetween(path[i]!, path[j]!) === NAV_WALK) {
        const limit = Math.min(path.length - 1, i + 40);
        for (let k = limit; k > i + 1; k--) {
          let walkOnly = true;
          for (let q = i; q < k && walkOnly; q++) if (this.howBetween(path[q]!, path[q + 1]!) !== NAV_WALK) walkOnly = false;
          if (walkOnly && clear(path[i]!, path[k]!)) { j = k; break; }
        }
      }
      const node = path[j]!;
      out.push({ x: px[node]!, y: py[node]!, z: pz[node]!, how: this.howBetween(path[j - 1]!, node) });
      i = j;
    }
    return out;
  }
}
