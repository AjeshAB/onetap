import * as THREE from 'three';

/**
 * Darkness desaturation (owner 2026-12-13): the darker a pixel, the less colourful it is, like night vision fading
 * colour first. Cheap by design: no extra render pass. It's appended to three.js's shared final-colour chunk once,
 * before any material compiles, so every built-in material (map, characters, guns, sky) does it at the very end of
 * its own fragment shader: one dot product and a mix per pixel.
 *
 * Works on the display colour (after the sRGB conversion), so "dark" means dark on screen.
 */

/** Below this on-screen luminance colour starts fading… */
export const DESAT_FROM = 0.32;
/** …reaching this much of its saturation at black (0 = grey, 1 = untouched). */
export const DESAT_MIN = 0.3;

const CHUNK = /* glsl */ `
{
  float darkLum = dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  float darkSat = mix( ${DESAT_MIN.toFixed(3)}, 1.0, smoothstep( 0.0, ${DESAT_FROM.toFixed(3)}, darkLum ) );
#ifdef CLUB // (a club's blackout stays a cool blue, owner 2026-12-22: ClubShader.ts)
  darkSat = mix( darkSat, 1.0, 0.75 * uClubDark );
#endif
  gl_FragColor.rgb = mix( vec3( darkLum ), gl_FragColor.rgb, darkSat );
}
`;

let installed = false;
export function installDarkDesat() {
  if (installed) return;
  installed = true;
  THREE.ShaderChunk.colorspace_fragment += CHUNK;
}

installDarkDesat();
