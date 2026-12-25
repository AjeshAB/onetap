import * as THREE from 'three';
import { WEAPONS, type GunDef } from '@blockops/shared';
import { WEAPON_MATERIAL, loadWeaponModel } from './WeaponModels.ts';
import { lensStandIns, scopeLensMaterial, setLensActive } from './ScopeLens.ts';
import { BARE, Fittings, type Fitted } from './Fittings.ts';
import type { WeaponVisual } from '../game/WeaponCatalog.ts';
import { FirstPersonArms } from './character/FirstPersonArms.ts';
import { Drops } from './Drops.ts';
import { GUN_MOVES, type GunMoves } from './GunMoves.ts';
import { GunRig, gunParts, handModel } from './GunParts.ts';
import { CH, MovePlayer, type CueKind, type Move } from './HandMoves.ts';
import { KNIFE_MOVES, type Moveset } from './KnifeMoves.ts';
import { KNIFE_MATERIAL, KnifeBlood } from './KnifeBlood.ts';
import { KnifeTrail } from './KnifeTrail.ts';
import { MuzzleFlash } from './MuzzleFlash.ts';
import { knifeRig, type KnifeRig } from './Knives.ts';
import { knifeTurn } from './SwingPath.ts';
import { defaultSkinTexture } from './character/DefaultSkins.ts';

/**
 * First-person weapon, rendered in its own scene + camera after the world pass
 * (depth cleared in between) so it never clips into walls and keeps a fixed FOV.
 * Shows any catalog weapon (Quaternius models via setWeapon); a box stand-in shows until the first loads.
 * Your own skin's arms hold it (FirstPersonArms, TRD-005 CH3).
 */
/** Keep swinging within this long (s) and the next slash of the set follows; later it starts over. */
const COMBO_TIME = 0.9;
/** The blade is posed this often (Hz) for its trail, whatever the frame rate; never more than TRAIL_STEPS a frame. */
const TRAIL_RATE = 360, TRAIL_STEPS = 12;
const X_AXIS = new THREE.Vector3(1, 0, 0), Z_AXIS = new THREE.Vector3(0, 0, 1);
const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/** Metres from one footstep to the next: Game's footstep sounds, and the arms and the bob here, go by it. */
export const STEP = 2.3;
/** The clean part of a wiped blade starts this far left of the middle of the fist (m): always hidden by the arm. */
const BACK_OF_HAND = 0.03;
/** A blade that landed stands still for this long (s). */
const STICK = 0.055;
/** One hand full: from here on it's a run, and all of one (m/s; you walk at 6.25 and sprint at 8.45). */
const RUN_FROM = 6.4, RUN_ALL = 8.2;
/** How quickly the hand gets there and back (rad/s: it takes about 4 / RUN_W seconds), and out of it into a swing. */
const RUN_W = 13, RUN_CUT = 11.5;
/** Your steps in it: how far it goes sideways, up and ahead (m), and the wrist's turn and tilt (rad). */
const SWAY = { side: 0.018, hop: 0.014, ahead: 0.012, yaw: 0.09, roll: 0.06 };
/**
 * The weight of what's in your one hand: it trails behind how you move (m per m/s: sideways, up, ahead) on a spring
 * (`w` rad/s, damping `z`), and a landing and each footfall push it down (m/s).
 */
const WEIGHT = { side: 0.003, up: 0.0045, ahead: 0.0025, w: 14, z: 0.5, land: 0.11, step: 0.07 };
/** How much of a muzzle flash's light falls on the gun and your arms. */
const FLASH_LIGHT = 1.5;
/** How far a gun spun round the finger swings out to the side of the hand, half way round (m). */
const FINGER = 0.075;
/** A slide or a handle is all the way back for this long after a shot (s): at least one frame of it. */
const SLIDE_HOLD = 0.026;
/** Anything without moves of its own. */
const KICK: GunMoves['kick'] = { back: 0.045, up: 0.06, roll: 0.02, w: 28 };

/**
 * A kick. The shot's first frame shows none of it (the bullet leaves a barrel that points where it goes), the next one
 * all of it, then it goes home and a touch past. Exact, whatever the frame rate.
 */
class Spring {
  at = 0;
  private v = 0;
  private fresh = false;
  /** The kick that comes with the next frame. */
  private next = 0;
  constructor(private w = 28, private z = 0.62) {}
  hit(w = this.w) {
    this.w = w;
    this.next = Math.max(0, this.at) * 0.35 + 1;
    this.at = this.v = 0;
    this.fresh = true;
  }
  step(dt: number) {
    if (dt === 0) return;
    if (this.fresh) {
      this.fresh = false;
      return;
    }
    if (this.next > 0) {
      this.at = this.next;
      this.next = 0;
      return;
    }
    const { w, z, at: x, v } = this, zw = z * w, wd = w * Math.sqrt(1 - z * z);
    const e = Math.exp(-zw * dt), c = Math.cos(wd * dt), s = Math.sin(wd * dt);
    this.at = e * (x * c + ((v + zw * x) / wd) * s);
    this.v = e * (v * c - ((zw * v + w * w * x) / wd) * s);
  }
  reset() {
    this.at = this.v = this.next = 0;
    this.fresh = false;
  }
}

export class Viewmodel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(55, 1, 0.01, 10);
  private root = new THREE.Group();
  private gun = new THREE.Group();
  /** What's in the hand: the model and everything on it. The hands hold `gun`; a flip or a toss moves this in them. */
  private body = new THREE.Group();
  private fill: THREE.HemisphereLight;
  private key: THREE.DirectionalLight;
  private glow = new THREE.DirectionalLight(0xffb45e, 0);
  private flash = new MuzzleFlash();
  /** The stride: half a turn a step, a foot landing at every multiple of π (nudged there by `stepFix`). */
  private bobT = 0;
  private stepFix = 0;
  /** How much of the stride shows: gone in the air, less when you slow down. */
  private gait = 0;
  /** One-handed: how much of the run shows (0..1), the hand (from the hip) and the wrist in it, and what the stride does to the wrist. */
  private runK = 0;
  private runV = 0;
  private runAt = new THREE.Vector3();
  private runQ = new THREE.Quaternion();
  private runR = new THREE.Vector3();
  /** How far the hand trails behind you, and how fast that changes (camera space). */
  private lag = new THREE.Vector3();
  private lagV = new THREE.Vector3();
  private sway = new THREE.Vector2();
  private tilt = 0;
  private land = 0;
  private sprint = 0;

  private hip = new THREE.Vector3(0.16, -0.17, -0.42);
  private adsPos = new THREE.Vector3(0, -0.062, -0.26);
  private placeholder = new THREE.Group();
  private model: THREE.Object3D | null = null;
  private draw = 0;
  private loadToken = 0;
  private clock = 0;
  /** The gun's own moves and moving parts (GunMoves.ts, GunParts.ts). */
  /** A gun is on its way in. */
  loading = false;
  private gm: GunMoves | null = null;
  private parts: GunRig | null = null;
  /**
   * What the hands are doing with it: nothing, bringing it up, showing it off (both: any shot or aiming ends
   * them), or working it after a shot. `showK` = 1 while it's anything; `settling` = it's on its way out.
   */
  private doing: '' | 'draw' | 'show' | 'cycle' = '';
  private showK = 0;
  private settling = false;
  /** Seconds since the last shot, and the slide or handle right now. */
  private shotT = 99;
  private actNow = 0;
  private recoil = new Spring();
  private recoilRoll = 0;
  private recoilYaw = 0;
  private drops = new Drops();
  /** The move being played (GunMoves.ts, KnifeMoves.ts). */
  private hand = new MovePlayer();
  private moves: Moveset | null = null;
  private rig: KnifeRig | null = null;
  private trail = new KnifeTrail();
  readonly blood = new KnifeBlood();
  /** A knife killed someone: the blood is on it once this strike has landed. */
  private bloody = false;
  private shone = false;
  /** The next slash of the set, and how long since the last one. */
  private combo = 0;
  private sinceSwing = 99;
  /** 0..1: how much of the sprint pose a move pushes aside. */
  private busy = 0;
  /** How the hand is turned at rest, and the grip point (gun-local). */
  private restQ = new THREE.Quaternion();
  private grip = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private eul = new THREE.Euler();
  private tmpC = new THREE.Vector3();
  /** Sounds the moves make (Game → Sfx): on which weapon, what, landing in how many seconds. */
  onCue: (weapon: string, kind: CueKind, gain: number, within: number) => void = () => {};
  /** A move was cut short: the sounds it had coming aren't. */
  onHush: () => void = () => {};
  private lastOpts: Parameters<Viewmodel['update']>[1] | null = null;
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  /** Your arms (skin set by the game from your locker choice / team outfit). */
  readonly arms = new FirstPersonArms(defaultSkinTexture('swat'));
  constructor(sunDir: THREE.Vector3) {
    this.hand.onHush = () => this.onHush();
    this.hand.onCue = (kind, gain, within) => {
      if (kind === 'cases') this.spill();
      this.onCue(this.visual?.id ?? '', kind, gain, within);
    };
    const dark = new THREE.MeshLambertMaterial({ color: 0x2b2f36 });
    const mid = new THREE.MeshLambertMaterial({ color: 0x4a515c });
    const accent = new THREE.MeshLambertMaterial({ color: 0xf0c24b });
    const wood = new THREE.MeshLambertMaterial({ color: 0x8a5a33 });
    const part = (mat: THREE.Material, s: [number, number, number], p: [number, number, number]) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(...s), mat);
      m.position.set(...p);
      this.placeholder.add(m);
      return m;
    };
    part(mid, [0.07, 0.09, 0.42], [0, 0, 0]); // receiver
    part(dark, [0.035, 0.035, 0.36], [0, 0.015, -0.36]); // barrel
    part(dark, [0.06, 0.05, 0.08], [0, 0.01, -0.56]); // muzzle brake
    part(wood, [0.06, 0.07, 0.2], [0, -0.02, -0.25]); // handguard
    part(dark, [0.05, 0.16, 0.07], [0, -0.11, 0.05]).rotation.x = -0.25; // grip
    part(mid, [0.045, 0.15, 0.08], [0, -0.1, -0.1]).rotation.x = 0.15; // magazine
    part(wood, [0.06, 0.1, 0.22], [0, -0.03, 0.29]); // stock
    part(dark, [0.03, 0.04, 0.1], [0, 0.065, -0.02]); // sight base
    part(accent, [0.012, 0.02, 0.012], [0, 0.086, -0.02]); // front dot (sight)
    part(accent, [0.072, 0.012, 0.06], [0, 0.04, 0.12]); // stripe

    this.flash.position.set(0, 0.015, -0.64);
    this.body.add(this.flash);
    this.gun.add(this.body);

    this.placeholder.scale.setScalar(0.72);
    this.body.add(this.placeholder);
    this.root.add(this.gun, this.trail.mesh);
    this.root.position.copy(this.hip);
    this.camera.add(this.root);
    this.camera.add(this.arms.mesh);
    // (The knives' shader is built with everything else: this one never shows.)
    const knife = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.01), KNIFE_MATERIAL);
    knife.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(72), 3));
    knife.visible = false;
    this.scene.add(this.camera, ...lensStandIns(), this.drops.root, knife);

    this.fill = new THREE.HemisphereLight(0xcfe6ff, 0x5a4a3a, 1.6);
    this.scene.add(this.fill);
    this.key = new THREE.DirectionalLight(0xfff1d6, 1.6);
    this.key.position.copy(sunDir).multiplyScalar(5);
    this.scene.add(this.key);
    // The flash of your own shots, on the gun and your arms: always there, dark between shots (a light that comes and
    // goes would mean new shaders in the middle of a fight).
    this.glow.position.set(-0.2, 0.35, -1);
    this.scene.add(this.glow);
    // (A sight's housing has a layer of its own: lit all the same.)
    for (const light of [this.fill, this.key, this.glow]) light.layers.enableAll();
  }

  /**
   * Light on the gun, as colours that already include brightness (white = the usual daylight).
   * The game sets this from the map's time of day plus any lamps near the player.
   */
  setLight(sky: THREE.Color, ground: THREE.Color, key: THREE.Color) {
    this.fill.color.copy(sky);
    this.fill.groundColor.copy(ground);
    this.key.color.copy(key);
  }

  /**
   * Show a catalog weapon: swap the mesh, put the muzzle flash on its barrel tip and
   * derive hip/ADS poses from the measured model (front sight / scope height).
   */
  async setWeapon(v: WeaponVisual, parts: Readonly<Fitted> = BARE) {
    const token = ++this.loadToken;
    this.want = parts;
    this.loading = true;
    try {
      // Scoped snipers: glass split off so the eyepiece can be a zoomed lens while aiming in (sniperLens below).
      const scoped = v.kind === 'sniper' && !!v.scope;
      const wm = await handModel(v);
      if (token !== this.loadToken) return; // a newer switch won
      this.loading = false;
      if (this.model) this.body.remove(this.model);
      this.body.remove(this.placeholder);
      // A gun comes in pieces (the slide, the bolt); everything else is one mesh.
      const cut = gunParts(v.id, wm);
      this.parts = cut && new GunRig(cut);
      this.rig = v.kind === 'knife' ? knifeRig(v.id, v.length, KNIFE_MATERIAL) : null;
      this.model = this.parts?.root ?? this.rig?.root ?? new THREE.Mesh(wm.geometry, WEAPON_MATERIAL);
      this.body.add(this.model);
      this.eyepiece = scoped && this.addSniperLens(wm, v.scope!.zoom);
      this.draw = 1;
      this.visual = v;
      this.arms.setWeapon(v.id, v.kind, wm.box);
      const def = WEAPONS[v.id];
      const gun = def?.kind === 'gun' ? def : null;
      this.gm = gun ? (GUN_MOVES[v.id] ?? null) : null;
      this.gunDef = gun;
      this.stopMove();
      this.shotT = 99;
      this.recoil.reset();

      this.muzzle.copy(wm.muzzle);
      this.flash.fit(v.id);

      const L = wm.length;
      this.gun.rotation.set(0, 0, 0);
      this.body.position.set(0, 0, 0);
      this.body.rotation.set(0, 0, 0);
      this.hand.reset();
      this.restQ.identity();
      this.moves = null;
      this.bloody = false;
      this.trail.clear();
      switch (v.kind) {
        case 'pistol':
          // Held out at arm's length, like a real pistol (owner: pistols read too big up close).
          this.hip.set(0.13, -0.1 - wm.sightY, -0.48);
          // Lower than the sight line so the grip leaves the screen (no arms yet → no floating pistol).
          this.adsPos.set(0, -wm.sightY - 0.032, -0.44);
          break;
        case 'knife':
          this.moves = KNIFE_MOVES[v.id] ?? KNIFE_MOVES.butterfly!;
          this.hip.set(...this.moves.hip);
          this.adsPos.copy(this.hip);
          knifeTurn(this.moves, this.restQ);
          this.blood.hold(v.id);
          this.combo = 0;
          this.playKnife(this.moves.draw, 0);
          break;
        default: {
          // Scope tube centre ≈ just under the top of the model; the overlay takes over when fully aimed.
          const scopeY = wm.box.max.y - 0.022;
          this.hip.set(0.13, -0.12 - scopeY, -L * 0.5 + 0.02);
          this.adsPos.set(0, -scopeY, -L * 0.5 + 0.04);
          break;
        }
      }
      this.gun.position.set(0, 0, 0);
      this.arms.gripPoint(this.grip);
      if (this.gm) this.start('draw', this.gm.draw, 0);
      // Per-weapon nudges from the catalog.
      if (v.pose?.hip) this.hip.add(new THREE.Vector3(...v.pose.hip));
      if (v.pose?.ads) this.adsPos.add(new THREE.Vector3(...v.pose.ads));
      if (this.moves) this.setRun();
      this.ironAds.copy(this.adsPos);
      this.fit();
      this.refit();
    } catch (err) {
      if (token === this.loadToken) this.loading = false;
      console.warn('[viewmodel] model failed to load', v.file, err);
    }
  }

  private visual: WeaponVisual | null = null;
  /** What should be on the gun, and what is (Fittings.ts). */
  private want: Readonly<Fitted> = BARE;
  private fittings = new Fittings(true, () => this.refit());
  /** The bare gun: where its barrel ends, where it's held to aim, and whether it has a scope to look through. */
  private muzzle = new THREE.Vector3();
  private ironAds = new THREE.Vector3();
  private eyepiece = false;

  /** Change what's on the gun in your hands (one that's still on its way comes with it). */
  setParts(parts: Readonly<Fitted>) {
    this.want = parts;
    if (!this.loading) this.fit();
  }
  /** A sight with a reticle of its own is on (the HUD draws it instead of the dot). */
  get hasOptic(): boolean {
    return !!this.fittings.optic;
  }

  private fit() {
    this.fittings.put(this.visual, 1, this.muzzle, this.want, this.body, this.parts?.spec.act?.slide ? this.parts.act : this.body);
  }
  /** Aim through the sight that's on, and flash (if at all) at the end of what's on the barrel. */
  private refit() {
    const { optic, suppressor } = this.fittings, w = optic?.window;
    if (w) this.adsPos.set(-w.x, -w.y, -w.z - optic.eyeRelief);
    else this.adsPos.copy(this.ironAds);
    setLensActive(this.eyepiece || !!optic);
    // Muzzle flash just past the barrel tip, the gun's own kind.
    this.flash.position.set(this.muzzle.x, this.muzzle.y, this.muzzle.z - (suppressor?.length ?? 0) - 0.02);
  }

  /**
   * Your laser or light on the gun as it's drawn, and the way its barrel points, for a beam in the world: `from` counted from the
   * eye, both along the world's axes. The gun has a camera (and FOV) of its own, so both are stretched to land on the same spot of
   * the screen through `view`, whatever the hands are doing. False: none on it, or the gun isn't on the screen.
   */
  railRay(view: THREE.PerspectiveCamera, from: THREE.Vector3, dir: THREE.Vector3): boolean {
    const { rail } = this.fittings;
    if (!rail || !this.root.visible) return false;
    this.camera.updateMatrixWorld();
    this.body.updateWorldMatrix(true, false);
    view.updateMatrixWorld();
    const own = this.camera.projectionMatrix.elements, theirs = view.projectionMatrix.elements;
    const kx = own[0]! / theirs[0]!, ky = own[5]! / theirs[5]!;
    from.copy(rail.emitter).applyMatrix4(this.body.matrixWorld).applyMatrix4(this.camera.matrixWorldInverse);
    from.set(from.x * kx, from.y * ky, from.z).applyQuaternion(view.quaternion);
    dir.set(0, 0, -1).transformDirection(this.body.matrixWorld).transformDirection(this.camera.matrixWorldInverse);
    dir.set(dir.x * kx, dir.y * ky, dir.z).normalize().applyQuaternion(view.quaternion);
    return true;
  }

  /**
   * Sniper eyepiece (owner, 2026-12-13): the rear scope glass (baked bigger by chunkify-weapons) becomes a lens showing
   * the world at the scope's magnification, so aiming in zooms into the scope before the overlay takes over at full
   * aim (unchanged, ADR-0005). The objective (front) glass stays plain glass. False: this scope has no eyepiece.
   */
  private addSniperLens(wm: Awaited<ReturnType<typeof loadWeaponModel>>, fovMul: number): boolean {
    const glass = wm.glassGeometry;
    if (!glass || !wm.glassRear) return false;
    const pos = glass.attributes.position!;
    const cut = wm.glassRear.min.z - 1e-4;
    const rear: number[] = [], front: number[] = [];
    for (let t = 0; t < pos.count; t += 3) {
      const z = (pos.getZ(t) + pos.getZ(t + 1) + pos.getZ(t + 2)) / 3;
      (z >= cut ? rear : front).push(t);
    }
    const pick = (tris: number[]) => {
      const g = new THREE.BufferGeometry();
      for (const name of ['position', 'normal', 'color'] as const) {
        const src = glass.attributes[name] as THREE.BufferAttribute | undefined;
        if (!src) continue;
        const arr = new Float32Array(tris.length * 9);
        tris.forEach((t, k) => arr.set((src.array as Float32Array).subarray(t * 3, t * 3 + 9), k * 9));
        g.setAttribute(name, new THREE.BufferAttribute(arr, 3));
      }
      return g;
    };
    if (front.length) this.model!.add(new THREE.Mesh(pick(front), WEAPON_MATERIAL));
    if (!rear.length) return false;
    this.model!.add(new THREE.Mesh(pick(rear), scopeLensMaterial(1 / fovMul, wm.glassRear)));
    return true;
  }
  /** Not on the screen at all (a scope's picture, the ride out). */
  get hidden(): boolean {
    return !this.root.visible;
  }

  /** Hide the viewmodel (e.g. while looking through a scope overlay). */
  setHidden(hidden: boolean) {
    this.root.visible = this.drops.root.visible = !hidden;
    this.arms.setHidden(hidden);
  }

  /** Your skin on the first-person arms. */
  setArmsSkin(tex: THREE.Texture, slim: boolean) {
    this.arms.setSkin(tex, slim);
  }

  /** Muzzle tip in normalised device coords of the viewmodel camera (for tracer origins). */
  muzzleNDC(out: THREE.Vector3): THREE.Vector3 {
    const { flash } = this;
    this.camera.updateMatrixWorld();
    flash.updateWorldMatrix(true, false);
    return flash.getWorldPosition(out).project(this.camera);
  }

  resize(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** A knife swing: the next slash of its set, or the stab. Cuts into whatever the hand was doing. */
  onSwing(stab: boolean) {
    const m = this.moves;
    if (!m) return;
    // (The next cut goes on from where the last one ended. A hand that's on its way home already starts over instead: it's a long way back.)
    if (stab || this.sinceSwing > COMBO_TIME || this.hand.gap(m.slashes[this.combo % m.slashes.length]!) > 0.2) this.combo = 0;
    this.sinceSwing = 0;
    this.playKnife(stab ? m.stab : m.slashes[this.combo++ % m.slashes.length]!, 0.08);
  }
  /** A knife move, straight from wherever the hand is: out of a run, too. */
  private playKnife(m: Move, blend: number) {
    this.hand.play(m, this.hand.takeover(m, blend));
    this.busy = 1; // (the run pose is in the hand already: it blends out with the rest)
  }

  /** The swing you just started lands on something: the blade sticks there for a moment. In how many seconds it gets there. */
  bladeLands(): number {
    const { move, t } = this.hand, at = move.hit ?? 0;
    if (at) this.hand.hold(at, STICK);
    return Math.max(0, at - t);
  }

  /** You killed someone with the knife: its flourish, once the blow has landed. */
  onKnifeKill() {
    if (!this.moves) return;
    this.hand.then(this.moves.kill, 0.32, 0.12);
    this.bloody = true;
  }

  /** Look over what's in your hands: a knife, or a gun you aren't aiming or working. */
  inspect(): boolean {
    if (this.gm) {
      if (this.doing === 'cycle' || this.doing === 'show' || (this.lastOpts?.ads ?? 0) > 0.02) return false;
      this.start('show', this.gm.look, 0.1);
      return true;
    }
    if (!this.moves || !this.hand.resting) return false;
    this.playKnife(this.moves.inspect, 0.12);
    return true;
  }

  onShot() {
    // A shot snaps the gun straight out of whatever it was doing (a sprint, showing off): posed
    // again right now, with no time passing, so the tracer leaves a barrel that points where the bullet goes.
    const o = this.lastOpts;
    if (o && (this.sprint > 0.01 || this.draw > 0 || this.doing !== '')) {
      this.sprint = this.draw = this.busy = 0;
      o.sprinting = false;
      this.stopMove();
      this.update(0, o);
    }
    this.shotT = 0;
    this.recoil.hit((this.gm?.kick ?? KICK).w);
    this.recoilRoll = Math.random() * 2 - 1;
    this.recoilYaw = Math.random() * 2 - 1;
    const port = this.parts?.spec.port, cycle = this.gm?.cycle;
    // Bolts throw the case out when they're worked; everything else does it now.
    if (cycle) this.start('cycle', cycle, 0, cycle.len / (this.gm!.cycleTime ?? 60 / this.gunDef!.rpm));
    else if (port) this.drops.spentCase(port.kind, this.body, port.at, 1 + (o?.ads ?? 0) * 0.8); // (aiming: out of your sight quicker)
    if (!this.fittings.suppressor) this.flash.fire();
  }

  private gunDef: GunDef | null = null;

  /** The hands start on a gun move. */
  private start(doing: Viewmodel['doing'], m: Move, blend: number, rate = 1) {
    this.hand.v[CH.act] = Math.max(this.hand.v[CH.act]!, this.actNow); // (a slide that's locked back is taken from there)
    this.hand.play(m, blend, rate);
    this.doing = doing;
    this.showK = 1;
    this.settling = false;
  }
  /** You aim: straight home from wherever it is, a gun that's half way round a little slower (it goes the short way). */
  private settle() {
    const { v } = this.hand, far = Math.abs(Math.sin(v[CH.turn]! / 2)) + Math.abs(Math.sin(v[CH.roll]! / 2));
    this.hand.settle(0.1 + 0.12 * Math.min(1, far));
    this.settling = true;
  }
  /** The gun back in the hands as it normally sits, this instant. */
  private stopMove() {
    this.hand.reset();
    this.doing = '';
    this.showK = 0;
    this.settling = false;
  }

  /** The case the bolt just pulled, on its way out. */
  private spill() {
    const port = this.parts?.spec.port;
    if (port) this.drops.spentCase(port.kind, this.body, port.at);
  }

  /**
   * Plays the hand move (knives and flourishes): the wrist turns about the grip, and what it holds can flip, roll or
   * leave it. `k` = how much of the move shows. Knives are posed several times a frame, so their trail is a curve.
   */
  private stepHand(dt: number) {
    const hand = this.hand;
    if (this.moves) {
      const n = Math.min(TRAIL_STEPS, Math.max(1, Math.ceil(dt * TRAIL_RATE))), h = dt / n;
      for (let i = 0; i < n; i++) {
        hand.step(h);
        this.poseHand(1);
        const spin = hand.move.trail;
        if (h > 0) this.trail.push(this.onRoot(this.rig!.tip, this.tmpA), this.onRoot(this.rig!.mid, this.tmpB), h, spin && hand.t >= spin[0] && hand.t <= spin[1] ? 0.5 : 0);
      }
      this.trail.draw();
      return;
    }
    if (this.doing === '') return this.poseHand(0);
    hand.step(dt);
    if (hand.resting && hand.t > 0.22) this.stopMove();
    // Aiming keeps the gun on the target while it's worked.
    this.poseHand(this.doing === 'cycle' ? this.showK * (1 + ((hand.move.aim ?? 0) - 1) * (this.lastOpts?.ads ?? 0)) : this.showK);
  }

  /** How this knife is held on the run. */
  private setRun() {
    const m = this.moves!;
    this.runAt.set(...m.run.at).sub(this.hip).sub(this.tmpC.copy(this.grip).applyQuaternion(this.restQ));
    knifeTurn(m.run, this.runQ);
    this.arms.handleUp = m.run.up ?? 0;
    this.runK = this.runV = 0;
    this.lag.set(0, 0, 0);
    this.lagV.set(0, 0, 0);
  }

  /** One hand full: it comes in as you speed up, sways with your steps, and trails behind however you move. */
  private stepRun(dt: number, opts: { speed: number; side?: number; rise?: number; ahead?: number }, working: boolean) {
    const { lag, lagV, tmpA: to } = this, W = WEIGHT, w = working ? RUN_CUT : RUN_W;
    const all = working ? 0 : ease((opts.speed - RUN_FROM) / (RUN_ALL - RUN_FROM));
    to.set(-(opts.side ?? 0) * W.side, -Math.max(-9, Math.min(9, opts.rise ?? 0)) * W.up, (opts.ahead ?? 0) * W.ahead);
    const n = Math.ceil(dt * 120), h = dt / n;
    for (let i = 0; i < n; i++) {
      this.runV += ((all - this.runK) * w * w - 2 * w * this.runV) * h; // (eases in and out, no overshoot)
      this.runK = Math.max(0, this.runK + this.runV * h);
      lagV.addScaledVector(lag, -W.w * W.w * h).addScaledVector(to, W.w * W.w * h).multiplyScalar(Math.max(0, 1 - 2 * W.z * W.w * h));
      lag.addScaledVector(lagV, h);
    }
    // The stride: mostly side to side, once every two steps, as your shoulders turn; down a little as each foot lands.
    const k = this.runK, g = this.gait * k, t = this.bobT, late = Math.cos(t - 0.4) * g; // (the wrist follows the arm)
    const base = this.root.position.addScaledVector(this.runAt, k).add(lag);
    base.x += Math.cos(t) * SWAY.side * g;
    base.y += (Math.abs(Math.sin(t)) - 0.6) * SWAY.hop * g;
    base.z += Math.cos(t) * SWAY.ahead * g;
    this.runR.set(lag.y * 4, late * SWAY.yaw + lag.x * 3, late * SWAY.roll - lag.x * 5);
    this.arms.inLine = this.moves?.straight ? 1 : Math.min(1, k);
  }

  private poseHand(k: number) {
    const v = this.hand.v, g = this.grip;
    const { gun, body, q, eul, tmpC } = this;
    // The wrist: turned in the camera's frame, about the grip.
    const kick = (this.gm ?? { kick: KICK }).kick, r = this.recoil.at, ads = this.lastOpts?.ads ?? 0;
    const lift = r * kick.up * (1 - ads * 0.6);
    const w = this.runR;
    q.setFromEuler(eul.set(v[CH.rx]! * k + lift + w.x, v[CH.ry]! * k + r * kick.roll * 0.6 * this.recoilYaw * (1 - ads * 0.8) + w.y, v[CH.rz]! * k + r * kick.roll * this.recoilRoll * (1 - ads * 0.7) + w.z, 'ZYX'))
      .multiply(this.runK > 0 ? this.q2.slerpQuaternions(this.restQ, this.runQ, this.runK) : this.restQ);
    gun.quaternion.copy(q);
    gun.position.copy(g).applyQuaternion(this.restQ).sub(tmpC.copy(g).applyQuaternion(q));
    gun.position.x += v[CH.x]! * k;
    gun.position.y += v[CH.y]! * k + Math.sin(this.clock * 1.7) * (this.moves ? 0.0025 : 0.0014 * (1 - ads)); // (you breathe)
    gun.position.z += v[CH.z]! * k + r * kick.back * (1 - ads * 0.5);
    this.poseBody(body, v, k);
    const up = v[CH.up]! * k;
    if (up !== 0) body.position.add(tmpC.set(0, up, 0).applyQuaternion(q.invert()));
    if (this.rig?.blade) {
      this.rig.blade.rotation.x = v[CH.blade]!;
      this.rig.free!.rotation.x = v[CH.free]!;
    }
    if (this.parts) this.poseParts();
  }

  /** What a hand holds: rolled and turned about the grip, tumbling about its middle. */
  private poseBody(body: THREE.Group, v: Float32Array, k: number) {
    const g = this.grip, spin = v[CH.spin]! * k, turn = v[CH.turn]! * k;
    body.quaternion.setFromAxisAngle(X_AXIS, spin + turn).multiply(this.q2.setFromAxisAngle(Z_AXIS, v[CH.roll]! * k));
    body.position.copy(g).applyAxisAngle(X_AXIS, spin).sub(this.tmpC.copy(g).applyQuaternion(body.quaternion));
    // A gun goes round on the trigger finger: beside the fist, where you can see it, not behind the arm.
    if (this.gm) body.position.x -= FINGER * Math.sin(turn / 2) ** 2;
  }

  /** The gun's own parts: what the hands move, and what a shot does by itself. */
  private poseParts() {
    const { parts, hand: { v }, shotT: t } = this, spec = parts!.spec, act = spec.act;
    this.actNow = act?.cycle === undefined ? 0 : blowback(t, act.cycle);
    // A revolver: the hammer falls, then the thumb cocks it and the next round comes round.
    const cock = spec.cyl ? ease((t - 0.13) / 0.16) : 0;
    parts!.pose(v, this.actNow, cock * (Math.PI / 3), 0.5 * cock);
  }

  /** A point of the knife in the viewmodel root's frame. */
  private onRoot(o: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
    out.copy(o.position);
    for (let p = o.parent; p && p !== this.root; p = p.parent) {
      p.updateMatrix();
      out.applyMatrix4(p.matrix);
    }
    return out;
  }

  /** Both hands, where the gun move wants them (gun space, see FirstPersonArms.leftAt / rightAt / leftAway). */
  private animateHands() {
    const { arms, parts, hand: { v }, showK: k } = this;
    arms.useLeftAt = arms.useRightAt = false;
    arms.leftAway = arms.rightUnder = 0;
    arms.both = 0;
    if (this.moves) {
      // The left hand comes in from below when a move has something for it to do.
      arms.both = v[CH.grab]!;
      arms.inLine = Math.max(arms.inLine, v[CH.line]!);
      arms.leftFree.set(v[CH.lx]!, v[CH.ly]!, v[CH.lz]!);
      return;
    }
    if (k === 0 || !arms.holdInfo) return;
    const len = arms.gunBox.max.z - arms.gunBox.min.z;
    const work = v[CH.work]! * k, rwork = v[CH.rwork]! * k;
    arms.leftAway = v[CH.off]! * k;
    arms.rightUnder = v[CH.under]! * k;
    if (work !== 0 || v[CH.lx] !== 0 || v[CH.ly] !== 0 || v[CH.lz] !== 0) {
      arms.supportPoint(arms.leftAt).add(this.tmpA.set(v[CH.lx]!, v[CH.ly]!, v[CH.lz]!).multiplyScalar(len * k));
      if (parts) arms.leftAt.lerp(parts.actAt, work);
      arms.useLeftAt = true;
    }
    if (rwork !== 0 || v[CH.hx] !== 0 || v[CH.hy] !== 0 || v[CH.hz] !== 0) {
      arms.gripPoint(arms.rightAt).add(this.tmpA.set(v[CH.hx]!, v[CH.hy]!, v[CH.hz]!).multiplyScalar(len * k));
      if (parts) arms.rightAt.lerp(parts.actAt, rwork);
      arms.useRightAt = true;
    }
  }

  /** A foot lands (the footstep you hear): the arms and the bob keep time with it. */
  onStep() {
    this.stepFix = Math.round(this.bobT / Math.PI) * Math.PI - this.bobT;
    this.lagV.y -= WEIGHT.step * this.runK;
  }

  onLand(strength: number) {
    this.land = Math.min(1, strength / 12);
    this.lagV.y -= Math.min(12, strength) * WEIGHT.land;
    this.bobT = Math.round(this.bobT / Math.PI) * Math.PI; // (that was a foot landing; nothing of the stride shows yet)
    this.stepFix = 0;
  }

  /** Called every render frame. */
  update(dt: number, opts: { ads: number; speed: number; grounded: boolean; mouseDX: number; mouseDY: number; sliding: boolean; sprinting: boolean; /** How you move, as you look (m/s): to the right, up, ahead. */ side?: number; rise?: number; ahead?: number }) {
    this.lastOpts = opts;
    this.clock += dt;
    this.shotT += dt;
    this.sinceSwing += dt;
    this.glow.intensity = this.flash.step(dt) * FLASH_LIGHT;
    this.recoil.step(dt);
    this.drops.update(dt);
    this.draw = Math.max(0, this.draw - dt * 5);
    this.land = Math.max(0, this.land - dt * 4);

    // Bob while moving on the ground.
    const moving = opts.grounded && !opts.sliding ? Math.min(1, opts.speed / 7) : 0;
    this.gait += (moving - this.gait) * Math.min(1, dt * (moving > this.gait ? 7 : 11));
    const fix = this.stepFix * Math.min(1, dt * 10);
    this.stepFix -= fix;
    this.bobT += (opts.speed * dt * Math.PI / STEP) * (opts.grounded ? 1 : 0.2) + fix;
    const bobAmt = this.gait * (1 - opts.ads * 0.85);
    const bobX = Math.sin(this.bobT) * 0.012 * bobAmt;
    const bobY = -Math.abs(Math.cos(this.bobT)) * 0.012 * bobAmt;

    // Sway lags behind mouse movement.
    const swayK = 1 - opts.ads * 0.8;
    this.sway.x += (-opts.mouseDX * 0.00025 * swayK - this.sway.x) * Math.min(1, dt * 10);
    this.sway.y += (opts.mouseDY * 0.00025 * swayK - this.sway.y) * Math.min(1, dt * 10);
    this.sway.clampScalar(-0.04, 0.04);

    this.tilt += ((opts.sliding ? 0.35 : 0) - this.tilt) * Math.min(1, dt * 10);
    const running = opts.sprinting && !opts.sliding;
    this.sprint += ((running ? 1 : 0) - this.sprint) * Math.min(1, dt * (running ? 10 : 16));

    // Hands at work come up out of the sprint pose; showing off ends the moment you aim.
    const oneHand = this.moves !== null;
    const working = oneHand ? !this.hand.resting : this.doing !== '' && this.doing !== 'draw';
    this.busy += ((working ? 1 : 0) - this.busy) * Math.min(1, dt * (working ? (oneHand ? 30 : 16) : 7));
    if ((this.doing === 'show' || this.doing === 'draw') && opts.ads > 0.02 && !this.settling) this.settle();
    const run = this.sprint * (1 - this.busy);

    const base = this.root.position.copy(this.hip).lerp(this.adsPos, opts.ads);
    if (oneHand) this.stepRun(dt, opts, working); // (its own stride instead of the bob)
    else {
      this.runR.set(0, 0, 0);
      this.runK = this.arms.inLine = 0;
    }
    const bob = oneHand ? 1 - this.runK : 1;
    base.x += bobX * bob + this.sway.x;
    base.y += bobY * bob + this.sway.y - (oneHand ? 0 : this.land * 0.04);

    // Sprint: lower the gun and angle it across the body.
    // Primaries swing across to the left; secondaries point down in front instead (owner), tipped down a moderate
    // amount with a subtle turn to the left. Knives: stepRun.
    const pistolSprint = this.visual?.kind === 'pistol';
    const tip = oneHand ? 0 : run;
    base.x -= tip * (pistolSprint ? 0.02 : 0.04);
    base.y -= tip * (pistolSprint ? 0.06 : 0.05);
    // Draw: the new weapon swings up from below (a knife has its own).
    const d = this.moves ? 0 : this.draw * this.draw;
    base.y -= d * 0.18;
    this.root.rotation.set(
      -tip * (pistolSprint ? 0.5 : 0.25) - d * 0.6,
      this.sway.x * 2 + tip * (pistolSprint ? 0.3 : 0.7),
      this.tilt + tip * ((pistolSprint ? 0.1 : 0.15) + Math.sin(this.bobT) * 0.03), // (rocking with the stride)
    );
    this.stepHand(dt);
    this.animateHands();
    this.arms.update(this.gun);
    if (this.moves) this.stepBlood();
    this.blood.step(dt);
  }

  /** On the blade once the strike that killed has landed; off it where the forearm has been. */
  private stepBlood() {
    const { hand: { move, t }, blood, tmpA: a, tmpB: b, tmpC: n } = this;
    if (this.bloody && t >= (move.hit ?? 0)) {
      this.bloody = false;
      blood.add();
    }
    const w = move.wipe, shine = move.shine !== undefined && t >= move.shine;
    if (shine && !this.shone) blood.shine();
    this.shone = shine;
    if (!w || t < w[0]) return;
    if (t >= w[1]) blood.wipe(1);
    else {
      // Clean up to behind the forearm, as the eye sees it: the upright plane through the eye and the back of the hand.
      this.arms.leftFist(n);
      n.set(-n.z, 0, n.x - BACK_OF_HAND);
      blood.ends(this.rig!.root, this.camera, a, b);
      blood.wipe(-n.dot(a) / n.dot(b.sub(a)));
    }
  }

}

/** The slide or handle `t` seconds after a shot: all the way back at once, home in `cycle` (s). */
const blowback = (t: number, cycle: number) => (t < SLIDE_HOLD ? 1 : t >= cycle ? 0 : 1 - (t - SLIDE_HOLD) / (cycle - SLIDE_HOLD));
