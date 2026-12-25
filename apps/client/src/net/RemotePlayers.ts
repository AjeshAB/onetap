import * as THREE from 'three';
import { DEFAULT_LOADOUT, PF, TICK_RATE, rayHitPlayer, snapSlot, type HitZone, type LoadoutIds, type RosterEntry, type SnapshotMsg, type WeaponMods } from '@blockops/shared';
import { Character, type CharacterAnim } from '../render/character/Character.ts';
import { defaultSkinTexture } from '../render/character/DefaultSkins.ts';
import { skinStore } from './Skins.ts';
import { NameTags, TAG_FAR_DIST } from '../ui/NameTags.ts';

/** Render other players this many ticks in the past so we always have two snapshots to blend. */
const INTERP_DELAY_TICKS = 6; // 100 ms
const MS_PER_TICK = 1000 / TICK_RATE;
/**
 * Watching (docs/design/SPECTATOR.md, "Smooth on a bad connection"): a jitter buffer. Everything is drawn further back,
 * far enough that the late messages seen lately still arrive in time, between these bounds (ticks: 150-400 ms).
 * It moves gently, by playing up to WATCH_SLOW slower or WATCH_FAST faster, so it never freezes or jumps.
 */
const WATCH = { min: 9, max: 24, margin: 4, decay: 1.5, slow: 0.08, fast: 0.03 } as const;

/** Map line-of-sight test (true = nothing in the way). Provided by the game (Rapier ray vs map). */
export type LosTest = (from: THREE.Vector3, to: THREE.Vector3) => boolean;

const NO_MODS: WeaponMods = { suppressed: [], optic: [], rail: [] };

interface Sample {
  tick: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  flags: number;
  speed: number;
}

interface Remote {
  id: number;
  avatar: Character;
  buf: Sample[];
  team: number;
  /** Last rendered pose (for predicted hit tests). */
  pos: THREE.Vector3;
  crouched: boolean;
  /** How fast they go (m/s). */
  speed: number;
  dead: boolean;
  /** Held loadout slot (from snapshot flags) and the player's loadout (roster). */
  slot: number;
  loadout: LoadoutIds;
  /** What's on their guns (roster), and what of it counts right now (flags): the suppressor, the laser or light switched on. */
  mods: WeaponMods;
  suppressed: boolean;
  railOn: boolean;
  /** The last rendered aim. */
  yaw: number;
  pitch: number;
  /** Animation input (reused every frame), the last rendered position (for the move direction) and swing edge. */
  anim: CharacterAnim;
  lastPos: THREE.Vector3;
  swinging: boolean;
  /**
   * The newest snapshot there was when their death message came (-1: none). Anything up to it still shows them alive, so
   * they're hidden while it is what's drawn; every later one already knows, and is believed. Never a flag that waits to
   * see them dead: someone killed and back while your tab was in the background was never seen dead, and stayed invisible.
   */
  diedAt: number;
  /** Off the screen: dead in the snapshot drawn, or just killed (above). */
  gone: boolean;
}

/**
 * Other players: snapshot buffer + interpolation on a server-tick timeline.
 * The client estimates the current server tick from snapshot arrival times and
 * renders everyone INTERP_DELAY_TICKS behind it.
 */
export class RemotePlayers {
  readonly group = new THREE.Group();
  private remotes = new Map<number, Remote>();
  /** The tick of the newest snapshot. */
  lastTick = 0;
  private tickOffset: number | null = null;
  private pos = new THREE.Vector3();
  private clock = 0;
  private tmpA = new THREE.Vector3();
  private tmpFwd = new THREE.Vector3();
  private tmpNdc = new THREE.Vector3();
  readonly tags = new NameTags();
  /**
   * Never seen, there from start to end: someone with a gun and the killcam's outline. It keeps their shaders
   * built while nobody else is around, so the first player to join or to kill you doesn't stop the game (render/Warm.ts).
   */
  private readonly standIn = new Character(defaultSkinTexture('swat'));
  myId = 0;
  myTeam = 0;

  constructor() {
    this.standIn.setWeapon(DEFAULT_LOADOUT[1]);
    this.standIn.setParts('reddot-b', 'laser-a', true);
    this.standIn.setHighlight(true);
    this.standIn.root.visible = false;
    this.group.add(this.standIn.root);
  }

  /** The server tick currently being rendered for remote players (sent with inputs for lag compensation). */
  get renderTick(): number {
    if (this.tickOffset === null) return 0;
    return performance.now() / MS_PER_TICK + this.tickOffset - this.delay;
  }

  /** The server's own clock (s), the same for everyone in the room; 0 until the first snapshot. */
  get serverSeconds(): number {
    return this.tickOffset === null ? 0 : (performance.now() / MS_PER_TICK + this.tickOffset) / TICK_RATE;
  }

  /** How far back the world is drawn (ticks): INTERP_DELAY_TICKS playing; more, and adaptive, while watching. */
  private delay: number = INTERP_DELAY_TICKS;
  private watching = false;
  /** The latest a message has been lately (ticks behind the newest expected), decaying. */
  private latePeak = 0;

  /** Watching (or not): the jitter buffer on; off, back to the players' 100 ms at once. */
  setWatching(on: boolean) {
    if (on === this.watching) return;
    this.watching = on;
    this.latePeak = 0;
    this.delay = on ? WATCH.min : INTERP_DELAY_TICKS; // (watching starts with a cut anyway)
  }

  /** A message stamped with server tick `tick` (or its equivalent) just arrived: how late it was feeds the buffer. */
  noteArrival(tick: number) {
    if (this.tickOffset === null || !this.watching) return;
    const late = performance.now() / MS_PER_TICK + this.tickOffset - tick;
    if (late > this.latePeak) this.latePeak = late;
  }

  /** Watching: how much later than a player's view events are shown (ms), so shots and deaths line up with the bodies. */
  get extraDelayMs(): number {
    return this.watching ? (this.delay - INTERP_DELAY_TICKS) * MS_PER_TICK : 0;
  }

  private stepDelay(dt: number) {
    if (!this.watching) return;
    this.latePeak = Math.max(0, this.latePeak - dt * WATCH.decay);
    const target = Math.min(WATCH.max, Math.max(WATCH.min, this.latePeak + WATCH.margin));
    const ticks = dt * TICK_RATE;
    if (target > this.delay) this.delay = Math.min(target, this.delay + ticks * WATCH.slow);
    else this.delay = Math.max(target, this.delay - ticks * WATCH.fast);
  }

  /** Feed a server snapshot. */
  onSnapshot([tick, players]: SnapshotMsg, roster: Map<number, RosterEntry>) {
    this.lastTick = tick;
    const now = performance.now() / MS_PER_TICK;
    const sample = tick - now;
    // Track the offset; jump forward quickly (packet arrived early), drift back slowly (late packets).
    if (this.tickOffset === null) this.tickOffset = sample;
    // Watching: forward gently too (at most 10% faster for a moment), so an early packet never jerks the view.
    else if (sample > this.tickOffset) this.tickOffset = this.watching ? Math.min(sample, this.tickOffset + 0.2) : sample;
    else this.tickOffset += (sample - this.tickOffset) * 0.02;
    this.noteArrival(tick);

    const seen = new Set<number>();
    for (const [id, x, y, z, yaw, pitch, flags, speed] of players) {
      if (id === this.myId) continue;
      seen.add(id);
      let r = this.remotes.get(id);
      if (!r) {
        const info = roster.get(id);
        r = { id, avatar: new Character(skinStore.look(id).tex, skinStore.look(id).slim), buf: [], team: info?.team ?? 0, pos: new THREE.Vector3(x, y, z), crouched: false, speed: 0, dead: false, slot: 0, loadout: info?.loadout ?? [...DEFAULT_LOADOUT], mods: info?.mods ?? NO_MODS, suppressed: false, railOn: false, yaw: 0, pitch: 0, anim: { moveX: 0, moveZ: -1, sprinting: false, ads: false, reloading: false }, lastPos: new THREE.Vector3(x, y, z), swinging: false, diedAt: -1, gone: false };
        this.tags.setIdentity(id, info?.name ?? `Player ${id}`, r.team);
        // Show their real weapon straight away (not only after their first slot switch).
        this.arm(r);
        this.remotes.set(id, r);
        this.group.add(r.avatar.root);
      }
      r.buf.push({ tick, x, y, z, yaw, pitch, flags, speed });
      if (r.buf.length > 30) r.buf.shift();
    }
    for (const [id, r] of this.remotes) if (!seen.has(id)) this.remove(id, r);
  }

  /** Roster changed (names/colours). */
  onRoster(roster: Map<number, RosterEntry>) {
    this.tags.myTeam = this.myTeam; // name tag colours are relative to your team
    for (const [id, r] of this.remotes) {
      const info = roster.get(id);
      if (!info) this.remove(id, r);
      else {
        r.team = info.team;
        if (info.loadout) r.loadout = info.loadout;
        r.mods = info.mods ?? NO_MODS;
        this.arm(r);
        this.tags.setIdentity(id, info.name, info.team);
      }
    }
  }

  private remove(id: number, r: Remote) {
    this.group.remove(r.avatar.root);
    r.avatar.dispose();
    this.tags.remove(id);
    this.remotes.delete(id);
  }

  /**
   * Pose everyone for this frame. Name tags (screen space): teammates always (even through walls);
   * enemies while they're in front of the camera with a clear line of sight to their head or chest
   * (2 cheap map rays each). Beyond TAG_FAR_DIST a tag collapses to its arrow unless you aim at them.
   */
  private skinVersion = -1;

  update(dt: number, camera: THREE.Camera, los: LosTest | null) {
    if (this.tickOffset === null) return;
    if (this.skinVersion !== skinStore.version) {
      // A skin arrived or changed (decoded off the frame loop): re-dress everyone; only changed looks swap textures.
      this.skinVersion = skinStore.version;
      for (const [id, r] of this.remotes) {
        const look = skinStore.look(id);
        r.avatar.setSkin(look.tex, look.slim);
      }
    }
    camera.updateMatrixWorld(); // tags project with this frame's camera (no one-frame lag when turning)
    camera.getWorldDirection(this.tmpFwd);
    this.clock += dt;
    this.stepDelay(dt);
    const renderTick = this.renderTick;
    for (const r of this.remotes.values()) {
      const b = r.buf;
      if (b.length === 0) continue;
      let a = b[0]!;
      let c = b[b.length - 1]!;
      for (let i = 0; i < b.length - 1; i++) {
        if (b[i]!.tick <= renderTick && b[i + 1]!.tick >= renderTick) {
          a = b[i]!;
          c = b[i + 1]!;
          break;
        }
      }
      let t = c.tick === a.tick ? 1 : (renderTick - a.tick) / (c.tick - a.tick);
      t = Math.max(0, Math.min(1, t));
      // Teleports (respawns) shouldn't slide across the map.
      if (Math.hypot(c.x - a.x, c.z - a.z) > 5) t = t < 0.5 ? 0 : 1;
      this.pos.set(a.x + (c.x - a.x) * t, a.y + (c.y - a.y) * t, a.z + (c.z - a.z) * t);
      const yaw = a.yaw + shortestAngle(a.yaw, c.yaw) * t;
      const pitch = a.pitch + (c.pitch - a.pitch) * t;
      const s = t < 0.5 ? a : c;
      // Movement direction in the player's own frame (x right, z back), from the interpolated motion.
      const an = r.anim;
      const vx = this.pos.x - r.lastPos.x, vz = this.pos.z - r.lastPos.z;
      const vl = Math.hypot(vx, vz);
      if (vl > 0.002) {
        const cy = Math.cos(yaw), sy = Math.sin(yaw);
        an.moveX = (vx * cy - vz * sy) / vl;
        an.moveZ = (vx * sy + vz * cy) / vl;
      }
      r.lastPos.copy(this.pos);
      an.sprinting = (s.flags & PF.SPRINTING) !== 0;
      an.ads = (s.flags & PF.ADS) !== 0;
      an.reloading = (s.flags & PF.RELOADING) !== 0;
      const swinging = (s.flags & PF.SWING) !== 0;
      if (swinging && !r.swinging) r.avatar.swing((s.flags & PF.STAB) !== 0);
      r.swinging = swinging;
      r.pos.copy(this.pos);
      r.crouched = (s.flags & PF.CROUCHED) !== 0;
      r.dead = (s.flags & PF.DEAD) !== 0;
      r.suppressed = (s.flags & PF.SUPPRESSED) !== 0;
      r.railOn = (s.flags & (PF.LASER | PF.LIGHT)) !== 0;
      r.gone = r.dead || s.tick <= r.diedAt;
      // Dead players vanish (the cube burst plays instead); spawn-protected players shimmer.
      const protectedNow = (s.flags & PF.PROTECTED) !== 0;
      r.avatar.root.visible = !r.gone && r.id !== this.hideBodyOf && !this.blown.has(r.id) && (!protectedNow || Math.sin(this.clock * 30) > -0.3);
      r.speed = a.speed + (c.speed - a.speed) * t;
      r.avatar.update(dt, this.pos, yaw, pitch, r.speed, r.crouched, (s.flags & PF.GROUNDED) !== 0, (s.flags & PF.SLIDING) !== 0, an);
      r.yaw = yaw;
      r.pitch = pitch;
      const slot = snapSlot(s.flags);
      if (slot !== r.slot) {
        r.slot = slot;
        this.arm(r);
      }

      this.updateTag(r, dt, camera, los);
    }
  }

  /** Spectating: the player we're following has no name tag over their head (it would sit in the middle of the view). */
  hideTagOf = 0;
  /** First-person spectating: we're behind their eyes, so their own body isn't drawn. */
  hideBodyOf = 0;

  /**
   * Spectating (docs/design/SPECTATOR.md): where player `id` is drawn this frame (interpolated exactly as update()
   * does, so the camera never lags their body by a frame) and where they look. False if they aren't here or are dead.
   * No allocation.
   */
  viewOf(id: number, out: { pos: THREE.Vector3; yaw: number; pitch: number; crouched: boolean }): boolean {
    const r = this.remotes.get(id);
    if (!r || r.dead || !r.buf.length || this.tickOffset === null) return false;
    const b = r.buf;
    const renderTick = this.renderTick;
    let a = b[0]!;
    let c = b[b.length - 1]!;
    for (let i = 0; i < b.length - 1; i++) {
      if (b[i]!.tick <= renderTick && b[i + 1]!.tick >= renderTick) {
        a = b[i]!;
        c = b[i + 1]!;
        break;
      }
    }
    let t = c.tick === a.tick ? 1 : (renderTick - a.tick) / (c.tick - a.tick);
    t = Math.max(0, Math.min(1, t));
    if (Math.hypot(c.x - a.x, c.z - a.z) > 5) t = t < 0.5 ? 0 : 1;
    out.pos.set(a.x + (c.x - a.x) * t, a.y + (c.y - a.y) * t, a.z + (c.z - a.z) * t);
    out.yaw = a.yaw + shortestAngle(a.yaw, c.yaw) * t;
    out.pitch = a.pitch + (c.pitch - a.pitch) * t;
    out.crouched = r.crouched;
    return true;
  }

  private updateTag(r: Remote, dt: number, camera: THREE.Camera, los: LosTest | null) {
    const cam = camera.position;
    const p = this.pos;
    const mate = r.team === this.myTeam;
    const inFront = this.tmpA.copy(p).sub(cam).dot(this.tmpFwd) > 0;
    const headY = r.crouched ? 1.0 : 1.6;
    let target = 0;
    if (!r.dead && inFront && r.id !== this.hideTagOf) {
      if (mate) target = 1;
      else if (!los || los(cam, this.tmpA.set(p.x, p.y + headY, p.z)) || los(cam, this.tmpA.set(p.x, p.y + headY - 0.6, p.z))) target = 1;
    }
    const dist = cam.distanceTo(p);
    let far = dist > TAG_FAR_DIST;
    if (far && target > 0) {
      // Aiming at a far player brings their name back (generous pad: they're small at range).
      const hit = rayHitPlayer(cam, this.tmpFwd, dist + 3, { x: p.x, y: p.y, z: p.z, crouched: r.crouched }, 0.15 + dist * 0.006);
      if (hit) far = false;
    }
    // Anchor just above the head, projected to CSS pixels.
    const ndc = this.tmpNdc.set(p.x, p.y + headY + 0.5, p.z).project(camera);
    const onScreen = inFront && ndc.z < 1 && Math.abs(ndc.x) < 1.1 && Math.abs(ndc.y) < 1.1;
    const x = (ndc.x * 0.5 + 0.5) * window.innerWidth;
    const y = (0.5 - ndc.y * 0.5) * window.innerHeight;
    this.tags.update(r.id, dt, onScreen, x, y, target, far, !mate);
  }

  /** The gun in their hands, with what's on it. */
  private arm(r: Remote) {
    r.avatar.setWeapon(this.weaponIdOf(r));
    r.avatar.setParts(r.mods.optic[r.slot] ?? '', r.mods.rail[r.slot] ?? '', !!r.mods.suppressed[r.slot]);
  }

  /** Every laser or light that's on: whose, where it is, the way it points, which one, and where they stand. No allocation. */
  forEachRail(cb: (id: number, from: THREE.Vector3, dir: THREE.Vector3, rail: string, at: THREE.Vector3) => void) {
    for (const r of this.remotes.values()) {
      const rail = r.mods.rail[r.slot];
      if (!rail || !r.railOn || r.gone || !r.avatar.root.visible || !r.avatar.railRay(this.railFrom, this.railDir)) continue;
      cb(r.id, this.railFrom, this.railDir, rail, r.pos);
    }
  }
  private railFrom = new THREE.Vector3();
  private railDir = new THREE.Vector3();

  /** How far (m) a beam from `o` along `d` gets before somebody other than `id` is in it; `max` if nobody is. */
  beamStop(o: THREE.Vector3, d: THREE.Vector3, max: number, id: number): number {
    for (const r of this.remotes.values()) {
      if (r.id === id || r.gone || !r.avatar.root.visible) continue;
      // (nowhere near it: most of them, and the test below makes garbage)
      const x = r.pos.x - o.x, y = r.pos.y + 0.9 - o.y, z = r.pos.z - o.z, along = x * d.x + y * d.y + z * d.z;
      if (along < -1.5 || x * x + y * y + z * z - along * along > 2.25) continue;
      max = rayHitPlayer(o, d, max, { x: r.pos.x, y: r.pos.y, z: r.pos.z, crouched: r.crouched })?.t ?? max;
    }
    return max;
  }

  private weaponIdOf(r: Remote): string {
    return r.loadout[r.slot] ?? 'longbow';
  }

  /** Everyone's map marker data (minimap): id, position, yaw, team, dead. No allocation. */
  forEachMarker = (cb: (id: number, x: number, z: number, yaw: number, team: number, dead: boolean) => void) => {
    for (const r of this.remotes.values()) cb(r.id, r.pos.x, r.pos.z, r.yaw, r.team, r.dead);
  };

  /** Someone killed with their knife: it goes round their fist once. */
  knifeKill(id: number) {
    this.remotes.get(id)?.avatar.flourish();
  }

  /** Where every living player's feet are drawn right now (the water: wakes and splashes). */
  forEachFeet(cb: (id: number, at: THREE.Vector3) => void) {
    for (const r of this.remotes.values()) if (!r.dead) cb(r.id, r.avatar.root.position);
  }

  /** End-of-match finale: players already blown up (hidden until the next match). */
  readonly blown = new Set<number>();

  /**
   * A death message came in: hide them now, with their cube burst. Players are drawn ~100 ms back, so their body would
   * otherwise stand there through the burst until the snapshots catch up.
   */
  markDead(id: number) {
    const r = this.remotes.get(id);
    if (!r) return;
    r.diedAt = r.buf[r.buf.length - 1]?.tick ?? -1;
    r.gone = true;
  }

  /** Dead as far as the screen goes: dead in the snapshots drawn, or killed and waiting for them to catch up. */
  isGone(id: number): boolean {
    const r = this.remotes.get(id);
    return !r || r.gone;
  }

  /** Is this player dead right now (as of the latest snapshot)? */
  isDead(id: number): boolean {
    return this.remotes.get(id)?.dead ?? false;
  }

  private highlighted = 0;
  /** Killcam: tint one player red (0 = nobody). */
  setHighlight(id: number) {
    if (id === this.highlighted) return;
    this.remotes.get(this.highlighted)?.avatar.setHighlight(false);
    this.highlighted = id;
    this.remotes.get(id)?.avatar.setHighlight(true);
  }

  /** Another player fired (third-person kick, bolt cycle). */
  onShot(id: number) {
    this.remotes.get(id)?.avatar.fire();
  }

  /** Their gun has a suppressor on. */
  suppressedOf(id: number): boolean {
    return this.remotes.get(id)?.suppressed ?? false;
  }

  /** Weapon a player is holding right now (shot sound family). */
  weaponOf(id: number): string {
    const r = this.remotes.get(id);
    return r ? this.weaponIdOf(r) : 'longbow';
  }

  /**
   * Predicted hit test against enemies at their rendered positions — the same poses the server
   * rewinds to (renderTick), so instant hitmarkers almost always match the server's verdict.
   */
  hitTest(o: THREE.Vector3, d: THREE.Vector3, maxT: number, pad: number): { id: number; t: number; head: boolean; zone: HitZone } | null {
    let best: { id: number; t: number; head: boolean; zone: HitZone } | null = null;
    for (const r of this.remotes.values()) {
      if (r.dead || r.team === this.myTeam) continue;
      const hit = rayHitPlayer(o, d, maxT, { x: r.pos.x, y: r.pos.y, z: r.pos.z, crouched: r.crouched }, pad);
      if (hit && (!best || hit.t < best.t)) best = { id: r.id, t: hit.t, head: hit.head, zone: hit.zone };
    }
    return best;
  }

  /** Render-position of a player (for spatial audio of their shots). */
  positionOf(id: number): THREE.Vector3 | null {
    return this.remotes.get(id)?.avatar.root.position ?? null;
  }

  get count() {
    return this.remotes.size;
  }

  /** A replay jumps: nobody is anywhere until the next snapshots say so. (Everyone's body is kept, it's only put somewhere else.) */
  rewind() {
    this.tickOffset = null;
    this.lastTick = 0;
    this.blown.clear();
    this.setHighlight(0);
    for (const r of this.remotes.values()) {
      r.buf.length = 0;
      r.diedAt = -1;
      r.gone = r.dead = r.swinging = false;
    }
  }

  /** The match is over for us. */
  clear() {
    for (const [id, r] of this.remotes) this.remove(id, r);
    this.standIn.dispose();
    this.tags.clear();
    this.tickOffset = null;
  }
}

function shortestAngle(from: number, to: number) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
