import * as THREE from 'three';

/**
 * The sniper scope's eyepiece as a lens (cheap, no second scene render; owner, 2026-12-13): right after the WORLD is
 * rendered (before the gun), the finished image is copied into a texture (`captureScene`, one GPU framebuffer copy, only
 * while a scoped gun is in hand), and the eyepiece shows that copy magnified around the screen centre. You see it while
 * aiming in; once fully aimed the scope overlay takes over (ADR-0005).
 */
let sceneTex: THREE.FramebufferTexture | null = null;
const shared = {
  tScene: { value: null as THREE.Texture | null },
  uRes: { value: new THREE.Vector2(1, 1) },
};
let inUse = false;
const tmpSize = new THREE.Vector2();

/** True while a gun with a scope is in hand (the game then captures the scene). */
export const lensActive = () => inUse;
export function setLensActive(on: boolean) {
  inUse = on;
}

/** Copy the world render (current framebuffer) into the lens texture. Call between world and viewmodel renders. */
export function captureScene(renderer: THREE.WebGLRenderer) {
  renderer.getDrawingBufferSize(tmpSize);
  const w = Math.max(1, Math.floor(tmpSize.x)), h = Math.max(1, Math.floor(tmpSize.y));
  if (!sceneTex || sceneTex.image.width !== w || sceneTex.image.height !== h) {
    sceneTex?.dispose();
    sceneTex = new THREE.FramebufferTexture(w, h);
    sceneTex.minFilter = sceneTex.magFilter = THREE.LinearFilter;
    shared.tScene.value = sceneTex;
  }
  shared.uRes.value.set(w, h);
  renderer.copyFramebufferToTexture(sceneTex);
}

/** The eyepiece at the scope's magnification. `rear` = the bounds of its glass (gun space). */
export function scopeLensMaterial(zoom: number, rear: THREE.Box3): THREE.ShaderMaterial {
  const half = rear.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uZoom: { value: zoom },
      uCenter: { value: rear.getCenter(new THREE.Vector3()) },
      uHalf: { value: new THREE.Vector2(Math.max(half.x, 1e-4), Math.max(half.y, 1e-4)) },
    },
    vertexShader: /* glsl */ `
      uniform vec3 uCenter;
      uniform vec2 uHalf;
      varying vec2 vLocal;   // -1..1 across the glass
      void main() {
        vLocal = (position.xy - uCenter.xy) / uHalf;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tScene;
      uniform vec2 uRes;
      uniform float uZoom;
      varying vec2 vLocal;
      void main() {
        // The baked glass is a rectangle on the eyepiece face: keep only the octagon inside it, matching the low-poly
        // scope tube (8 sides, a corner at the top; owner: no square patch, follow the tube).
        const float SECT = 6.2831853 / 8.0;
        float a = atan(vLocal.y, vLocal.x) - (1.5707963 + 0.5 * SECT);
        float m = mod(a + 0.5 * SECT, SECT) - 0.5 * SECT;
        if (length(vLocal) * cos(m) > cos(0.5 * SECT)) discard;
        // Mostly a flat zoom with a hint of curve (owner, 2026-12-13), a little colour fringe and a rim vignette.
        float r = min(length(vLocal), 1.1);
        vec2 off = (gl_FragCoord.xy / uRes - 0.5) / uZoom * (1.0 - 0.06 * r * r);
        vec2 fringe = off * 0.004 * r * r;
        vec3 col = vec3(texture2D(tScene, 0.5 + off + fringe).r, texture2D(tScene, 0.5 + off).g, texture2D(tScene, 0.5 + off - fringe).b);
        col *= 1.0 - 0.6 * smoothstep(0.62, 1.05, r);
        gl_FragColor = vec4(mix(col, col * vec3(0.95, 0.98, 1.0), 0.5), 1.0);
      }`,
    toneMapped: false,
  });
}

/** A lens nobody sees, kept with the gun in your hands: the first scope you pick up doesn't stop the game (render/Warm.ts). */
export function lensStandIn(): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01), scopeLensMaterial(1, new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(1, 1, 1))));
  m.visible = false;
  return m;
}
