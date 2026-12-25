import * as THREE from 'three';
import { BONE, BONE_COUNT, characterLayout, type CharacterLayout } from './CharacterGeometry.ts';
import { handPoint, holdFor, type Hold } from './Character.ts';
import { solveLimb } from './Ik.ts';
import { skinGeometry } from './SkinGeometry.ts';
import { skinMaterial } from './SkinMaterial.ts';

/**
 * First-person arms (TRD-005 CH3): your own skin's arms holding the viewmodel weapon. One rigid-skinned mesh (both
 * skin layers, classic or slim) in the viewmodel camera's space; each frame the hands are put on the gun with
 * two-bone IK, so everything the viewmodel does to the gun (bob, sway, kick, reload dip, sprint, draw) carries the
 * hands with it. Grip points are shared with the third-person character (`handPoint`).
 *
 * Shoulders sit below and behind the camera, off screen. Blocky arms are short, so when a hand target is out of
 * reach the shoulder slides toward it along the same line (invisible: it's off screen) instead of the hand stopping
 * short of the gun.
 */

/** Arm size in first person (1 = the character's real arm, 22 cm thick: far too chunky next to a real-size gun). */
const ARM_SCALE = 0.5;
/**
 * Shoulder anchors in viewmodel-camera space (metres; camera looks down −Z): low and behind the camera, so the
 * forearms come forward into view from the bottom corners (right to the grip, left out to the handguard).
 */
const SHOULDER_R = new THREE.Vector3(0.24, -0.34, 0.22);
const SHOULDER_L = new THREE.Vector3(-0.26, -0.36, 0.12);
/** One hand full: the left arm when it comes in across you (a blade wiped on the sleeve), and how thick it is. */
const SHOULDER_ACROSS = new THREE.Vector3(-0.42, -0.34, -0.06);
const HELP_THICK = 0.8;
/** Both hands on a knife: the left fist from the right one (m, camera frame), round the end of the handle. */
const BOTH = new THREE.Vector3(-0.046, -0.044, 0.035);
/** The right one when the arm comes up from below (`rightUnder`): a pistol turned on its side isn't hidden behind it. */
export const SHOULDER_UNDER = new THREE.Vector3(-0.02, -0.75, -0.2);
/** How thick the forearm is when it lies across you (1 = as usual). */
const IN_LINE_THICK = 0.72;
/** Elbows point down and outward. */
const POLE_R = new THREE.Vector3(0.9, -1, 0.2);
const POLE_L = new THREE.Vector3(-0.9, -1, 0.2);
/** How far down the gun the fists sit (0 = centreline, 1 = bottom of the model). */
const FP_GRIP_DROP = 0.3;
const FP_SUPPORT_DROP = 0.05;
const FP_PISTOL_GRIP_DROP = 0.75;
const FP_PISTOL_SUPPORT_DROP = 1.3;
/**
 * Per-gun first-person hand tweaks where a model's grip sits differently (owner: Service and G-18 are right as they
 * are). grip = fraction from the back end, drop / supportDrop = how far down the model, supportX / supportZ = cupping
 * hand offset as fractions of the gun length.
 */
interface FpHands { grip?: number; drop?: number; supportDrop?: number; supportX?: number; supportZ?: number }
export const FP_GUN_HANDS: Record<string, FpHands> = {
  // Taller grip: the hand sat too low on it.
  handcannon: { grip: 0.226, drop: 0.57, supportDrop: 1.05 },
  // Revolver grip angles back behind the cylinder: the hand clipped the frame diagonally.
  sixer: { grip: 0.14, drop: 0.6, supportDrop: 1.15, supportZ: 0.02 },
  // Grip right at the back of a long slide.
  whisper: { grip: 0.18 },
  // Snipers: the tall scope lifts the model's centreline, so both hands sat high over the stock (owner: lower).
  longbow: { drop: 0.6, supportDrop: 0.75 },
  sparrow: { drop: 0.6, supportDrop: 0.75 },
  // Knives: the fist just behind the guard (tomahawk: low on the shaft).
  butterfly: { grip: 0.25, drop: 0 },
  combat: { grip: 0.2, drop: 0 },
  tanto: { grip: 0.17, drop: 0 },
  tomahawk: { grip: 0.28, drop: 0.1 },
};

/** Off-screen point (viewmodel-camera space) the left hand drops to when it leaves the gun. */
const LEFT_AWAY = new THREE.Vector3(-0.12, -0.42, -0.2);
const away = new THREE.Vector3();
const tmpInv = new THREE.Matrix4();
const shoulder = new THREE.Vector3();
const behindPt = new THREE.Vector3();
const downV = new THREE.Vector3();
const target = new THREE.Vector3();
const anchor = new THREE.Vector3();
const pole = new THREE.Vector3();
const dir = new THREE.Vector3();

export class FirstPersonArms {
  readonly mesh: THREE.SkinnedMesh;
  private layout: CharacterLayout;
  private bones: THREE.Bone[] = [];
  private material: THREE.MeshLambertMaterial;
  private hold: Hold | null = null;
  private box = new THREE.Box3();
  private tex: THREE.Texture | null = null;
  /** Hidden with the viewmodel (sniper scope overlay); survives a weapon model finishing loading meanwhile. */
  private hidden = false;
  private weaponId = '';
  private oneHand = false;
  /** Live-tunable per-gun hand table (dev / scripted checks). */
  readonly gunHands = FP_GUN_HANDS;

  constructor(tex: THREE.Texture, slim = false) {
    this.layout = characterLayout(slim, true);
    this.material = skinMaterial({ map: tex });
    this.tex = tex;
    this.mesh = new THREE.SkinnedMesh(skinGeometry(tex, slim, true), this.material);
    this.mesh.frustumCulled = false; // bones move the arms far from the bind-pose bounds
    this.mesh.scale.setScalar(ARM_SCALE);
    this.mesh.visible = false;
    this.buildSkeleton();
  }

  private buildSkeleton() {
    const { bonePos, parent } = this.layout;
    for (let i = 0; i < BONE_COUNT; i++) {
      const b = new THREE.Bone();
      b.position.copy(bonePos[i]!);
      this.bones.push(b);
      if (parent[i]! >= 0) this.bones[parent[i]!]!.add(b);
    }
    this.mesh.add(this.bones[0]!);
    const scale = this.mesh.scale.x;
    this.mesh.scale.setScalar(1);
    this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new THREE.Skeleton(this.bones));
    this.mesh.scale.setScalar(scale);
    // Arms hang off the body bone; put its frame at the mesh origin so shoulder positions are plain mesh-local points.
    this.bones[BONE.pelvis]!.position.set(0, 0, 0);
  }

  /** Your skin and arm width. */
  setSkin(tex: THREE.Texture, slim: boolean) {
    if (tex === this.tex && slim === this.layout.slim) return;
    this.tex = tex;
    this.material.map = tex;
    if (slim !== this.layout.slim) {
      this.mesh.remove(this.bones[0]!);
      this.bones = [];
      this.layout = characterLayout(slim, true);
      this.buildSkeleton();
    }
    this.mesh.geometry = skinGeometry(tex, slim, true);
  }

  /** The weapon in hand (catalog id + class) and its model bounds, or null for nothing. */
  setWeapon(id: string | null, kind: string, box: THREE.Box3 | null) {
    this.hold = id && box ? holdFor(id, kind) : null;
    this.weaponId = id ?? '';
    if (box) this.box.copy(box);
    this.mesh.visible = !this.hidden && this.hold !== null;
    // One-handed (knife): the left arm is hidden by collapsing its bones.
    this.oneHand = this.hold?.support === null;
    this.bones[BONE.armLU]!.scale.setScalar(this.oneHand ? 0 : 1);
    this.bones[BONE.armRU]!.scale.setScalar(1);
    this.inLine = 0;
  }

  setHidden(hidden: boolean) {
    this.hidden = hidden;
    this.mesh.visible = !hidden && this.hold !== null;
  }

  /**
   * Per-frame hand animation (CH5), set by the viewmodel before update():
   *  leftAt / rightAt  gun-local point for that hand instead of its usual place (the bolt, the slide), or null
   *  leftAway          0..1 blend of the left hand toward LEFT_AWAY (off screen)
   */
  readonly leftAt = new THREE.Vector3();
  readonly rightAt = new THREE.Vector3();
  useLeftAt = false;
  useRightAt = false;
  leftAway = 0;
  /** 0..1: the right arm from below. */
  rightUnder = 0;
  /** One-handed: how much the right forearm lies in one line with what it holds, and rolls with it (0..1). */
  inLine = 0;
  /** One-handed: the left hand, how much of it is on the end of the handle (0..1), or where else it is (m, from off the screen). */
  both = 0;
  readonly leftFree = new THREE.Vector3();
  /** How far the middle of the handle is above where the fist holds it (m): the arm lines up with that. */
  handleUp = 0;

  /** The usual hand points on the current gun (gun-local), for the viewmodel's animations to start from. */
  gripPoint(out: THREE.Vector3): THREE.Vector3 {
    const h = this.hold;
    if (!h) return out.set(0, 0, 0);
    // Pistols: low on the grip, so the fist doesn't swallow the frame / slide (owner).
    const t = FP_GUN_HANDS[this.weaponId];
    return handPoint(this.box, t?.grip ?? h.grip, t?.drop ?? (h.support === h.grip ? FP_PISTOL_GRIP_DROP : FP_GRIP_DROP), out);
  }
  supportPoint(out: THREE.Vector3): THREE.Vector3 {
    const h = this.hold;
    if (!h || h.support === null) return out.set(0, 0, 0);
    if (h.support === h.grip) {
      // Cupping hand under and slightly behind the shooting hand (it poked through some pistols' frames).
      const len = this.box.max.z - this.box.min.z;
      const t = FP_GUN_HANDS[this.weaponId];
      handPoint(this.box, t?.grip ?? h.grip, t?.supportDrop ?? FP_PISTOL_SUPPORT_DROP, out);
      out.x -= (t?.supportX ?? 0.1) * len;
      out.z += (t?.supportZ ?? 0.04) * len;
      return out;
    }
    const tl = FP_GUN_HANDS[this.weaponId];
    handPoint(this.box, h.support, tl?.supportDrop ?? FP_SUPPORT_DROP, out);
    out.x = this.box.min.x * 0.6;
    return out;
  }
  get gunBox(): THREE.Box3 {
    return this.box;
  }
  get holdInfo(): Hold | null {
    return this.hold;
  }

  /** Put the hands on the gun. Call after the viewmodel has posed the gun for this frame. */
  update(gun: THREE.Object3D) {
    const h = this.hold;
    if (!h || !this.mesh.visible) return;
    gun.updateWorldMatrix(true, false);
    this.mesh.updateWorldMatrix(true, false);
    tmpInv.copy(this.mesh.matrixWorld).invert();
    const cam = this.mesh.parent!; // the viewmodel camera

    // In first person the fists wrap the gun (a hand under it would be below the screen): right fist around the
    // lower receiver, left fist around the handguard, a little to its left side.
    if (this.useRightAt) target.copy(this.rightAt);
    else this.gripPoint(target);
    target.y += this.handleUp * this.inLine;
    target.applyMatrix4(gun.matrixWorld).applyMatrix4(tmpInv);
    {
      anchor.copy(SHOULDER_R).lerp(SHOULDER_UNDER, this.rightUnder);
      const k = this.inLine, bend = 0.92 + 0.079 * k;
      const thick = 1 - (1 - IN_LINE_THICK) * k; // (across you it's close to the eye)
      this.bones[BONE.armRU]!.scale.set(thick, 1, thick);
      if (k > 0) {
        // Straight on from the handle, whatever way the knife points.
        const back = downV.set(0, 0, 1).transformDirection(gun.matrixWorld).transformDirection(tmpInv);
        behindPt.copy(target).addScaledVector(back, this.layout.arm.upper + this.layout.arm.grip);
        anchor.applyMatrix4(cam.matrixWorld).applyMatrix4(tmpInv).lerp(behindPt, k);
        this.reachArm(BONE.armRU, anchor, target, pole.lerpVectors(POLE_R, this.gunDown(gun), k), cam, true, bend);
      } else this.reachArm(BONE.armRU, anchor, target, POLE_R, cam);
    }

    if (this.oneHand) {
      const here = this.both > 0.001 || this.leftFree.lengthSq() > 1e-6;
      this.bones[BONE.armLU]!.scale.set(here ? HELP_THICK : 0, here ? 1 : 0, here ? HELP_THICK : 0);
      if (!here) return;
      const view = (cam as THREE.Camera).matrixWorldInverse;
      this.gripPoint(target).applyMatrix4(gun.matrixWorld).applyMatrix4(view).add(BOTH).applyMatrix4(cam.matrixWorld).applyMatrix4(tmpInv);
      target.lerp(away.copy(LEFT_AWAY).add(this.leftFree).applyMatrix4(cam.matrixWorld).applyMatrix4(tmpInv), 1 - this.both);
      this.reachArm(BONE.armLU, anchor.copy(SHOULDER_ACROSS).lerp(SHOULDER_L, this.both), target, POLE_L, cam);
      return;
    }
    if (this.useLeftAt) target.copy(this.leftAt);
    else this.supportPoint(target);
    target.applyMatrix4(gun.matrixWorld).applyMatrix4(tmpInv);
    if (this.leftAway > 0) target.lerp(away.copy(LEFT_AWAY).applyMatrix4(cam.matrixWorld).applyMatrix4(tmpInv), this.leftAway);
    this.reachArm(BONE.armLU, SHOULDER_L, target, POLE_L, cam);
  }

  /** Where the left fist is, as the camera sees it. */
  leftFist(out: THREE.Vector3): THREE.Vector3 {
    const lower = this.bones[BONE.armLL]!;
    lower.updateWorldMatrix(true, false);
    return out.set(0, -this.layout.arm.grip, 0).applyMatrix4(lower.matrixWorld).applyMatrix4((this.mesh.parent as THREE.Camera).matrixWorldInverse);
  }

  /** The weapon's own down (gun-local −y) in mesh space. */
  private gunDown(gun: THREE.Object3D): THREE.Vector3 {
    return downV.set(0, -1, 0).transformDirection(gun.matrixWorld).transformDirection(tmpInv);
  }

  private reachArm(upper: number, anchor: THREE.Vector3, hand: THREE.Vector3, pole: THREE.Vector3, cam: THREE.Object3D, meshLocal = false, bend = meshLocal ? 0.999 : 0.92) {
    const a = this.layout.arm;
    // Keep a slight bend in the elbow.
    const reach = (a.upper + a.grip) * bend;
    if (meshLocal) shoulder.copy(anchor);
    else shoulder.copy(anchor).applyMatrix4(cam.matrixWorld).applyMatrix4(tmpInv);
    dir.subVectors(hand, shoulder);
    const d = dir.length();
    if (d > reach) shoulder.addScaledVector(dir, (d - reach) / d);
    const up = this.bones[upper]!;
    up.position.copy(shoulder);
    solveLimb(shoulder, hand, pole, a.upper, a.grip, up, this.bones[upper + 1]!);
  }
}
