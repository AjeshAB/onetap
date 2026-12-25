import * as THREE from 'three';
import type { MapDef } from '@blockops/shared';

/** Cheap gradient sky dome + a soft sun disc (day), a crescent moon and blocky stars (night) or nothing (overcast night). One draw call, follows the camera. */
export function createSky(map: MapDef): THREE.Mesh {
  const sunDir = new THREE.Vector3(...map.sun.dir).normalize();
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      top: { value: new THREE.Color(map.sky.top) },
      horizon: { value: new THREE.Color(map.sky.horizon) },
      bottom: { value: new THREE.Color(map.sky.bottom) },
      sunDir: { value: sunDir },
      moonSide: { value: new THREE.Vector3().crossVectors(sunDir, new THREE.Vector3(0, 1, 0)).normalize() },
      // 0 = day (sun disc), 1 = clear night (moon + stars), 2 = overcast night (nothing but the gradient)
      night: { value: map.time === 'night' ? (map.overcast ? 2 : 1) : 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww; // push to far plane
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 top; uniform vec3 horizon; uniform vec3 bottom; uniform vec3 sunDir; uniform vec3 moonSide; uniform float night;
      varying vec3 vDir;
      void main() {
        float h = vDir.y;
        vec3 col = h > 0.0 ? mix(horizon, top, pow(h, 0.6)) : mix(horizon, bottom, pow(-h, 0.5));
        vec3 dir = normalize(vDir); // the dome is coarse: the interpolated direction is not unit length
        float s = max(dot(dir, sunDir), 0.0);
        if (night > 1.5) {
          // Overcast: cloud cover, nothing shows through
        } else if (night > 0.5) {
          // Crescent = a disc with a second, offset disc bitten out of it. Dim halo so it doesn't light the sky up.
          float disc = smoothstep(cos(0.050), cos(0.047), s);
          float bite = smoothstep(cos(0.046), cos(0.043), dot(dir, normalize(sunDir + moonSide * 0.03 + vec3(0.0, 0.012, 0.0))));
          float moon = disc * (1.0 - bite);
          // Stars: one sky cell in a few hundred is lit, so they come out as small squares.
          vec3 cell = floor(dir * 150.0);
          float h = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float star = step(0.9972, h) * smoothstep(0.02, 0.25, dir.y) * (1.0 - disc);
          col += vec3(0.92, 0.95, 1.0) * moon + vec3(0.25, 0.35, 0.6) * pow(s, 200.0) * 0.10 + vec3(0.8, 0.86, 1.0) * star * (0.35 + 0.65 * fract(h * 91.7));
        } else {
          col += vec3(1.0, 0.95, 0.8) * (pow(s, 900.0) * 2.0 + pow(s, 12.0) * 0.18);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 12), mat);
  sky.name = 'sky';
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  return sky;
}
