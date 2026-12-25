import * as THREE from 'three';

/**
 * Rail attachments' visible effects, cheap enough for the M4 Air:
 *   laser beams  — thin additive boxes + a glowing dot where they hit (one instanced draw each), for everyone
 *   light cones  — other players' flashlights: a faint additive cone + lens glow in the air
 * The light they throw on the map itself is a shader term in the map materials (see ShotLights.ts).
 */
const MAX = 16;
const BEAM_W = 0.005;
const CONE_LEN = 8;
const CONE_R = 1.7;

export class Beams {
  readonly group = new THREE.Group();
  private beams: THREE.InstancedMesh;
  private dots: THREE.InstancedMesh;
  private cones: THREE.InstancedMesh;
  private glows: THREE.InstancedMesh;
  private nBeams = 0;
  private nCones = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private d = new THREE.Vector3();
  private c = new THREE.Color();
  private fwd = new THREE.Vector3(0, 0, 1);

  constructor() {
    const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false } as const;
    this.beams = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5), new THREE.MeshBasicMaterial({ ...additive, opacity: 0.7 }), MAX);
    this.dots = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial({ ...additive }), MAX);
    // Light shaft: a strip (x = across −1..1, y = along 0..1) that the shader turns to face the camera and widens like
    // a cone, with soft edges and a fade along its length (see shaftMaterial).
    const strip = new THREE.PlaneGeometry(2, 1, 1, 10).translate(0, 0.5, 0);
    this.cones = new THREE.InstancedMesh(strip, shaftMaterial(), MAX);
    this.glows = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshBasicMaterial({ ...additive, color: 0xfff6e6, opacity: 0.7 }), MAX);
    for (const im of [this.beams, this.dots, this.cones, this.glows]) {
      im.frustumCulled = false;
      im.count = 0;
      im.renderOrder = 5;
      this.group.add(im);
    }
    this.beams.setColorAt(0, this.c.set(0xffffff));
    this.dots.setColorAt(0, this.c.set(0xffffff));
  }

  begin() {
    this.nBeams = this.nCones = 0;
  }

  /** A laser from `from` to `to` (the hit point), with a dot there when it hit something. `thin`: thinner than usual (it starts right before your eyes). */
  laser(from: THREE.Vector3, to: THREE.Vector3, color: number, hit: boolean, dotScale = 1, thin = 1) {
    this.d.subVectors(to, from);
    const len = this.d.length();
    if (this.nBeams >= MAX || len < 1e-3) return; // (before it takes a place: a place not filled in shows an old beam, stuck in the air)
    const i = this.nBeams++;
    this.q.setFromUnitVectors(this.fwd, this.d.multiplyScalar(1 / len));
    this.m.compose(from, this.q, this.s.set(BEAM_W * thin, BEAM_W * thin, len));
    this.beams.setMatrixAt(i, this.m);
    this.beams.setColorAt(i, this.c.set(color));
    const r = hit ? 0.022 * dotScale : 0;
    this.m.compose(to, this.q, this.s.set(r, r, r));
    this.dots.setMatrixAt(i, this.m);
    this.dots.setColorAt(i, this.c.set(color));
  }

  /** Another player's flashlight: a soft light shaft from `from` along `dir` (unit), cut short at `hitDist` (a wall). */
  cone(from: THREE.Vector3, dir: THREE.Vector3, hitDist = Infinity) {
    if (this.nCones >= MAX) return;
    const i = this.nCones++;
    const len = Math.max(0.3, Math.min(CONE_LEN, hitDist));
    const r = CONE_R * (len / CONE_LEN); // same cone angle when shortened
    this.q.setFromUnitVectors(this.fwd, dir);
    this.m.compose(from, this.q, this.s.set(r, r, len));
    this.cones.setMatrixAt(i, this.m);
    this.m.compose(from, this.q, this.s.set(0.03, 0.03, 0.03));
    this.glows.setMatrixAt(i, this.m);
  }

  end() {
    this.beams.count = this.dots.count = this.nBeams;
    this.cones.count = this.glows.count = this.nCones;
    for (const im of [this.beams, this.dots, this.cones, this.glows]) {
      im.visible = im.count > 0;
      if (!im.visible) continue;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }
}

/**
 * Soft light shaft (the classic camera-facing beam): the strip is laid along the instance's +Z (length = its scale.z)
 * and turned around that axis to face the camera, widening from the lens like a cone (radius = scale.x at the end).
 * Fades across its width (no hard edges from any side) and along its length (no end cap), with a brighter core.
 */
function shaftMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0xfff1d8) }, uOpacity: { value: 0.32 } },
    vertexShader: /* glsl */ `
      varying float vLen;
      varying float vAcross;
      void main() {
        mat4 m = modelMatrix * instanceMatrix;
        vec3 o = (m * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 zAxis = mat3(m) * vec3(0.0, 0.0, 1.0);
        float len = length(zAxis);
        vec3 d = zAxis / len;
        float rad = length(mat3(m) * vec3(1.0, 0.0, 0.0));
        float t = position.y;
        vec3 p = o + d * (len * t);
        vec3 side = cross(d, normalize(cameraPosition - p));
        float sl = length(side);
        side = sl > 1e-3 ? side / sl : normalize(cross(d, vec3(0.0, 1.0, 0.0)));
        p += side * position.x * mix(rad * 0.05, rad, t);
        vLen = t;
        vAcross = position.x;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vLen;
      varying float vAcross;
      void main() {
        float along = pow(1.0 - vLen, 1.8) * smoothstep(0.0, 0.05, vLen);
        float w = 1.0 - vAcross * vAcross;
        float across = w * w + 0.6 * pow(w, 10.0);
        gl_FragColor = vec4(uColor, uOpacity * along * across);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}
