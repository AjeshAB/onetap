import * as THREE from 'three';
import { nearestWrist, type Channel, type Key, type Move } from './HandMoves.ts';

/**
 * Sword cuts written as poses instead of angles: where the fist is, where the blade points and where its edge looks. The
 * blade goes the shortest way round from one to the next, so between two keys marked 'cut' it stays in one plane with
 * the edge in front, the way a sword cuts. All of it becomes an ordinary Move (HandMoves.ts) once, when the game loads.
 */
export type V3 = readonly [number, number, number];
/** The fist, away from where it rests (m, camera frame: x right, y up, z towards you). It glides through its keys. */
export type Fist = readonly [time: number, x: number, y: number, z: number];
/**
 * Where the blade points and where its edge looks: 'cut' = wherever this cut goes, `over` = turned that much further about
 * its own length (rad). No direction: as it rests.
 */
export type Blade = readonly [time: number, dir?: V3, edge?: V3 | 'cut', over?: number];

/** How a knife is held at rest: the blade along `dir`, its flat towards `face` (camera frame). */
export interface Held { dir: V3; face: V3 }

const v3 = (v: V3) => new THREE.Vector3(...v).normalize();
export function knifeTurn(m: Held, out = new THREE.Quaternion()): THREE.Quaternion {
  const z = v3(m.dir).negate(), x = v3(m.face);
  x.addScaledVector(z, -x.dot(z)).normalize();
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z));
}
function turnTo(dir: V3, edge: THREE.Vector3): THREE.Quaternion {
  const z = v3(dir).negate(), y = edge.clone().negate();
  y.addScaledVector(z, -y.dot(z)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z));
}

/** Samples a second, and how much corners are rounded off (s). */
const HZ = 120, ROUND = 0.012;

/** Between two keys: from `a` to `b` leaving at speed `va` and arriving at `vb` (per second). */
function glide(a: number, b: number, va: number, vb: number, t: number, len: number): number {
  const k = t / len, k2 = k * k, k3 = k2 * k;
  return a * (2 * k3 - 3 * k2 + 1) + b * (3 * k2 - 2 * k3) + (va * (k3 - 2 * k2 + k) + vb * (k3 - k2)) * len;
}
/** The speed through a key between two stretches: none where it turns back, never so much that it overshoots. */
const through = (s0: number, s1: number) => (s0 * s1 <= 0 ? 0 : (2 * s0 * s1) / (s0 + s1));

export function swing(rest: Held, len: number, fist: readonly Fist[], blade: readonly Blade[], extra: Omit<Move, 'len'> = {}): Move {
  const n = Math.round(len * HZ), restQ = knifeTurn(rest);
  // The blade's keys as turns. A run of 'cut's is one plane: from the first direction to the last.
  const turns = blade.map(([, dir, edge, over = 0], i) => {
    if (!dir) return restQ.clone();
    const rolled = new THREE.Quaternion().setFromAxisAngle(v3(dir), over);
    if (edge !== 'cut') return turnTo(dir, v3(edge!)).premultiply(rolled);
    let a = i, b = i;
    while (blade[a - 1]?.[2] === 'cut') a--;
    while (blade[b + 1]?.[2] === 'cut') b++;
    const across = new THREE.Vector3().crossVectors(v3(blade[a]![1]!), v3(blade[b]![1]!));
    return turnTo(dir, across.cross(v3(dir))).premultiply(rolled);
  });
  const axis: THREE.Vector3[] = [], speed: number[] = [];
  for (let i = 0; i + 1 < turns.length; i++) {
    const a = turns[i]!, b = turns[i + 1]!;
    if (a.dot(b) < 0) b.set(-b.x, -b.y, -b.z, -b.w);
    const d = b.clone().multiply(a.clone().invert());
    axis.push(new THREE.Vector3(d.x, d.y, d.z).normalize());
    speed.push(a.angleTo(b) / (blade[i + 1]![0] - blade[i]![0]));
  }
  const key = (i: number) => (i <= 0 || i >= turns.length - 1 ? 0 : through(speed[i - 1]!, speed[i]!) * Math.max(0, axis[i - 1]!.dot(axis[i]!)));
  const raw: THREE.Quaternion[] = [];
  for (let s = 0, i = 0; s <= n; s++) {
    const t = s / HZ;
    while (i + 2 < blade.length && t >= blade[i + 1]![0]) i++;
    const t0 = blade[i]![0], span = blade[i + 1]![0] - t0, all = speed[i]! * span;
    const u = t <= t0 ? 0 : t >= t0 + span ? 1 : all < 1e-5 ? 0 : glide(0, all, key(i), key(i + 1), t - t0, span) / all;
    raw.push(turns[i]!.clone().slerp(turns[i + 1]!, u));
  }
  // Corners rounded off, then as the wrist's three angles, each going on from the last.
  const out: Partial<Record<Channel, Key[]>> = {}, reach = Math.ceil(ROUND * 3 * HZ), inv = restQ.clone().invert();
  const q = new THREE.Quaternion(), m = new THREE.Quaternion(), e = new THREE.Euler(), was = [0, 0, 0];
  const add = (c: Channel, t: number, v: number) => void (out[c] ??= []).push([t, v, 'l']);
  for (let s = 0; s <= n; s++) {
    m.set(0, 0, 0, 0);
    for (let j = -reach; j <= reach; j++) {
      const r = raw[Math.min(n, Math.max(0, s + j))]!, w = Math.exp(-0.5 * (j / HZ / ROUND) ** 2) * (r.dot(raw[s]!) < 0 ? -1 : 1);
      m.set(m.x + r.x * w, m.y + r.y * w, m.z + r.z * w, m.w + r.w * w);
    }
    e.setFromQuaternion(q.copy(m).normalize().multiply(inv), 'ZYX');
    const now = [e.x, e.y, e.z];
    nearestWrist(now, 0, was[0]!, was[1]!, was[2]!);
    (['rx', 'ry', 'rz'] as const).forEach((c, k) => add(c, s / HZ, (was[k] = now[k]!)));
  }
  (['x', 'y', 'z'] as const).forEach((c, k) => {
    const at = (i: number) => fist[i]![k + 1]!, slope = (i: number) => (at(i + 1) - at(i)) / (fist[i + 1]![0] - fist[i]![0]);
    const v = (i: number) => (i <= 0 || i >= fist.length - 1 ? 0 : through(slope(i - 1), slope(i)));
    for (let s = 0, i = 0; s <= n; s++) {
      const t = s / HZ;
      while (i + 2 < fist.length && t >= fist[i + 1]![0]) i++;
      const t0 = fist[i]![0], span = fist[i + 1]![0] - t0;
      add(c, t, t <= t0 ? at(i) : t >= t0 + span ? at(i + 1) : glide(at(i), at(i + 1), v(i), v(i + 1), t - t0, span));
    }
  });
  return { len, ...extra, ...out };
}
