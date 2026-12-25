import * as THREE from 'three';

/**
 * Two-bone IK for rigid box limbs (arms, legs). Works in the frame of the limb's parent bone:
 * `joint` = shoulder / hip position, `target` = where the hand grip / sole should go, `pole` = which way the elbow /
 * knee points. Writes the upper bone's quaternion (relative to the parent) and the lower bone's bend.
 * In the bind pose limbs hang along −Y, so a limb "points" along its −Y axis.
 */
const dir = new THREE.Vector3();
const side = new THREE.Vector3();
const elbow = new THREE.Vector3();
const toEnd = new THREE.Vector3();
const X = new THREE.Vector3();
const Y = new THREE.Vector3();
const Z = new THREE.Vector3();
const m = new THREE.Matrix4();

export function solveLimb(
  joint: THREE.Vector3,
  target: THREE.Vector3,
  pole: THREE.Vector3,
  upperLen: number,
  lowerLen: number,
  upper: THREE.Bone,
  lower: THREE.Bone,
) {
  dir.subVectors(target, joint);
  let d = dir.length();
  if (d < 1e-5) dir.set(0, -1, 0), (d = 1e-5);
  dir.divideScalar(d);
  d = Math.min(Math.max(d, Math.abs(upperLen - lowerLen) + 1e-4), upperLen + lowerLen - 1e-4);

  // Bend direction: the pole's part perpendicular to the limb.
  side.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (side.lengthSq() < 1e-8) side.set(0, 0, -1).addScaledVector(dir, -dir.z);
  side.normalize();

  const cosA = (upperLen * upperLen + d * d - lowerLen * lowerLen) / (2 * upperLen * d);
  const a = Math.acos(Math.min(1, Math.max(-1, cosA)));
  elbow.copy(joint).addScaledVector(dir, Math.cos(a) * upperLen).addScaledVector(side, Math.sin(a) * upperLen);

  // Upper bone basis: Y runs from the elbow back up to the joint, X is the hinge axis.
  Y.subVectors(joint, elbow).normalize();
  X.crossVectors(dir, side).normalize();
  Z.crossVectors(X, Y);
  m.makeBasis(X, Y, Z);
  upper.quaternion.setFromRotationMatrix(m);

  // Lower bone: a hinge about X, from hanging (−Y) to pointing at the target.
  toEnd.subVectors(target, elbow).normalize();
  const ly = toEnd.dot(Y), lz = toEnd.dot(Z);
  lower.quaternion.setFromAxisAngle(XAXIS, Math.atan2(-lz, -ly));
}
const XAXIS = new THREE.Vector3(1, 0, 0);
