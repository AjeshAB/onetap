import * as THREE from 'three';
import type { Block, MapDef } from '@blockops/shared';
import { blockQuat } from '@blockops/shared';
import { propGeometry } from '../render/MapBuilder.ts';

/**
 * What a map looks like where a bullet lands. Bullets meet colliders, and what's drawn there often stands a little in front:
 * Saffron's paving, Afterhours' panels, crates and barrels in a box about their size.
 * A hole put on the collider is inside or behind those, and you never see it. So: a short ray against the blocks and models
 * themselves (not the merged meshes: those have 100k triangles).
 */
interface Box { b: Block; q: THREE.Quaternion | null; back: THREE.Quaternion | null; r: number }
interface Model { inv: THREE.Matrix4; q: THREE.Quaternion; at: THREE.Vector3; r: number; tris: ArrayLike<number> }

export class Seen {
  private boxes: Box[] = [];
  private models: Model[] = [];
  /** What `find` found: how far along, straight out of the face, and the block (null: a model). */
  t = 0;
  readonly n = new THREE.Vector3();
  block: Block | null = null;
  private o = new THREE.Vector3();
  private d = new THREE.Vector3();
  private mid = new THREE.Vector3();

  constructor(map: MapDef) {
    for (const b of map.blocks) {
      if (b.hidden) continue;
      const r = b.r ? blockQuat(b) : null;
      const q = r && new THREE.Quaternion(r.x, r.y, r.z, r.w);
      this.boxes.push({ b, q, back: q && q.clone().invert(), r: Math.hypot(...b.s) / 2 });
    }
    const up = new THREE.Vector3(0, 1, 0);
    for (const p of map.props ?? []) {
      // (Loaded with the map, long before anybody shoots.)
      propGeometry(p.model).then((g) => {
        const s = p.scale ?? 1, q = new THREE.Quaternion().setFromAxisAngle(up, THREE.MathUtils.degToRad(p.yaw ?? 0));
        const m = new THREE.Matrix4().compose(new THREE.Vector3(...p.p), q, new THREE.Vector3(s, s, s));
        if (!g.boundingSphere) g.computeBoundingSphere();
        this.models.push({ inv: m.clone().invert(), q, at: g.boundingSphere!.center.clone().applyMatrix4(m), r: g.boundingSphere!.radius * s, tris: g.getAttribute('position').array });
      }, () => {}); // (a model that didn't load isn't drawn either)
    }
  }

  /** The first face you'd see from `from` along `dir` (unit), at most `far` m on. */
  find(from: THREE.Vector3, dir: THREE.Vector3, far: number): boolean {
    this.t = far;
    let found = false;
    const mid = this.mid.copy(from).addScaledVector(dir, far / 2), near = far / 2;
    for (const x of this.boxes) {
      const p = x.b.p, dx = p[0] - mid.x, dy = p[1] - mid.y, dz = p[2] - mid.z, r = x.r + near;
      if (dx * dx + dy * dy + dz * dz < r * r && this.box(x, from, dir)) found = true;
    }
    for (const m of this.models) {
      const r = m.r + near;
      if (m.at.distanceToSquared(mid) < r * r && this.model(m, from, dir)) found = true;
    }
    return found;
  }

  private box(x: Box, from: THREE.Vector3, dir: THREE.Vector3): boolean {
    const { b } = x, o = this.o.set(from.x - b.p[0], from.y - b.p[1], from.z - b.p[2]), d = this.d.copy(dir);
    if (x.back) { o.applyQuaternion(x.back); d.applyQuaternion(x.back); }
    let t0 = -Infinity, t1 = Infinity, face = 0;
    for (let a = 0; a < 3; a++) {
      const oa = o.getComponent(a), da = d.getComponent(a), h = b.s[a]! / 2;
      if (Math.abs(da) < 1e-9) { if (Math.abs(oa) > h) return false; continue; }
      const k = da > 0 ? 1 : -1, enter = (-k * h - oa) / da;
      if (enter > t0) { t0 = enter; face = a * 2 + (k > 0 ? 1 : 0); } // (LM_FACES order: +X −X +Y −Y +Z −Z)
      t1 = Math.min(t1, (k * h - oa) / da);
    }
    if (t0 > t1 || t0 < 0 || t0 >= this.t || ((b.buried ?? 0) >> face) & 1) return false; // (a buried face isn't drawn)
    this.t = t0;
    this.block = b;
    this.n.set(0, 0, 0).setComponent(face >> 1, face & 1 ? -1 : 1);
    if (x.q) this.n.applyQuaternion(x.q);
    return true;
  }

  private model(m: Model, from: THREE.Vector3, dir: THREE.Vector3): boolean {
    const o = this.o.copy(from).applyMatrix4(m.inv), e = m.inv.elements, v = m.tris;
    // (Not made a unit again: this way `t` stays in the world's metres.)
    const dx = e[0]! * dir.x + e[4]! * dir.y + e[8]! * dir.z, dy = e[1]! * dir.x + e[5]! * dir.y + e[9]! * dir.z, dz = e[2]! * dir.x + e[6]! * dir.y + e[10]! * dir.z;
    let found = false;
    for (let i = 0; i < v.length; i += 9) {
      const ax = v[i]!, ay = v[i + 1]!, az = v[i + 2]!;
      const ux = v[i + 3]! - ax, uy = v[i + 4]! - ay, uz = v[i + 5]! - az, wx = v[i + 6]! - ax, wy = v[i + 7]! - ay, wz = v[i + 8]! - az;
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const det = -(dx * nx + dy * ny + dz * nz);
      if (det <= 0) continue; // seen from behind: not drawn
      const px = o.x - ax, py = o.y - ay, pz = o.z - az, t = (px * nx + py * ny + pz * nz) / det;
      if (t < 0 || t >= this.t) continue;
      const cx = py * dz - pz * dy, cy = pz * dx - px * dz, cz = px * dy - py * dx;
      const a = (wx * cx + wy * cy + wz * cz) / det, c = -(ux * cx + uy * cy + uz * cz) / det;
      if (a < 0 || c < 0 || a + c > 1) continue;
      this.t = t;
      this.block = null;
      this.n.set(nx, ny, nz);
      found = true;
    }
    if (found) this.n.normalize().applyQuaternion(m.q);
    return found;
  }
}
