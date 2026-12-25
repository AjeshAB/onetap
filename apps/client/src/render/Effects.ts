import * as THREE from 'three';
import type { HitSurface } from '../game/Physics.ts';
import { underWater, waterCross } from './Water.ts';

/**
 * Pooled, instanced combat effects — fixed draw-call cost no matter how much you shoot:
 *  - tracers: 1 InstancedMesh of chunky square "bullet blocks" that fly muzzle → hit point
 *    (purely visual — damage is still instant hitscan, so aim feel is unchanged)
 *  - bullet holes: 1 InstancedMesh ring buffer (oldest gets reused)
 *  - chips and dust: 1 InstancedMesh of small cubes (blocky particles): what a bullet knocks out of a wall or somebody,
 *    and smoke off a hot barrel
 *  - sparks: glowing slivers, in the tracers' mesh
 */
const MAX_TRACERS = 32;
/** Visual bullet speed (m/s). Slow enough to see, fast enough to feel snappy. */
const TRACER_SPEED = 420;
/** Bullet block length and square thickness (m). */
const TRACER_LEN = 3.2;
const TRACER_THICK = 0.055;
const MAX_DECALS = 128;
const MAX_PUFFS = 192;
const MAX_SPARKS = 72;

interface Tracer { start: THREE.Vector3; dir: THREE.Vector3; dist: number; travelled: number; own: boolean; faint: boolean }
const TRACER_COLOR = new THREE.Color(0xffc93c);
/** Suppressed (owner: very slightly fainter, ~15% dimmer and thinner). */
const FAINT = 0.85, TRACER_FAINT_COLOR = TRACER_COLOR.clone().multiplyScalar(FAINT);
/** A chip or a cube of dust: `long` = a sliver (wood), `grow` = dust and smoke swell before they're gone, `fall` (m/s²), `drag` (1/s). */
interface Puff { pos: THREE.Vector3; vel: THREE.Vector3; q: THREE.Quaternion; age: number; life: number; size: number; long: number; grow: number; fall: number; drag: number }
interface Spark { pos: THREE.Vector3; vel: THREE.Vector3; age: number; life: number }
const SPARK_HOT = new THREE.Color(0xfff0b8), SPARK_COLD = new THREE.Color(0xc2541a);
/**
 * What comes off a surface when a bullet hits it: chips, dust, sparks. In the block's own colour where it has one
 * (TINTS), else in these.
 */
interface Look { chips: readonly number[]; dust?: number; sparks?: number; long?: number; n?: number }
/** Chips off a block of one colour: a darker, a plain and an in-between one. Its dust is a bit paler. */
const TINTS = [0.66, 1, 0.82] as const, DUST = new THREE.Color(0xffffff);
const STONE: Look = { chips: [0xb7b2a6, 0x8d887e, 0xa39e92], dust: 0xbfbab0 };
const SAND: Look = { chips: [0xb89a62, 0xa08450], dust: 0xc4a874, n: 3 };
const WOOD: Look = { chips: [0x9a6d42, 0x6d4929, 0xb58a5a], long: 3.2, dust: 0x8f7458 };
const EARTH: Look = { chips: [0x3a3128, 0x2c251e, 0x4a3d30], n: 7 };
const LOOKS: Record<HitSurface, Look> = {
  concrete: STONE, stone: STONE, tile: STONE, plaster: { chips: [0xd2c9b4, 0xb5ab95], dust: 0xd0c8b6 }, flat: STONE,
  brick: { chips: [0x8c4c37, 0x6e3a2a, 0xa8674e], dust: 0xa98270 },
  metal: { chips: [0x3c3f44, 0x6a6e73], sparks: 9, n: 2 }, glow: { chips: [0xdfe3e6, 0x9aa0a6], sparks: 4 }, glass: { chips: [0xdfe9ee, 0xb9c8d0], n: 8 },
  wood: WOOD, crate: WOOD, sand: SAND, grass: EARTH,
};
/** Smoke off a barrel. */
const SMOKE = [0x8b8d90, 0x787a7e] as const;
interface Gib { pos: THREE.Vector3; vel: THREE.Vector3; rot: THREE.Euler; spin: THREE.Vector3; life: number; size: number; floor: number }
const MAX_GIBS = 480; // everyone bursting at the end of a match (finale) without recycling live cubes
const GIB_LIFE = 1.8;

export class Effects {
  readonly group = new THREE.Group();
  private tracers: THREE.InstancedMesh;
  private tracerData: Tracer[] = [];
  private decals: THREE.InstancedMesh;
  private decalIdx = 0;
  /** There are any. */
  private holes = false;
  private puffs: THREE.InstancedMesh;
  private puffData: Puff[] = [];
  private puffCursor = 0;
  private sparkData: Spark[] = [];
  private sparkCursor = 0;
  /** Anything of them on screen last frame (nothing moving: nothing to send to the graphics card). */
  private puffsLive = false;
  /** Where you look from (Game's camera): cubes that fly right at it get small instead of filling the screen. */
  eye = new THREE.Vector3(0, -1e3, 0);
  private tracersLive = false;
  private gibs: THREE.InstancedMesh;
  private gibData: Gib[] = [];
  private gibCursor = 0;
  private col = new THREE.Color();
  private e = new THREE.Euler();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private q2 = new THREE.Quaternion();
  private at = new THREE.Vector3();
  private up = new THREE.Vector3(0, 0, 1);
  private back = new THREE.Vector3(0, 0, -1);

  constructor() {
    this.tracers = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5), // spans local +Z from the bullet head
      new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), // colour per instance (tracers / sparks)
      MAX_TRACERS + MAX_SPARKS,
    );
    const holeTex = makeHoleTexture();
    this.decals = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.11, 0.11),
      // A hole darkens the wall it's in, whatever light that's in. (It had a dark colour of its own, which on a trench wall at
      // night was twenty times brighter than the wall.)
      new THREE.MeshBasicMaterial({
        map: holeTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: false, toneMapped: false,
        blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      }),
      MAX_DECALS,
    );
    this.puffs = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), MAX_PUFFS);
    this.puffs.setColorAt(0, new THREE.Color(0xffffff));
    for (let i = 0; i < MAX_PUFFS; i++) this.puffData.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), q: new THREE.Quaternion(), age: 1, life: 0, size: 0, long: 1, grow: 0, fall: 0, drag: 0 });
    for (let i = 0; i < MAX_SPARKS; i++) this.sparkData.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), age: 1, life: 0 });
    // Death "cube burst" in the player's colour (per-instance colours, one draw call).
    this.gibs = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), MAX_GIBS);
    this.gibs.castShadow = true;
    this.gibs.setColorAt(0, new THREE.Color(0xffffff));
    // Per-instance tracer colours exist from the start, so the first tracer doesn't recompile the shader.
    for (let i = 0; i < this.tracers.count; i++) this.tracers.setColorAt(i, TRACER_COLOR);
    for (const im of [this.tracers, this.decals, this.puffs, this.gibs]) {
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < im.count; i++) im.setMatrixAt(i, this.zero);
      this.group.add(im);
    }
  }

  /** Another map, or a new match on this one: nothing left of the last one (bullet holes, cuts, whatever still flies). */
  clear() {
    for (let i = 0; i < MAX_DECALS; i++) this.decals.setMatrixAt(i, this.zero);
    this.decals.instanceMatrix.needsUpdate = true;
    this.decalIdx = 0;
    this.holes = false;
    this.tracerData.length = 0;
    this.ownFresh = false;
    this.gibData.length = 0;
    for (const p of this.puffData) p.age = p.life;
    for (const p of this.sparkData) p.age = p.life;
  }

  /** A bullet tracer from the muzzle to the hit point; `own`: the gun on screen (anchor), `faint`: a suppressed shot. */
  tracer(start: THREE.Vector3, end: THREE.Vector3, own = false, faint = false) {
    waterCross(start.x, start.y, start.z, end.x, end.y, end.z); // (every bullet passes here: rings where it goes into water)
    if (this.tracerData.length >= MAX_TRACERS) this.tracerData.shift();
    const dir = new THREE.Vector3().subVectors(end, start);
    const dist = dir.length();
    if (dist < 0.05) return;
    dir.divideScalar(dist);
    this.tracerData.push({ start: start.clone(), dir, dist, travelled: 0, own, faint });
    if (own) this.ownFresh = true;
  }
  /** Bullets of your own gun are waiting to be drawn for the first time: `anchor` them. */
  ownFresh = false;
  /** They leave from `from`: the muzzle as it's drawn, now that the gun has moved. */
  anchor(from: THREE.Vector3) {
    if (!this.ownFresh) return;
    this.ownFresh = false;
    for (const t of this.tracerData) {
      if (!t.own || t.travelled > 0) continue;
      const end = this.v.copy(t.start).addScaledVector(t.dir, t.dist);
      t.start.copy(from);
      t.dist = t.dir.subVectors(end, from).length();
      t.dir.divideScalar(t.dist || 1);
    }
  }

  /** A cube out of the pool, `v` = how fast each way (m/s). Whoever asks sets the rest. */
  private puff(at: THREE.Vector3, vx: number, vy: number, vz: number, size: number, life: number, color: number): Puff {
    const i = this.puffCursor, p = this.puffData[i]!;
    this.puffCursor = (i + 1) % MAX_PUFFS;
    p.pos.copy(at);
    p.vel.set(vx, vy, vz);
    p.q.setFromEuler(this.e.set(Math.random() * 3, Math.random() * 3, Math.random() * 3));
    p.age = 0;
    p.life = life;
    p.size = size;
    p.long = 1;
    p.grow = 0;
    p.fall = 12;
    p.drag = 2;
    this.puffs.setColorAt(i, this.col.setHex(color));
    this.puffs.instanceColor!.needsUpdate = true;
    return p;
  }

  /** Something flying off at `n` (unit), spread by `wide`. */
  private spray(at: THREE.Vector3, n: THREE.Vector3, speed: number, wide: number, size: number, life: number, color: number): Puff {
    const w = speed * wide;
    return this.puff(at, n.x * speed + (Math.random() - 0.5) * w, n.y * speed + (Math.random() - 0.3) * w, n.z * speed + (Math.random() - 0.5) * w, size, life, color);
  }

  /**
   * A bullet hits something: what comes off it (by `surface` in the block's colour `tint`, or cubes of one colour), and a
   * hole stuck to it. `hole` = false for things that move or die: a hole would be left floating. `power`: the big
   * rifle more.
   */
  impact(point: THREE.Vector3, normal: THREE.Vector3, what: HitSurface | number | undefined = 'flat', hole = true, power = 1, tint?: number) {
    if (underWater(point.x, point.y, point.z)) return; // no dust down there: the splash was at the surface
    if (hole) this.bulletHole(point, normal);
    const at = this.at.copy(point).addScaledVector(normal, 0.03);
    if (typeof what === 'number') {
      for (let i = 0; i < 5; i++) this.spray(at, normal, 1.5 + Math.random() * 2, 1.2, 0.04 + Math.random() * 0.04, 0.35 + Math.random() * 0.2, what);
      return;
    }
    const look = LOOKS[what ?? 'flat'] ?? STONE, n = Math.max(2, Math.round((look.n ?? 6) * power)), far = 0.75 + 0.25 * power;
    // Chips: out fast, then the air has them and they drop.
    for (let i = 0; i < n; i++) {
      const p = this.spray(at, normal, (2.5 + Math.random() * 5) * far, 1.1, 0.02 + Math.random() * 0.036, 0.4 + Math.random() * 0.35, look.chips[i % look.chips.length]!);
      if (tint !== undefined) this.paint(this.col.setHex(tint).multiplyScalar(TINTS[i % 3]!));
      p.long = look.long ?? 1;
      p.drag = 3.5;
    }
    // Dust: a puff that jumps out of the wall in the first few frames, hangs, and is gone.
    if (look.dust !== undefined)
      for (let i = 0, d = power < 0.8 ? 2 : power > 1.5 ? 6 : 4; i < d; i++) {
        const p = this.spray(at, normal, (1.2 + i * 1.1) * far, 1.3, (0.05 + Math.random() * 0.045) * (0.6 + 0.4 * power), 0.26 + Math.random() * 0.22, look.dust);
        if (tint !== undefined) this.paint(this.col.setHex(tint).lerp(DUST, 0.12));
        p.grow = 1.1;
        p.fall = -0.4;
        p.drag = 9;
      }
    if (look.sparks) this.sparks(at, normal, Math.max(2, Math.round(look.sparks * power)));
  }
  /** Another colour for the cube just asked for. */
  private paint(c: THREE.Color) {
    this.puffs.setColorAt((this.puffCursor + MAX_PUFFS - 1) % MAX_PUFFS, c);
  }

  /** Glowing slivers off steel, off to where `n` points. */
  sparks(at: THREE.Vector3, n: THREE.Vector3, count: number) {
    for (let i = 0; i < count; i++) {
      const p = this.sparkData[this.sparkCursor]!, v = 3 + Math.random() * 6;
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
      p.pos.copy(at);
      p.vel.set(n.x * v + (Math.random() - 0.5) * 7, n.y * v + (Math.random() - 0.3) * 6, n.z * v + (Math.random() - 0.5) * 7);
      p.age = 0;
      p.life = 0.12 + Math.random() * 0.2;
    }
  }

  /** Somebody's hit: cubes of their own colours off the far side and back at you, and a few dark red ones. */
  bodyHit(point: THREE.Vector3, dir: THREE.Vector3, palette: readonly number[], head: boolean, power = 1) {
    if (underWater(point.x, point.y, point.z)) return;
    const n = Math.round((head ? 9 : 6) * power);
    for (let i = 0; i < n; i++) {
      const through = i % 3 !== 0, k = through ? 1 : -0.7;
      const color = i % 3 === 1 ? 0x7c1d18 : palette[head ? 0 : i % 2 ? 1 : 4] ?? 0x8a8a8a;
      this.spray(point, this.at.copy(dir).multiplyScalar(k), 1.6 + Math.random() * 2.6, 1.3, 0.03 + Math.random() * 0.04, 0.35 + Math.random() * 0.3, color);
    }
  }

  /** A blade across a wall: chips, sparks off steel, and the cut it leaves (`cut`: false on wire). `lean` = which way the cut runs (rad). */
  slash(point: THREE.Vector3, normal: THREE.Vector3, what: HitSurface | undefined, lean: number, tint?: number, cut = true) {
    this.impact(point, normal, what, false, 0.5, tint);
    if (what === 'metal') this.sparks(point, normal, 5);
    if (cut) this.decal(point, normal, lean, 0.16, 2.6 + Math.random() * 0.8);
  }

  /** Smoke off a hot barrel: a cube or two, drifting up. */
  smoke(at: THREE.Vector3, n: number, size = 0.022) {
    for (let i = 0; i < n; i++) {
      const p = this.puff(at, (Math.random() - 0.5) * 0.25, 0.25 + Math.random() * 0.3, (Math.random() - 0.5) * 0.25, size * (0.7 + Math.random() * 0.6), 0.45 + Math.random() * 0.4, SMOKE[i % 2]!);
      p.grow = 1.4;
      p.fall = -0.5;
      p.drag = 1.5;
    }
  }

  private bulletHole(point: THREE.Vector3, normal: THREE.Vector3) {
    const sc = 0.8 + Math.random() * 0.5;
    this.decal(point, normal, 0, sc, sc);
  }
  private decal(point: THREE.Vector3, normal: THREE.Vector3, lean: number, wide: number, tall: number) {
    this.q.setFromUnitVectors(this.up, normal);
    if (lean) this.q.multiply(this.q2.setFromAxisAngle(this.up, lean));
    this.v.copy(point).addScaledVector(normal, 0.003);
    this.s.set(wide, tall, 1);
    this.m.compose(this.v, this.q, this.s);
    this.decals.setMatrixAt(this.decalIdx, this.m);
    this.decalIdx = (this.decalIdx + 1) % MAX_DECALS;
    this.holes = true;
    this.decals.instanceMatrix.needsUpdate = true;
  }

  /**
   * A player bursts into cubes: one colour (plus a few skin/dark cubes), or a skin palette
   * ([head, body, armR, armL, legR, legL] averages, see skinPalette) weighted by how much of the body each part is.
   */
  /**
   * Death burst in the player's skin colours. `power` > 1 = more cubes, flung harder (end-of-match finale). `push` (m/s):
   * the way the bullet went; `head`: it was the head that burst, so the top of them goes furthest.
   */
  cubeBurst(at: THREE.Vector3, color: number | readonly number[], power = 1, push?: THREE.Vector3, head = false) {
    const c = new THREE.Color();
    const n = Math.round(46 * power), v = 0.6 + 0.4 * power;
    for (let i = 0; i < n; i++) {
      const slot = this.gibCursor;
      this.gibCursor = (this.gibCursor + 1) % MAX_GIBS;
      const h = Math.random() * 1.7;
      const gib: Gib = {
        pos: new THREE.Vector3(at.x + (Math.random() - 0.5) * 0.5, at.y + h, at.z + (Math.random() - 0.5) * 0.5),
        vel: new THREE.Vector3((Math.random() - 0.5) * 6 * v, (2 + Math.random() * 5) * v, (Math.random() - 0.5) * 6 * v),
        rot: new THREE.Euler(Math.random() * 3, Math.random() * 3, 0),
        spin: new THREE.Vector3((Math.random() - 0.5) * 12 * v, (Math.random() - 0.5) * 12 * v, 0),
        life: GIB_LIFE * (0.75 + Math.random() * 0.35) * (power > 1 ? 1.4 : 1),
        size: (0.09 + Math.random() * 0.12) * (power > 1 ? 1.15 : 1),
        floor: at.y,
      };
      if (push) {
        const k = (0.35 + Math.random() * 0.9) * (head ? (h > 1.2 ? 1.9 : 0.6) : h > 0.5 && h < 1.4 ? 1.25 : 0.7);
        gib.vel.x = gib.vel.x * 0.6 + push.x * k;
        gib.vel.y += push.y * k + (head && h > 1.2 ? 1.5 : 0);
        gib.vel.z = gib.vel.z * 0.6 + push.z * k;
      }
      this.gibData[slot] = gib;
      const r = Math.random();
      if (typeof color === 'number') c.setHex(r < 0.7 ? color : r < 0.85 ? 0xf1c27d : 0x2f3542);
      else c.setHex(color[r < 0.15 ? 0 : r < 0.45 ? 1 : r < 0.55 ? 2 : r < 0.65 ? 3 : r < 0.82 ? 4 : 5] ?? 0xcccccc);
      this.gibs.setColorAt(slot, c);
    }
    if (this.gibs.instanceColor) this.gibs.instanceColor.needsUpdate = true;
  }

  /** There were gibs last time: without any nothing is worked out, sent or drawn. */
  private about = true;

  update(dt: number) {
    this.decals.visible = this.holes;
    const gibs = this.gibData.some((g) => g && g.life > 0);
    if (gibs || this.about) this.flyGibs(dt);
    this.gibs.visible = gibs;
    this.about = gibs;
    this.flyTracers(dt);
    this.flyPuffs(dt);
  }

  /** Gibs: gravity, bounce on the floor they spawned on, spin, shrink out. */
  private flyGibs(dt: number) {
    for (let i = 0; i < MAX_GIBS; i++) {
      const g = this.gibData[i];
      if (!g || g.life <= 0) {
        if (g) this.gibData[i] = undefined as unknown as Gib;
        this.gibs.setMatrixAt(i, this.zero);
        continue;
      }
      g.life -= dt;
      g.vel.y -= 14 * dt;
      g.pos.addScaledVector(g.vel, dt);
      const half = g.size / 2;
      if (g.pos.y < g.floor + half) {
        g.pos.y = g.floor + half;
        g.vel.y = Math.abs(g.vel.y) * 0.35;
        g.vel.x *= 0.7;
        g.vel.z *= 0.7;
        g.spin.multiplyScalar(0.6);
      }
      g.rot.x += g.spin.x * dt;
      g.rot.y += g.spin.y * dt;
      const sz = g.size * Math.min(1, g.life / 0.4);
      this.s.set(sz, sz, sz);
      this.q.setFromEuler(g.rot);
      this.m.compose(g.pos, this.q, this.s);
      this.gibs.setMatrixAt(i, this.m);
    }
    this.gibs.instanceMatrix.needsUpdate = true;
  }

  /**
   * Tracers: advance the head; the block's tail is clipped at the muzzle and it
   * disappears once the whole block has reached the hit point.
   */
  private flyTracers(dt: number) {
    let live = this.tracerData.length > 0;
    if (live) {
      for (const t of this.tracerData) t.travelled += TRACER_SPEED * dt;
      this.tracerData = this.tracerData.filter((t) => t.travelled - TRACER_LEN < t.dist);
    }
    for (let i = 0; i < MAX_SPARKS; i++) {
      const p = this.sparkData[i]!, slot = MAX_TRACERS + i;
      if (p.age >= p.life) {
        if (this.tracersLive) this.tracers.setMatrixAt(slot, this.zero);
        continue;
      }
      live = true;
      p.age += dt;
      p.vel.y -= 14 * dt;
      p.pos.addScaledVector(p.vel, dt);
      const v = p.vel.length(), k = Math.min(1, p.age / p.life);
      this.q.setFromUnitVectors(this.back, this.v.copy(p.vel).divideScalar(v || 1));
      // Thin wherever they are: as thick as a couple of pixels, never a beam across the screen from the wall at your nose.
      const d = p.pos.distanceTo(this.eye), thick = Math.min(0.02, d * 0.0055) * (1 - k * 0.6);
      this.s.set(thick, thick, Math.min(0.2, 0.02 + v * 0.016, d * 0.09) * (1 - k * 0.5));
      this.m.compose(p.pos, this.q, this.s);
      this.tracers.setMatrixAt(slot, this.m);
      this.tracers.setColorAt(slot, this.col.copy(SPARK_HOT).lerp(SPARK_COLD, k));
    }
    if (live || this.tracersLive) this.drawTracers();
    this.tracersLive = this.tracers.visible = live;
  }

  /** Chips, dust, smoke. */
  private flyPuffs(dt: number) {
    let live = false;
    for (let i = 0; i < MAX_PUFFS; i++) {
      const p = this.puffData[i]!;
      if (p.age >= p.life) {
        if (this.puffsLive) this.puffs.setMatrixAt(i, this.zero);
        continue;
      }
      live = true;
      p.age += dt;
      p.vel.y -= p.fall * dt;
      p.vel.multiplyScalar(Math.max(0, 1 - dt * p.drag));
      p.pos.addScaledVector(p.vel, dt);
      const left = Math.max(0, p.life - p.age), near = Math.min(1, Math.max(0, (p.pos.distanceTo(this.eye) - 0.3) * 1.4));
      const sz = p.size * (1 + p.grow * Math.min(1, p.age * 5)) * Math.min(1, left * 5) * near;
      this.s.set(sz, sz, sz * p.long);
      this.m.compose(p.pos, p.q, this.s);
      this.puffs.setMatrixAt(i, this.m);
    }
    if (live || this.puffsLive) this.puffs.instanceMatrix.needsUpdate = true;
    this.puffsLive = this.puffs.visible = live;
  }

  private drawTracers() {
    for (let i = 0; i < MAX_TRACERS; i++) {
      const t = this.tracerData[i];
      if (!t) {
        this.tracers.setMatrixAt(i, this.zero);
        continue;
      }
      const head = Math.min(t.travelled, t.dist);
      const tail = Math.max(0, t.travelled - TRACER_LEN);
      const len = head - tail;
      if (len <= 0.01) {
        this.tracers.setMatrixAt(i, this.zero);
        continue;
      }
      this.v.copy(t.start).addScaledVector(t.dir, head);
      // Map local -Z onto the travel direction, so the box (local +Z) trails behind the head.
      this.q.setFromUnitVectors(this.back, t.dir);
      const thick = t.faint ? TRACER_THICK * FAINT : TRACER_THICK;
      this.s.set(thick, thick, len);
      this.m.compose(this.v, this.q, this.s);
      this.tracers.setMatrixAt(i, this.m);
      this.tracers.setColorAt(i, t.faint ? TRACER_FAINT_COLOR : TRACER_COLOR);
    }
    this.tracers.instanceMatrix.needsUpdate = true;
    if (this.tracers.instanceColor) this.tracers.instanceColor.needsUpdate = true;
  }
}

function makeHoleTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const ctx = c.getContext('2d')!;
  // Blocky bullet hole: dark square core with a lighter chipped ring. How much of the wall's light is left (white = all).
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 16, 16);
  ctx.fillStyle = 'rgb(136,134,132)';
  ctx.fillRect(3, 3, 10, 10);
  ctx.fillStyle = 'rgb(26,24,23)';
  ctx.fillRect(5, 5, 6, 6);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
