import * as THREE from 'three';
import type { CityDef } from '@blockops/shared';

/**
 * A night city round a map (`map.city`): scenery only, never baked or collided. The map stands on a hill; to the west
 * the ground drops to the roofs of the old town, then a river with a bridge, then the towers of downtown on the far
 * bank. North, south and east, towers stand close enough to show over the map's walls.
 *
 *   buildings   boxes with lit windows, roof lights and red beacons, the bridge too (1 instanced draw)
 *   ground      streets, river and the lights' reflections in it (1 draw)
 *   cars        head and tail lights along the banks and over the bridge, moved on the GPU (1 instanced draw)
 *
 * Unlit, no fog (its own haze instead), no work per frame but one clock. Windows fade to their average colour where they
 * get smaller than a pixel, so the skyline doesn't sparkle when you turn.
 */

/** River (m, west of the centre) and how far out anything stands. */
const RIVER: [number, number] = [-206, -134];
const REACH = 345;
const BRIDGE_Z = -58;

const clock = { value: 0 };
const tick = () => { clock.value = (performance.now() / 1000) % 3600; };

/** Stable pseudo-random numbers: the same city every time. */
const rng = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

export function buildCity(def: CityDef): THREE.Group {
  const group = new THREE.Group();
  group.name = 'map:city';
  group.add(buildings(def), ground(def), cars(def));
  for (const o of group.children) {
    o.frustumCulled = false;
    o.renderOrder = 1; // after the map: most of it is behind walls
    o.matrixAutoUpdate = false;
    o.onAfterRender = tick; // (the flashlights take over onBeforeRender on everything in the map)
  }
  return group;
}

const HAZE = /* glsl */ `
  vec3 haze(vec3 c, float d) { return mix(c, vec3(0.030, 0.021, 0.046), smoothstep(90.0, 400.0, d) * 0.62); }`;

function buildings(def: CityDef): THREE.Mesh {
  const rnd = rng(41);
  const pos: number[] = [], size: number[] = [], look: number[] = [];
  /** kind: 0 = homes (windows lit one by one), 1 = offices (whole floors lit), 2 = plain (bridge, spires). */
  const add = (x: number, z: number, w: number, h: number, d: number, kind: number, base = def.ground, crown = 0) => {
    if (Math.hypot(x, z) > REACH) return;
    pos.push(x, base, z); size.push(w, h, d); look.push(rnd() * 97, kind, crown);
  };
  const G = def.ground;
  // Old town below the terrace: roofs you look down on, a few taller ones to break the line
  for (let x = -62; x > RIVER[1] + 14; x -= 18)
    for (let z = -200; z <= 200; z += 20) {
      const n = rnd() < 0.55 ? 2 : 1;
      for (let k = 0; k < n; k++) {
        const w = 11 + rnd() * 3, d = n > 1 ? 7 + rnd() : 14 + rnd() * 3;
        const far = Math.min(1, Math.max(0, (-x - 60) / 60));
        const h = 9 + rnd() * 11 + (rnd() < 0.16 ? 10 + rnd() * 9 : 0) + (Math.abs(z) > 90 ? rnd() * 22 * far : 0);
        add(x + rnd() - 0.5, z + (n > 1 ? (k ? 4.4 : -4.4) : 0), w, h, d, rnd() < 0.8 ? 0 : 1);
        if (rnd() < 0.5) add(x + rnd() * 5 - 2.5, z + (n > 1 ? (k ? 4.4 : -4.4) : 0), 2.5 + rnd() * 2, 2 + rnd() * 1.5, 2.5, 2, G + h); // a hut on the roof
      }
    }
  // Downtown on the far bank: tallest in the middle, falling away to the sides
  for (let row = 0; row < 5; row++)
    for (let z = -230; z <= 230; z += 21) {
      const x = RIVER[0] - 16 - row * 25 + (rnd() - 0.5) * 6;
      const mid = Math.exp(-((z - 18) ** 2) / (2 * 75 ** 2));
      const h = 24 + rnd() * 26 + mid * (22 + rnd() * 62) * (0.55 + row * 0.16);
      const w = 13 + rnd() * 6, d = 13 + rnd() * 5, kind = rnd() < 0.45 ? 0 : 1;
      const step = h > 62 && rnd() < 0.6;
      add(x, z, w, step ? h * 0.72 : h, d, kind, G, !step && h > 74 ? 1 + Math.floor(rnd() * 3) : 0);
      if (step) add(x, z, w * 0.68, h * 0.28, d * 0.68, kind, G + h * 0.72, h > 78 ? 1 + Math.floor(rnd() * 3) : 0);
    }
  // The landmark: three setbacks and a spire
  for (const [w, y, h] of [[24, 0, 82], [18, 82, 34], [12, 116, 22], [2, 138, 26]] as const) add(RIVER[0] - 52, 22, w, h, w, w < 3 ? 2 : 1, G + y, w === 12 ? 1 : w < 3 ? 9 : 0);
  // Round the other three sides: close and tall enough to stand over the yard walls
  for (let a = -112; a <= 112; a += 9) {
    for (const ring of [0, 1]) {
      const t = ((a + ring * 4.5) * Math.PI) / 180, dist = (ring ? 150 : 92) + rnd() * 26;
      const x = Math.cos(t) * dist, z = Math.sin(t) * dist;
      if (Math.abs(x) < def.clear[0] + 12 && Math.abs(z) < def.clear[1] + 12) continue;
      const h = -G + (ring ? 34 + rnd() * 52 : 10 + rnd() * 34);
      add(x, z, 15 + rnd() * 7, h, 15 + rnd() * 7, rnd() < 0.55 ? 0 : 1, G, h > 92 ? 1 + Math.floor(rnd() * 3) : 0);
    }
  }
  // The bridge: a deck on two towers
  const bw = RIVER[1] - RIVER[0] + 16, bx = (RIVER[0] + RIVER[1]) / 2;
  add(bx, BRIDGE_Z, bw, 1.4, 7, 2, G + 11);
  for (const x of [bx - 20, bx + 20]) for (const s of [-1, 1]) add(x, BRIDGE_Z + s * 4.2, 2.2, 42, 1.6, 2, G - 1, 9);
  for (const x of [bx - 20, bx + 20]) for (const y of [24, 36]) add(x, BRIDGE_Z, 1.6, 1.6, 8.4, 2, G + y);

  const geo = new THREE.InstancedBufferGeometry();
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  geo.index = box.index;
  geo.setAttribute('position', box.getAttribute('position'));
  geo.setAttribute('normal', box.getAttribute('normal'));
  geo.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(new Float32Array(size), 3));
  geo.setAttribute('aLook', new THREE.InstancedBufferAttribute(new Float32Array(look), 3));
  geo.instanceCount = pos.length / 3;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: clock, uGround: { value: G } },
    vertexShader: /* glsl */ `
      attribute vec3 aPos; attribute vec3 aSize; attribute vec3 aLook;
      varying vec2 vWall; varying float vY; varying float vDist; varying float vTopY;
      flat varying vec2 vCount; flat varying vec3 vLook; flat varying float vSide; flat varying float vShade;
      void main() {
        vec3 w = aPos + position * aSize;
        bool xSide = abs(normal.x) > 0.5;
        // Whole windows only: the wall is split into equal bays and floors
        float wide = xSide ? aSize.z : aSize.x;
        vWall = vec2((xSide ? position.z : position.x) + 0.5, position.y);
        vCount = vec2(max(1.0, floor(wide / 2.6)), max(1.0, floor(aSize.y / 3.4)));
        vY = w.y; vTopY = aPos.y + aSize.y - w.y; vLook = aLook;
        vSide = normal.y > 0.5 ? 1.0 : 0.0;
        vShade = xSide ? 1.0 : 0.72;
        vDist = length(w.xz);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uGround;
      varying vec2 vWall; varying float vY; varying float vDist; varying float vTopY;
      flat varying vec2 vCount; flat varying vec3 vLook; flat varying float vSide; flat varying float vShade;
      float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
      // Coverage of [lo, hi] at x for a pixel w wide: hard-edged up close, never aliased
      float band(float x, float lo, float hi, float w) { return clamp((x - lo) / w + 0.5, 0.0, 1.0) * clamp((hi - x) / w + 0.5, 0.0, 1.0); }
      ${HAZE}
      void main() {
        float seed = floor(vLook.x * 100.0), kind = vLook.y;
        vec3 wall = mix(vec3(0.010, 0.010, 0.018), vec3(0.020, 0.016, 0.024), hash(vec3(seed, 1.0, 2.0))) * vShade;
        // Street light climbing the lowest floors
        wall += vec3(0.075, 0.036, 0.012) * exp(-(vY - uGround) / 7.0) * vShade;
        vec3 c = wall;
        if (vSide > 0.5) c = vec3(0.012, 0.012, 0.018);
        else if (kind < 1.5) {
          vec2 g = vWall * vCount, cell = floor(g), f = fract(g), w = max(fwidth(g), vec2(1e-4));
          float open = band(f.x, 0.2, 0.8, w.x) * band(f.y, 0.28, 0.76, w.y);
          float one = hash(vec3(cell, seed));
          float lit = kind < 0.5 ? step(0.62, one) : step(0.58, hash(vec3(cell.y, seed, 5.0))) * step(0.22, one);
          float mean = kind < 0.5 ? 0.38 : 0.33;
          vec3 warm = vec3(1.0, 0.56, 0.22), cool = vec3(0.50, 0.66, 1.0);
          vec3 tone = kind < 0.5 ? mix(warm, vec3(1.0, 0.72, 0.45), hash(vec3(cell.yx, seed))) : mix(cool, warm, step(0.6, hash(vec3(seed, 3.0, 9.0))));
          float amount = open * lit * (0.35 + 0.65 * hash(vec3(cell, seed + 4.0)));
          // Smaller than a pixel: the average of all of them
          float small = smoothstep(0.45, 1.1, max(w.x, w.y));
          c += tone * mix(amount, 0.29 * mean * 0.67, small) * (kind < 0.5 ? 0.62 : 0.5);
          // A lit crown on some tall towers
          if (vLook.z > 0.5 && vLook.z < 4.0) {
            vec3 crown = vLook.z < 1.5 ? vec3(0.9, 0.92, 1.0) : vLook.z < 2.5 ? vec3(1.0, 0.10, 0.42) : vec3(0.10, 0.75, 0.80);
            c = mix(c, crown * 0.8, band(vTopY, 0.7, 1.9, max(fwidth(vTopY), 1e-3)));
          }
        } else if (vLook.z > 8.0) {
          // Red beacon: a slow swell, not a blink
          float on = 0.35 + 0.65 * smoothstep(-0.2, 0.9, sin(uTime * 1.3 + seed));
          c += vec3(1.0, 0.05, 0.04) * on * (1.0 - smoothstep(1.4, 2.0, vTopY));
        }
        gl_FragColor = vec4(haze(c, vDist), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'map:city-buildings';
  return mesh;
}

function ground(def: CityDef): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: clock },
    vertexShader: /* glsl */ `
      varying vec3 vW;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vW;
      float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
      float line(float x, float gap, float half_) { float d = abs(mod(x + gap * 0.5, gap) - gap * 0.5), w = fwidth(x); return clamp((half_ - d) / max(w, 0.01) + 0.5, 0.0, 1.0) * min(1.0, half_ * 2.0 / max(w, 0.01)); }
      ${HAZE}
      void main() {
        vec3 c;
        if (vW.x > ${RIVER[0].toFixed(1)} && vW.x < ${RIVER[1].toFixed(1)}) {
          // The river: every light on the far bank drawn out into a streak towards you, broken by ripples
          c = vec3(0.006, 0.008, 0.016);
          vec2 to = vW.xz - cameraPosition.xz;
          float bearing = to.y / max(-to.x, 1.0) * 150.0;
          float i = floor(bearing / 2.4), f = fract(bearing / 2.4);
          float on = step(0.45, hash(vec2(i, 3.0)));
          float ripple = noise(vec2(vW.x * 0.55 + uTime * 0.5, vW.z * 0.16 - uTime * 0.12));
          float edge = smoothstep(0.0, 0.3, f) * smoothstep(1.0, 0.7, f);
          float near_ = smoothstep(${RIVER[1].toFixed(1)}, ${RIVER[0].toFixed(1)}, vW.x);
          vec3 tone = mix(vec3(1.0, 0.52, 0.20), vec3(0.42, 0.58, 1.0), step(0.6, hash(vec2(i, 8.0))));
          c += tone * on * edge * smoothstep(0.35, 0.8, ripple) * (0.05 + 0.34 * near_ * near_) * (0.4 + 0.6 * hash(vec2(i, 5.0)));
        } else {
          c = vec3(0.010, 0.009, 0.013);
          // Street light between the blocks, brighter on the avenues
          float s = max(line(vW.z - 10.0, 20.0, 2.6), line(vW.x + 53.0, 18.0, 2.2));
          c += vec3(0.32, 0.15, 0.045) * s * (0.35 + 0.65 * noise(vW.xz * 0.16));
        }
        gl_FragColor = vec4(haze(c, length(vW.xz)), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(REACH * 2, REACH * 2).rotateX(-Math.PI / 2), mat);
  mesh.position.y = def.ground;
  mesh.updateMatrix();
  mesh.name = 'map:city-ground';
  return mesh;
}

function cars(def: CityDef): THREE.Mesh {
  const rnd = rng(17);
  const from: number[] = [], run: number[] = [], kind: number[] = [];
  /** A lane of cars from a to b (x, y, z), seen from the front (white) or from behind (red). */
  const lane = (a: [number, number, number], b: [number, number, number], n: number, speed: number, tail: number) => {
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    for (let k = 0; k < n; k++) {
      from.push(...a); run.push(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      kind.push((k + rnd() * 0.7) / n, (speed * (0.85 + rnd() * 0.3)) / len, tail);
    }
  };
  const y = def.ground + 1.2, [far, near] = RIVER;
  for (const [x, s] of [[near + 4, 1], [far - 4, 1]] as const) {
    lane([x, y, -240], [x, y, 240], 22, 11 * s, 0);
    lane([x + 4, y, 240], [x + 4, y, -240], 22, 12 * s, 1);
  }
  lane([near + 8, def.ground + 13.2, BRIDGE_Z - 1.8], [far - 8, def.ground + 13.2, BRIDGE_Z - 1.8], 7, 11, 1);
  lane([far - 8, def.ground + 13.2, BRIDGE_Z + 1.8], [near + 8, def.ground + 13.2, BRIDGE_Z + 1.8], 7, 11, 0);
  const geo = new THREE.InstancedBufferGeometry();
  const box = new THREE.BoxGeometry(1.5, 0.7, 1.5);
  geo.index = box.index;
  geo.setAttribute('position', box.getAttribute('position'));
  geo.setAttribute('aFrom', new THREE.InstancedBufferAttribute(new Float32Array(from), 3));
  geo.setAttribute('aRun', new THREE.InstancedBufferAttribute(new Float32Array(run), 3));
  geo.setAttribute('aKind', new THREE.InstancedBufferAttribute(new Float32Array(kind), 3));
  geo.instanceCount = from.length / 3;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: clock },
    vertexShader: /* glsl */ `
      uniform float uTime;
      attribute vec3 aFrom; attribute vec3 aRun; attribute vec3 aKind;
      varying vec3 vCol; varying float vDist;
      void main() {
        float t = fract(aKind.x + uTime * aKind.y);
        vec3 w = aFrom + aRun * t + position;
        vCol = (aKind.z > 0.5 ? vec3(0.85, 0.05, 0.03) : vec3(0.95, 0.85, 0.66)) * smoothstep(0.0, 0.03, t) * smoothstep(1.0, 0.97, t);
        vDist = length(w.xz);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vCol; varying float vDist;
      ${HAZE}
      void main() {
        gl_FragColor = vec4(haze(vCol, vDist), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'map:city-cars';
  return mesh;
}
