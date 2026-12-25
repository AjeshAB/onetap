import * as THREE from 'three';
import type { ClubDef, ClubPlan, LightmapMeta, MapDef } from '@blockops/shared';
import { fetchBytes, fetchJson } from '../assets/Cache.ts';
import type { ClubFxHeader, ClubNow } from '../audio/ClubMusic.ts';
import { SPOTS, clubUniforms } from './ClubShader.ts';

/**
 * A nightclub's light show (docs/design/MAP_AFTERHOURS.md), driven by the song that's on:
 *   speaker cones   pushed out by each kick, trembling with the bass (1 instanced draw)
 *   equalizer       the song's ten bands on the screens of the tower (1 draw)
 *   lasers          fans of thin beams that open and close, every other beam on every other beat, overhead only (1 instanced draw)
 *   spotlights      four soft beams walking round the floor (1 draw), their pools in the map's own shader
 *   room light      the rings swell with every kick and sink back to about half, a bright stretch runs round them and the
 *                   light in the room leans over with it, west to east; each kick runs up the column (ClubShader)
 *   fog             low on every floor (ClubShader)
 * What a song does was worked out beforehand (scripts/music-fx.py: 50 frames a second), so this only looks it up, and
 * the show runs the same for everyone. In a blackout (`ClubPlan.dark`) everything the club lights itself dies at once and
 * only the moon and the city are left; on the slam the show is back at full, the steady lights only halfway (owner).
 * It pulses, it never strobes: two swells a second at most, each with a soft edge
 * (60 ms up, a quarter of a second down). `prefers-reduced-motion` holds the lights still.
 */
const BAR = (60 / 125) * 4;
/** After the slam: what's left of the steady lights, and how much harder the moving ones hit. */
const AFTER = 0.5, HARDER = 1.15;
/** How low the moving lights sink between kicks, and how far a kick lifts them: before the blackout, after it. */
const PULSE = [0.55, 1.12] as const, PULSE_AFTER = [0.2, 1.65] as const;
/** The power goes in this long (s). Without a slam to bring it back (the match ended first), it comes up over the second. */
const DIES = 0.12, RETURNS = 1.2;
const TAU = Math.PI * 2;
const PINK = new THREE.Color(0xff2f86), HOT = new THREE.Color(0xffa9cf);

class Fx {
  private data: Uint8Array | null = null;
  private head: ClubFxHeader | null = null;
  private readonly col = new Map<string, number>();
  constructor(song: string | null) {
    if (song) void Promise.all([fetchJson<ClubFxHeader>(`/audio/club/${song}.fx.json`), fetchBytes(`/audio/club/${song}.fx.bin`)]).then(([h, b]) => {
      if (!h || !b) return;
      h.channels.forEach((c, i) => this.col.set(c, i));
      this.head = h;
      this.data = new Uint8Array(b);
    });
  }
  /** A channel (0..1) at song time t. */
  at(channel: string, t: number, fallback = 0): number {
    const h = this.head, d = this.data, c = this.col.get(channel);
    if (!h || !d || c === undefined) return fallback;
    const n = h.channels.length, f = (((t * h.fps) % h.frames) + h.frames) % h.frames, i = Math.floor(f), k = f - i;
    return (d[i * n + c]! * (1 - k) + d[((i + 1) % h.frames) * n + c]! * k) / 255;
  }
}
const SILENT = new Fx(null);
const BANDS = Array.from({ length: 10 }, (_, i) => `b${i}`);

interface Live {
  club: ClubDef;
  bars: number[];
  peaks: number[];
  cones: { value: THREE.Vector3 };
  /** The screens: on or off. */
  on: { value: number };
  laser: { uAt: { value: number }; uPower: { value: number }; uPulse: { value: number }; uPx: { value: number } };
  bass: number;
  /** How much power the steady lights have, and the ones that move with the music (0..1, more after the slam). */
  steady: number;
  moving: number;
  /** The dance the lights do counts bars from here: every song starts a whole number of bars from the last, so none jumps. */
  epoch: number;
}
const fxOf = new Map<string, Fx>();
let live: Live | null = null;
const still = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

/** No club on this map: the fog and spots leave the shaders alone. */
export function clubOff() {
  live = null;
  clubUniforms.uClubOn.value = 0;
  clubUniforms.uClubMove.value.set(0, 0, 0);
  clubUniforms.uClubTurn.value.set(0, 0);
  clubUniforms.uClubOut.value = clubUniforms.uClubDark.value = 0;
}

/** How much light a club leaves on the people in it: 1, less in a blackout and after it. 1 on every other map. */
export const clubDim = () => (live ? 0.3 + 0.7 * Math.min(1, live.steady * 0.65 + Math.min(1, live.moving) * 0.35) : 1);

/** Build the club's moving parts. `meta`, `fog`: from the light bake (null without one: no fog, plain cones). */
export function buildClub(map: MapDef, meta: Promise<LightmapMeta | null>, fog: Promise<THREE.Texture | null>): THREE.Group {
  const club = map.club!, u = clubUniforms;
  clubOff();
  const mine: Live = (live = { club, bars: new Array(10).fill(0), peaks: new Array(10).fill(0), cones: { value: new THREE.Vector3() }, on: { value: 1 }, laser: { uAt: { value: 0 }, uPower: { value: 0 }, uPulse: { value: 0 }, uPx: { value: 0.002 } }, bass: 0, steady: 1, moving: 1, epoch: 0 });
  const [x0, x1, y0, y1, z0, z1] = club.room;
  u.uClubRoomLo.value.set(x0, y0, z0);
  u.uClubRoomHi.value.set(x1, y1, z1);
  const pit = club.fog.floors[0];
  u.uClubPit.value.set(pit?.[1] ?? 0, pit?.[2] ?? 0, pit?.[3] ?? 0, pit?.[4] ?? 0);
  u.uClubPitY.value = pit?.[0] ?? 0;
  u.uClubOpen.value.forEach((v, i) => (club.open[i] ? v.set(...club.open[i]) : v.setScalar(1e4)));
  u.uClubNoise.value ??= noise();
  club.spots.slice(0, SPOTS).forEach((s, i) => u.uClubSpotPos.value[i]!.set(...s.p));
  void Promise.all([meta, fog]).then(([m, t]) => {
    if (live !== mine || !m?.fog || !t) return;
    const f = m.fog;
    u.uClubFog.value = t;
    u.uClubFogAt.value.set((0.5 - f.x0 / f.step) / (2 * f.nx), (0.5 - f.z0 / f.step) / f.nz, 1 / (f.step * 2 * f.nx), 1 / (f.step * f.nz));
    u.uClubOn.value = 1;
  });
  const group = new THREE.Group();
  group.name = 'map:club';
  group.add(cones(club, mine, meta), screens(club, mine), lasers(club, mine), beams(club));
  for (const o of group.children) {
    o.matrixAutoUpdate = false;
    o.frustumCulled = false;
  }
  return group;
}

/** Every frame. `now`: where the music is (ClubMusic.now). */
export function updateClub(now: ClubNow, dark: ClubPlan['dark'], dt: number) {
  const l = live;
  if (!l) return;
  const u = clubUniforms, calm = still?.matches ? 0 : 1, { clock, t: at0 } = now;
  let fx = SILENT;
  if (now.song) {
    fx = fxOf.get(now.song) ?? SILENT;
    if (fx === SILENT) fxOf.set(now.song, (fx = new Fx(now.song)));
    const drift = (clock - at0 - l.epoch) / BAR;
    if (Math.abs(drift - Math.round(drift)) > 0.01) l.epoch = clock - at0;
  }
  if (clock < l.epoch) l.epoch = clock; // (another room: its clock starts over, and there may be no song yet)
  // The power: gone at once, back at once with the slam
  if (dark && clock >= dark[0] && clock < dark[1]) l.steady = l.moving = Math.max(0, Math.min(l.steady, l.moving, 1) - dt / DIES);
  else if (dark && clock >= dark[1]) (l.steady = AFTER), (l.moving = HARDER * (1 + 0.45 * Math.exp((dark[1] - clock) / 1.5)));
  else (l.steady = Math.min(1, l.steady + dt / RETURNS)), (l.moving = l.moving > 1 ? 1 : Math.min(1, l.moving + dt / RETURNS));
  const p = l.moving, [low, lift] = dark && clock >= dark[1] ? PULSE_AFTER : PULSE;
  const t = at0;
  const kick = fx.at('kick', t), show = fx.at('show', t, 0.5), rise = fx.at('rise', t);
  l.bass += (fx.at('bass', t) - l.bass) * Math.min(1, dt * 7);
  l.cones.value.set(kick, l.bass * Math.sin(t * TAU * 27), fx.at('clap', t));
  // The light swells with the kick, with a softer edge than the kick has, and sinks back; quiet parts breathe slowly
  const swell = (kick + fx.at('kick', t - 0.02) + fx.at('kick', t - 0.04)) / 3, drive = 0.3 + 0.7 * show, beat = clock - l.epoch, turn = (TAU * beat) / (BAR * 2);
  const level = low + lift * swell * drive + (1 - show) * 0.1 * (1 + Math.sin(turn / 2)), lean = 0.3 * drive * Math.cos(turn);
  u.uClubMove.value.set(p * (1 + calm * (level * (1 - lean) - 1)) - 1, p * (1 + calm * (level * (1 + lean) - 1)) - 1, p * (1 + calm * (0.3 * l.bass + 0.24 * swell * drive - 0.22)) - 1);
  u.uClubOut.value = 1 - l.steady;
  u.uClubDark.value = 1 - Math.min(1, p);
  u.uClubTurn.value.set(turn % TAU, calm * (0.45 + 0.55 * show));
  for (let i = 0; i < 8; i++) u.uClubKicks.value[i] = p * (0.32 + 1.15 * (calm ? fx.at('kick', t - i * 0.045) * 0.85 + 0.15 * show : 0.6));
  const real = performance.now() / 1000;
  u.uClubDrift.value.set((real * 0.011) % 1, (real * 0.006) % 1, (-real * 0.013) % 1, (real * 0.017) % 1);
  u.uClubThick.value = 1.25;
  // The bars jump up with the music and sink back; a cap stays at the top a moment
  for (let i = 0; i < 10; i++) {
    const v = fx.at(BANDS[i]!, t);
    l.bars[i] = Math.max(v, l.bars[i]! - dt * 2.6);
    l.peaks[i] = Math.max(l.bars[i]!, l.peaks[i]! - dt * 0.55);
  }
  l.on.value = Math.min(1, p);
  // Spotlights: each walks its own round, from place to place in a bar and a half, and rests for half of one
  const at = calm ? beat / (BAR * 2) : 0;
  l.club.spots.forEach((s, i) => {
    if (i >= SPOTS) return;
    const n = s.to.length, f = at + i * 0.37, k = Math.floor(f), w = Math.min(1, (f - k) * 1.33), e = w * w * (3 - 2 * w);
    const a = s.to[k % n]!, b = s.to[(k + 1) % n]!;
    u.uClubSpotDir.value[i]!.set(a[0] + (b[0] - a[0]) * e - s.p[0], -s.p[1], a[1] + (b[1] - a[1]) * e - s.p[2]).normalize();
  });
  u.uClubSpotCol.value.set(1, 0.5, 0.72).multiplyScalar((0.55 + 0.95 * show) * (calm ? 0.72 + 0.6 * swell : 0.9) * p);
  l.laser.uAt.value = calm ? beat / BAR : 0;
  l.laser.uPulse.value = calm * swell;
  l.laser.uPower.value = Math.min(1, show ** 1.4 + rise * 0.25) * p;
}

/** Soft clouds that repeat without a seam. */
function noise(): THREE.DataTexture {
  const N = 64, d = new Uint8Array(N * N);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const sum = new Float32Array(N * N);
  for (const [cells, k] of [[4, 0.5], [8, 0.3], [16, 0.2]] as const) {
    const g = Array.from({ length: cells * cells }, rnd);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = (x / N) * cells, fy = (y / N) * cells, ix = Math.floor(fx), iy = Math.floor(fy);
      const s = (v: number) => v * v * (3 - 2 * v), ax = s(fx - ix), ay = s(fy - iy);
      const v = (a: number, b: number) => g[(b % cells) * cells + (a % cells)]!;
      sum[y * N + x]! += k * ((v(ix, iy) * (1 - ax) + v(ix + 1, iy) * ax) * (1 - ay) + (v(ix, iy + 1) * (1 - ax) + v(ix + 1, iy + 1) * ax) * ay);
    }
  }
  for (let i = 0; i < d.length; i++) d[i] = 255 * Math.min(1, Math.max(0, (sum[i]! - 0.2) / 0.6));
  const t = new THREE.DataTexture(d, N, N, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** The speaker cones: a round frame, a paper cone sunk into it, a dome in the middle. */
function cones(club: ClubDef, l: Live, meta: Promise<LightmapMeta | null>): THREE.InstancedMesh {
  const profile: [r: number, z: number, shade: number][] = [[1, 0, 0.5], [1, 0.06, 1], [0.9, 0.075, 1.05], [0.86, 0.06, 0.45], [0.78, 0.066, 0.5], [0.7, 0.052, 0.34], [0.3, 0.012, 0.22], [0.27, 0.03, 0.6], [0.15, 0.05, 0.75], [0, 0.056, 0.85]];
  const g = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), 24);
  g.rotateX(Math.PI / 2); // the lathe's axis (Y) becomes the way it faces (Z)
  const pos = g.getAttribute('position'), nrm = g.getAttribute('normal'), col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const shade = profile[i % profile.length]![2] * (0.75 + 0.45 * nrm.getY(i)) * 0.105;
    col.set([shade, shade, shade * 1.15], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('uv');
  const small = new Float32Array(club.woofers.map((w) => (w.r < 0.33 ? 1 : 0)));
  g.setAttribute('aSmall', new THREE.InstancedBufferAttribute(small, 1));
  const share = new THREE.InstancedBufferAttribute(new Float32Array(club.woofers.length), 1);
  g.setAttribute('aShare', share);
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uCone: l.cones, uClubMoveV: clubUniforms.uClubMove, uClubOutV: clubUniforms.uClubOut, uClubDarkV: clubUniforms.uClubDark });
    shader.vertexShader = 'uniform float uClubDarkV;\nattribute float aSmall;\nattribute float aShare;\nuniform vec3 uCone;\nuniform vec3 uClubMoveV;\nuniform float uClubOutV;\n' + shader.vertexShader
      .replace('#include <color_vertex>', /* glsl */ `#include <color_vertex>
  float give = 1.0 - smoothstep(0.62, 0.84, length(position.xy)); // the frame stays put
  vColor.rgb *= max(0.05, 1.0 + aShare * (instanceMatrix[3].x < 0.0 ? uClubMoveV.x : uClubMoveV.y) - uClubOutV * (1.0 - aShare)) * (1.0 + 0.5 * give * uCone.x * (1.0 - aSmall)) * mix(vec3(1.0), vec3(0.3, 0.42, 0.64), uClubDarkV);`)
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
  transformed.z += give * mix(uCone.x * 0.105 + uCone.y * 0.014, uCone.z * 0.05 + uCone.y * 0.01, aSmall);`);
  };
  mat.customProgramCacheKey = () => 'club-cones';
  const mesh = new THREE.InstancedMesh(g, mat, club.woofers.length);
  mesh.name = 'map:club:cones';
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color(0.4, 0.2, 0.3);
  club.woofers.forEach((w, i) => {
    q.setFromAxisAngle(up, w.axis === 2 ? (w.out > 0 ? 0 : Math.PI) : (w.out * Math.PI) / 2);
    mesh.setMatrixAt(i, m.compose(new THREE.Vector3(...w.p), q, new THREE.Vector3(w.r, w.r, 0.55 + w.r)));
    mesh.setColorAt(i, c);
  });
  void meta.then((b) => {
    if (!b?.woofers) return;
    b.woofers.forEach(([r = 0, gr = 0, bl = 0, s = 0], i) => {
      mesh.setColorAt(i, c.setRGB(r * 3, gr * 3, bl * 3));
      share.array[i] = s;
    });
    share.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
  });
  return mesh;
}

const OUT = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';

/** The equalizer: low notes on the viewer's left, high on the right, the column of light between them. */
function screens(club: ClubDef, l: Live): THREE.Mesh {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (const s of club.screens)
    for (const half of [0, 1]) {
      // From the viewer's left to right
      const a = half ? s.x0 : -s.x1, b = half ? s.x1 : -s.x0, z = s.z + s.out * 0.02, n = pos.length / 3;
      for (const [x, k] of [[a, half * 5], [b, half * 5 + 5]] as const) for (const [y, v] of [[s.y0, 0], [s.y1, 1]] as const) {
        pos.push(x * s.out, y, z);
        uv.push(k, v);
      }
      idx.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uBars: { value: l.bars }, uPeaks: { value: l.peaks }, uOn: l.on, uLow: { value: PINK }, uHigh: { value: HOT } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uBars[10];
      uniform float uPeaks[10];
      uniform vec3 uLow, uHigh;
      uniform float uOn;
      const float ROWS = 16.0;
      // 1 inside a box of half size h round the middle of each cell, its edge one pixel soft
      float cell(float x, float h, float w) { return clamp((h - abs(fract(x) - 0.5)) / w + 0.5, 0.0, 1.0); }
      void main() {
        vec2 px = max(fwidth(vec2(vUv.x, vUv.y * ROWS)), vec2(1e-4));
        float far = clamp(max(px.x, px.y) * 1.6 - 0.35, 0.0, 1.0); // too small to tell cells apart: their average
        float block = mix(cell(vUv.x, 0.4, px.x) * cell(vUv.y * ROWS, 0.34, px.y), 0.54, far);
        int b = int(clamp(vUv.x, 0.0, 9.99));
        float row = min(floor(vUv.y * ROWS), ROWS - 1.0);
        float on = clamp(uBars[b] * ROWS - row, 0.0, 1.0);
        float cap = 1.0 - step(0.5, abs(row - floor(min(uPeaks[b] * ROWS, ROWS - 1.0))));
        float h = row / (ROWS - 1.0);
        vec3 c = mix(uLow, uHigh, h * h * 0.9);
        gl_FragColor = vec4(c * block * max(max(on, cap * 0.75), 0.045) * uOn, 1.0);${OUT}
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'map:club:screens';
  return mesh;
}

/** Thin beams across the top of the room. Where each one ends is worked out in the vertex shader. */
function lasers(club: ClubDef, l: Live): THREE.Mesh {
  const from: number[] = [], aim: number[] = [], kind: number[] = [];
  club.lasers.forEach((e, k) => {
    for (let i = 0; i < e.n; i++) for (const dot of [0, 1]) {
      from.push(...e.p);
      aim.push(THREE.MathUtils.degToRad(e.yaw), THREE.MathUtils.degToRad(e.pitch), THREE.MathUtils.degToRad(e.spread * (e.n > 1 ? i / (e.n - 1) - 0.5 : 0)));
      kind.push(dot, k * 1.7);
    }
  });
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0], 3));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  g.setAttribute('aFrom', new THREE.InstancedBufferAttribute(new Float32Array(from), 3));
  g.setAttribute('aAim', new THREE.InstancedBufferAttribute(new Float32Array(aim), 3));
  g.setAttribute('aKind', new THREE.InstancedBufferAttribute(new Float32Array(kind), 2));
  g.instanceCount = kind.length / 2;
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...l.laser, uLo: clubUniforms.uClubRoomLo, uHi: clubUniforms.uClubRoomHi, uNoise: clubUniforms.uClubNoise, uDrift: clubUniforms.uClubDrift, uColor: { value: new THREE.Color(0xff2a6d) } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aFrom, aAim;
      attribute vec2 aKind;
      uniform float uAt, uPx;
      uniform vec3 uLo, uHi;
      varying vec3 vP;
      varying vec2 vQ;
      varying float vDot, vThin, vTurn;
      void main() {
        // The fan opens and closes over four bars, swings over eight, rides up and down over two
        float yaw = aAim.x + aAim.z * (0.62 + 0.38 * sin(uAt * 1.571 + aKind.y)) + 0.26 * sin(uAt * 0.785 + aKind.y);
        float pitch = aAim.y + 0.075 * sin(uAt * 3.142 + aKind.y * 2.0 + aAim.z * 2.0);
        // Every other beam has every other beat
        vTurn = 0.5 + 0.5 * cos(3.14159 * (floor(uAt * 4.0) + smoothstep(0.0, 0.25, fract(uAt * 4.0)) + float(gl_InstanceID / 2)));
        vec3 d = vec3(-sin(yaw) * cos(pitch), sin(pitch), -cos(yaw) * cos(pitch));
        vec3 t3 = (mix(uLo, uHi, step(0.0, d)) - aFrom) / (d + vec3(1e-5));
        vec3 end = aFrom + d * min(t3.x, min(t3.y, t3.z));
        vDot = aKind.x;
        vQ = position.xy;
        vec3 p;
        if (vDot > 0.5) {
          // The spot of light where it lands
          p = end - d * 0.06;
          vec3 v = normalize(cameraPosition - p), r = normalize(cross(vec3(0.0, 1.0, 0.0), v));
          float s = max(0.085, 2.2 * uPx * distance(cameraPosition, p));
          vQ.x = position.x * 2.0 - 1.0;
          p += (r * vQ.x + cross(v, r) * vQ.y) * s;
          vThin = 1.0;
        } else {
          p = mix(aFrom, end, position.x);
          float dist = distance(cameraPosition, p), px = 1.6 * uPx * dist;
          float w = max(0.016, px); // never thinner than the screen can draw: dimmer instead
          vThin = 0.016 / w;
          p += normalize(cross(d, cameraPosition - p)) * w * position.y;
        }
        vP = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uPower;
      uniform vec3 uColor;
      uniform sampler2D uNoise;
      uniform vec4 uDrift;
      varying vec3 vP;
      varying vec2 vQ;
      varying float vDot, vThin, vTurn;
      uniform float uPulse;
      void main() {
        float a;
        if (vDot > 0.5) a = exp(-4.0 * dot(vQ, vQ)) * 0.8;
        else {
          float haze = texture2D(uNoise, vP.xz * 0.16 + uDrift.xy * 3.0 + vP.y * 0.1).r;
          a = exp(-3.0 * vQ.y * vQ.y) * (0.35 + 0.65 * haze) * (1.0 - 0.45 * vQ.x) * sqrt(vThin) * 0.62;
        }
        gl_FragColor = vec4(uColor * a * uPower * (0.35 + vTurn * (0.75 + 0.7 * uPulse)), 1.0);${OUT}
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'map:club:lasers';
  mesh.renderOrder = 3;
  const size = new THREE.Vector2();
  mesh.onAfterRender = (r, _s, cam) => {
    r.getDrawingBufferSize(size);
    l.laser.uPx.value = 1 / ((cam as THREE.PerspectiveCamera).projectionMatrix.elements[5]! * Math.max(1, size.y));
  };
  return mesh;
}

/**
 * The spotlights' beams: soft cones, faint enough to see through. They run on into the ground, which cuts them off, so the
 * foot of each is exactly the pool of light it makes (both the same width: ClubShader's clubSpots).
 */
function beams(club: ClubDef): THREE.Mesh {
  const N = 40, pos: number[] = [], idx: number[] = [];
  club.spots.slice(0, SPOTS).forEach((_, s) => {
    const base = pos.length / 3;
    for (let i = 0; i <= N; i++) for (const v of [0, 1]) pos.push((i / N) * TAU, v, s);
    for (let i = 0; i < N; i++) { const a = base + i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uPos: clubUniforms.uClubSpotPos, uDir: clubUniforms.uClubSpotDir, uCol: clubUniforms.uClubSpotCol, uNoise: clubUniforms.uClubNoise, uDrift: clubUniforms.uClubDrift, uLow: { value: Math.min(0, ...club.fog.floors.map((f) => f[0])) }, uPit: clubUniforms.uClubPit, uPitY: clubUniforms.uClubPitY },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform vec3 uPos[${SPOTS}], uDir[${SPOTS}];
      uniform float uLow;
      varying vec3 vP, vN;
      varying float vL;
      void main() {
        int s = int(position.z + 0.5);
        vec3 d = uDir[s], a = normalize(cross(d, vec3(0.0, 0.0, 1.0))), b = cross(d, a);
        // To a metre under the lowest floor: a slanted beam's near edge has to get there too
        float len = (uPos[s].y - uLow + 1.0) / max(-d.y, 0.2);
        vec3 out1 = a * cos(position.x) + b * sin(position.x);
        vL = position.y * len;
        vP = uPos[s] + d * vL + out1 * (0.1 + vL * 0.139);
        vN = out1;
        gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uCol;
      uniform sampler2D uNoise;
      uniform vec4 uDrift, uPit;
      uniform float uPitY;
      varying vec3 vP, vN;
      varying float vL;
      void main() {
        vec3 v = normalize(cameraPosition - vP);
        float soft = abs(dot(normalize(vN), v));
        float haze = texture2D(uNoise, vP.xz * 0.12 + vP.y * 0.07 + uDrift.xy * 2.0).r;
        float near = smoothstep(0.4, 2.5, distance(cameraPosition, vP)); // walking into one: it opens up round you
        float thin = 1.0 / (1.0 + vL * vL * 0.05); // spread wider, fainter; never quite gone before the floor
        // The last bit melts into the pool of light on the floor (no hard line where the two meet)
        bool pit = vP.x > uPit.x && vP.x < uPit.y && vP.z > uPit.z && vP.z < uPit.w;
        float foot = mix(0.45, 1.0, smoothstep(0.0, 1.1, vP.y - (pit ? uPitY : 0.0)));
        gl_FragColor = vec4(uCol * soft * soft * thin * foot * (0.4 + 0.6 * haze) * near * 0.1, 1.0);${OUT}
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'map:club:beams';
  mesh.renderOrder = 2;
  return mesh;
}
