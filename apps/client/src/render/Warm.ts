import * as THREE from 'three';
import { lightNow } from './ShotLights.ts';

/**
 * Nothing may be built in the middle of a match. The first time a shader is needed the whole game stands still while it
 * is built (0.03-0.15 s for one of the big ones), and it happens again for each new thing that turns up: the first splash,
 * the first killcam, the first smoke. So while the loading tablet is still up:
 *   1. `buildShaders`: every material gets everything that will ever be added to it (lights, fog, water), then is built,
 *      hidden things too
 *   2. `drawOnce`: all of it is really drawn once, a couple of pixels small. That uploads its pictures and shapes, and on
 *      a Mac it's when the graphics card gets its own version of the shader (Metal only builds that for a real draw)
 * It only knows what is in the scene: things that turn up later need a stand-in that stays there, hidden (RemotePlayers
 * keeps one player; their shaders are also thrown away when the last thing using them goes).
 */
export async function buildShaders(gl: THREE.WebGLRenderer, ...views: { scene: THREE.Scene; camera: THREE.Camera }[]) {
  for (const v of views) lightNow(v.scene);
  await Promise.all(views.map((v) => gl.compileAsync(v.scene, v.camera)));
}

const size = new THREE.Vector2();
/** Runs `draw` with everything in the scenes showing: hidden things, things out of view and those with nothing in them yet. */
export function drawOnce(gl: THREE.WebGLRenderer, scenes: THREE.Scene[], draw: () => void) {
  const undo: (() => void)[] = [];
  for (const s of scenes)
    s.traverse((o) => {
      if (!o.visible) { o.visible = true; undo.push(() => { o.visible = false; }); }
      if (o.frustumCulled) { o.frustumCulled = false; undo.push(() => { o.frustumCulled = true; }); }
      const im = o as THREE.InstancedMesh;
      if (im.isInstancedMesh && im.count === 0) { im.count = 1; undo.push(() => { im.count = 0; }); }
      // (a draw of nothing is left out by the graphics card's driver, and its shader is then built at the first real one)
      const g = im.geometry as THREE.InstancedBufferGeometry | undefined, range = g?.drawRange;
      if (g?.isInstancedBufferGeometry && g.instanceCount === 0) { g.instanceCount = 1; undo.push(() => { g.instanceCount = 0; }); }
      if (range?.count === 0) { range.count = 3; undo.push(() => { range.count = 0; }); }
    });
  gl.getSize(size);
  gl.setViewport(0, 0, 2, 2);
  try {
    draw();
  } finally {
    gl.setViewport(0, 0, size.x, size.y);
    for (const f of undo) f();
  }
}
