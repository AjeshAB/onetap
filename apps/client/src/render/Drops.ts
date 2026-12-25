import * as THREE from 'three';
import { CASES } from './GunParts.ts';

/**
 * What flies out of the gun in your hands: spent cases (docs/design/WEAPONS.md → Guns in your hands).
 * They live in the viewmodel's own scene for the half second you can see them. Everything is there from the start,
 * hidden, so nothing is built when the first one falls (render/Warm.ts).
 */
const SPENT = 36;
const GRAVITY = 6.5, CASE_LIFE = 0.6;
type P3 = readonly [number, number, number];

export class Drops {
  readonly root = new THREE.Group();
  private spent: { p: THREE.Vector3; r: THREE.Euler; s: THREE.Vector3; v: THREE.Vector3; w: THREE.Vector3; t: number }[] = [];
  private cases: THREE.InstancedMesh;
  private nextCase = 0;
  private mat = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private none = new THREE.Vector3(0, 0, 0);
  private color = new THREE.Color();

  constructor() {
    this.cases = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), SPENT);
    this.cases.frustumCulled = false;
    for (let i = 0; i < SPENT; i++) {
      this.cases.setColorAt(i, this.color.setHex(CASES.rifle.color));
      this.cases.setMatrixAt(i, this.mat.makeScale(0, 0, 0));
      this.spent.push({ p: new THREE.Vector3(), r: new THREE.Euler(), s: new THREE.Vector3(), v: new THREE.Vector3(), w: new THREE.Vector3(), t: 99 });
    }
    this.cases.count = 0;
    this.root.add(this.cases);
  }

  /** A spent case out of `gun` at `at` (gun space): thrown right and up, `force` times as hard. */
  spentCase(kind: keyof typeof CASES, gun: THREE.Object3D, at: P3, force = 1) {
    const c = CASES[kind], i = this.nextCase++ % SPENT, d = this.spent[i]!, r = Math.random;
    gun.updateWorldMatrix(true, false);
    d.p.set(...at).applyMatrix4(gun.matrixWorld);
    d.r.setFromQuaternion(this.q.setFromRotationMatrix(gun.matrixWorld));
    d.v.set(0.9 + r() * 0.45, 0.7 + r() * 0.45, 0.1 + r() * 0.3).multiplyScalar(force);
    d.w.set(8 + r() * 14, (r() - 0.5) * 18, (r() - 0.5) * 22);
    d.s.set(c.wide, c.wide, c.len);
    d.t = 0;
    this.cases.setColorAt(i, this.color.setHex(c.color));
    this.cases.instanceColor!.needsUpdate = true;
  }

  clear() {
    for (const d of this.spent) d.t = 99;
    this.update(0);
  }

  update(dt: number) {
    let live = 0;
    for (let i = 0; i < SPENT; i++) {
      const d = this.spent[i]!;
      const was = d.t <= CASE_LIFE;
      d.t += dt;
      const on = d.t <= CASE_LIFE;
      if (!on && !was) continue;
      if (on) live = i + 1;
      d.v.y -= GRAVITY * dt;
      d.p.addScaledVector(d.v, dt);
      d.r.x += d.w.x * dt;
      d.r.y += d.w.y * dt;
      d.r.z += d.w.z * dt;
      this.cases.setMatrixAt(i, this.mat.compose(d.p, this.q.setFromEuler(d.r), on ? d.s : this.none));
      this.cases.instanceMatrix.needsUpdate = true;
    }
    this.cases.count = live;
  }
}
