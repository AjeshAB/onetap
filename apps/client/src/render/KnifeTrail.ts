import * as THREE from 'three';

/**
 * The streak a fast blade leaves behind: a ribbon between two points on it over the last few hundredths of a second,
 * brighter the faster it went. One additive draw, and only while something is bright enough to see. It lives in the
 * viewmodel from the start, hidden, so its shader is built with everything else (Warm.ts).
 */
const SAMPLES = 32;
/** How long the streak lasts (s), and the blade speeds (m/s) where it starts to show and is at its brightest. */
const LIFE = 0.075, SLOW = 1.1, FAST = 5;
/** Its colour at full strength: cold steel, never a neon. */
const TINT = [0.36, 0.39, 0.45] as const;

export class KnifeTrail {
  readonly mesh: THREE.Mesh;
  private pos = new Float32Array(SAMPLES * 6);
  private col = new Float32Array(SAMPLES * 6);
  /** Newest first: tip x y z, middle x y z, brightness, age. */
  private hist = new Float32Array(SAMPLES * 8);
  private n = 0;

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i + 1 < SAMPLES; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  clear() {
    this.n = 0;
    this.mesh.visible = false;
  }

  /** Where the blade is `dt` seconds after the last call; `strength` = the move's own (0 = none). */
  push(tip: THREE.Vector3, mid: THREE.Vector3, dt: number, strength: number) {
    const h = this.hist;
    let speed = 0;
    if (this.n > 0) speed = Math.hypot(tip.x - h[0]!, tip.y - h[1]!, tip.z - h[2]!) / dt;
    h.copyWithin(8, 0, (SAMPLES - 1) * 8);
    this.n = Math.min(SAMPLES, this.n + 1);
    for (let i = 1; i < this.n; i++) h[i * 8 + 7]! += dt;
    tip.toArray(h, 0);
    mid.toArray(h, 3);
    h[6] = Math.min(1, Math.max(0, (speed - SLOW) / (FAST - SLOW))) * strength;
    h[7] = 0;
  }

  /** Once a frame, after its pushes. */
  draw() {
    const h = this.hist;
    let top = 0;
    for (let i = 0; i < SAMPLES; i++) {
      const at = Math.min(i, this.n - 1) * 8;
      const k = i < this.n ? h[at + 6]! * Math.max(0, 1 - h[at + 7]! / LIFE) ** 1.6 : 0;
      if (k > top) top = k;
      for (let j = 0; j < 6; j++) this.pos[i * 6 + j] = at < 0 ? 0 : h[at + j]!;
      this.col[i * 6] = k * TINT[0];
      this.col[i * 6 + 1] = k * TINT[1];
      this.col[i * 6 + 2] = k * TINT[2]; // (the middle of the blade stays black: nothing added there)
    }
    this.mesh.visible = top > 0.004;
    if (!this.mesh.visible) return;
    this.mesh.geometry.attributes.position!.needsUpdate = true;
    this.mesh.geometry.attributes.color!.needsUpdate = true;
  }
}
