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

/** True while a gun with a scope or a sight is in hand (the game then captures the scene). */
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

/**
 * The eyepiece at the scope's magnification. `rear` = the bounds of its glass (gun space). `sight`: a scope you aim through all the time
 * (the Combat 2x): its glass has its own shape, and it bends more, by how far you look from the aim point.
 */
export function scopeLensMaterial(zoom: number, rear: THREE.Box3, sight = false): THREE.ShaderMaterial {
  const half = rear.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uZoom: { value: zoom },
      uSight: { value: sight ? 1 : 0 },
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
      uniform float uZoom, uSight;
      varying vec2 vLocal;
      void main() {
        // The baked glass is a rectangle on the eyepiece face: keep only the octagon inside it, matching the low-poly
        // scope tube (8 sides, a corner at the top; owner: no square patch, follow the tube).
        const float SECT = 6.2831853 / 8.0;
        float a = atan(vLocal.y, vLocal.x) - (1.5707963 + 0.5 * SECT);
        float m = mod(a + 0.5 * SECT, SECT) - 0.5 * SECT;
        if (uSight < 0.5 && length(vLocal) * cos(m) > cos(0.5 * SECT)) discard;
        // Mostly a flat zoom with a hint of curve (owner, 2026-12-13), a little colour fringe and a rim vignette.
        // (a sight: r = 1 at 26% of the screen's height, however small the glass: owner, "it was just right")
        float r = uSight > 0.5 ? length(gl_FragCoord.xy - 0.5 * uRes) / (0.26 * uRes.y) : min(length(vLocal), 1.1);
        vec2 off = (gl_FragCoord.xy / uRes - 0.5) / uZoom * (1.0 - mix(0.06, 0.28, uSight) * r * r);
        vec2 fringe = off * mix(0.004, 0.012, uSight) * r * r;
        vec3 col = vec3(texture2D(tScene, 0.5 + off + fringe).r, texture2D(tScene, 0.5 + off).g, texture2D(tScene, 0.5 + off - fringe).b);
        col *= 1.0 - 0.6 * smoothstep(0.62, 1.05, r);
        gl_FragColor = vec4(mix(col, col * vec3(0.95, 0.98, 1.0), 0.5), 1.0);
      }`,
    toneMapped: false,
  });
}

/**
 * A sight's window (1×): the same copy, unmagnified, so what you see through it has the sight's housing but not the gun's own
 * sights. A hair of refraction at the rim, a cool tint, and a sky reflection that shows from the side and nearly goes when you look
 * straight through (owner: glass, not a cut-out).
 */
export function sightGlassMaterial(glass: THREE.Box3): THREE.ShaderMaterial {
  const half = glass.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uCenter: { value: glass.getCenter(new THREE.Vector3()) },
      uHalf: { value: new THREE.Vector2(Math.max(half.x, 1e-4), Math.max(half.y, 1e-4)) },
    },
    vertexShader: /* glsl */ `
      uniform vec3 uCenter;
      uniform vec2 uHalf;
      varying vec2 vLocal;   // -1..1 across the glass
      varying vec3 vViewN;
      varying vec3 vViewPos;
      void main() {
        vLocal = (position.xy - uCenter.xy) / uHalf;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = mv.xyz;
        vViewN = normalMatrix * normal;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tScene;
      uniform vec2 uRes;
      varying vec2 vLocal;
      varying vec3 vViewN;
      varying vec3 vViewPos;
      void main() {
        float r = length(vLocal);
        vec2 refr = vLocal * 0.0035 * r * r * r * vec2(uRes.y / uRes.x, 1.0);
        vec3 col = texture2D(tScene, gl_FragCoord.xy / uRes - refr).rgb * vec3(0.94, 0.985, 1.0);
        float fres = pow(1.0 - abs(dot(normalize(vViewN), normalize(-vViewPos))), 3.0);
        col *= 1.0 - 0.3 * smoothstep(0.55, 1.08, r);
        vec3 sky = mix(vec3(0.5, 0.6, 0.72), vec3(0.95, 0.97, 1.0), smoothstep(-0.7, 0.9, vLocal.y));
        float glint = smoothstep(0.22, 0.0, abs((vLocal.x + vLocal.y) * 0.7 - 0.45));
        col += sky * (0.035 + 0.5 * fres) + glint * (0.025 + 0.3 * fres);
        gl_FragColor = vec4(col, 1.0);
      }`,
    toneMapped: false,
  });
}

/** Lenses nobody sees, kept with the gun in your hands: the first scope or sight you pick up doesn't stop the game (render/Warm.ts). */
export function lensStandIns(): THREE.Mesh[] {
  const box = new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(1, 1, 1));
  return [scopeLensMaterial(1, box), sightGlassMaterial(box)].map((material) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01), material);
    m.visible = false;
    return m;
  });
}
