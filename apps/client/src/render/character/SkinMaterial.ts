import * as THREE from 'three';

/**
 * No see-through hairlines on skinned models. A skin is one small image with every face of the model side by side on it.
 * With smooth edges (MSAA) the graphics card colours a pixel a face only just touches by reading the image a little
 * PAST that face: often an empty spot, so the pixel was cut out and you saw the sky through a player's shoulder; or
 * someone else's pixel, a stray dash beside the head. So every face carries the patch it may read (`faceUv`,
 * CharacterGeometry.ts) and never reads outside it.
 */
type Shader = { vertexShader: string; fragmentShader: string };

/** `uv` held inside its own face's patch (shader code). */
export const inFace = (uv: string) => `clamp( ${uv}, vFaceUv.xy, vFaceUv.zw )`;

/** For a material's onBeforeCompile: reads the skin (and its glow) inside each face's patch only. */
export function keepInFaces(shader: Shader) {
  const chunk = THREE.ShaderChunk;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 faceUv;\nvarying vec4 vFaceUv;')
    .replace('#include <uv_vertex>', '#include <uv_vertex>\nvFaceUv = faceUv;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec4 vFaceUv;')
    .replace('#include <map_fragment>', chunk.map_fragment.replace('vMapUv', inFace('vMapUv')))
    .replace('#include <emissivemap_fragment>', chunk.emissivemap_fragment.replace('vEmissiveMapUv', inFace('vEmissiveMapUv')));
}

/** The material of anything wearing a skin: players, your own arms. */
export function skinMaterial(params: THREE.MeshLambertMaterialParameters): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ alphaTest: 0.5, ...params });
  m.onBeforeCompile = keepInFaces;
  m.customProgramCacheKey = () => 'skin'; // (materials patched on top, e.g. with flashlights, are told apart by this)
  return m;
}
