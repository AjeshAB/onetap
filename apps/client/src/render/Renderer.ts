import * as THREE from 'three';
import type { Quality } from '../ui/settings.ts';

/**
 * Owns the WebGLRenderer, resolution scaling and quality presets.
 *
 * Perf budget (MacBook Air M4 @ 60 Hz is THE target — see docs/PERFORMANCE.md):
 *  - Retina is 2× DPR. Rendering at full 2× is the #1 cost, so we cap the pixel ratio.
 *  - "auto" quality adjusts render scale from measured frame times (dynamic resolution). Below one dot of the picture to a dot of
 *    the page the effects get plainer first, then the picture coarser.
 */

interface Preset {
  maxPixelRatio: number;
  /** Fewer layers of see-through things: spray and mist. */
  plain: boolean;
  shadows: boolean;
  shadowSize: number;
}

const PRESETS: Record<Exclude<Quality, 'auto'>, Preset> = {
  high: { maxPixelRatio: 1.5, plain: false, shadows: true, shadowSize: 2048 },
  medium: { maxPixelRatio: 1.25, plain: false, shadows: true, shadowSize: 1024 },
  low: { maxPixelRatio: 1.0, plain: true, shadows: false, shadowSize: 512 },
};

/** "Auto": how much finer or coarser the picture gets at once, its coarsest (dots of the picture to a dot of the page), and how long all has to be smooth before it gets finer again (s). */
const STEP = { by: 0.125, least: 0.75, patience: 4, most: 120 } as const;

export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  private quality: Quality = 'auto';
  private preset: Preset = PRESETS.high;
  /** Current pixel ratio actually used. */
  pixelRatio = 1;
  private autoScale = 1.5;
  private slowFrames = 0;
  /** Of those, the ones that took more than two pictures of a 60 Hz screen. */
  private verySlow = 0;
  private sampleFrames = 0;
  /** Seconds without a slow frame, how many of them it takes to try a finer picture again, and how long ago the last try was. */
  private smooth = 0;
  private patience: number = STEP.patience;
  private tried = Infinity;
  /** Are the effects plainer now? (`Preset.plain`, or "Auto" at its lower steps.) */
  plain = false;
  onShadowConfig: (enabled: boolean, size: number) => void = () => {};

  constructor(canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: true, // killcam: the killer's see-through silhouette skips pixels where their body is visible
    });
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.NoToneMapping;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.gl.autoClear = false;
    this.gl.info.autoReset = false;
    window.addEventListener('resize', () => this.resize());
  }

  get maxAnisotropy(): number {
    return Math.min(8, this.gl.capabilities.getMaxAnisotropy());
  }

  setQuality(q: Quality) {
    this.quality = q;
    this.preset = q === 'auto' ? PRESETS.high : PRESETS[q];
    this.autoScale = Math.min(this.preset.maxPixelRatio, window.devicePixelRatio);
    this.plain = this.preset.plain;
    this.gl.shadowMap.enabled = this.preset.shadows;
    this.onShadowConfig(this.preset.shadows, this.preset.shadowSize);
    this.resize();
  }

  /** The picture exactly so many pixels high, whatever the window or the quality say (a video being made); null: as usual again. */
  fix(height: number | null) {
    this.fixed = height;
    this.resize();
  }
  private fixed: number | null = null;

  resize() {
    const target = this.quality === 'auto' ? this.autoScale : this.preset.maxPixelRatio;
    this.pixelRatio = this.fixed ? this.fixed / window.innerHeight : Math.min(window.devicePixelRatio, target);
    this.gl.setPixelRatio(this.pixelRatio);
    this.gl.setSize(window.innerWidth, window.innerHeight, false);
  }

  /**
   * Dynamic resolution for "auto": if >15% of the last 120 frames missed the 60 Hz budget, the picture gets a step coarser (two if it
   * is far too slow; at 1 to 1 the effects get plainer first); if everything was smooth for a while, a step finer. If that was too much for this machine, it waits twice as
   * long before it tries again: it settles, and doesn't go back and forth all match. Call it before anything is drawn: a new
   * size empties the picture.
   */
  adapt(frameMs: number) {
    if (this.quality !== 'auto' || frameMs > 200 || this.fixed) return; // (away, or loading: says nothing)
    this.sampleFrames++;
    this.tried += frameMs / 1000;
    this.smooth += frameMs / 1000;
    if (frameMs > 20) { this.slowFrames++; this.smooth = 0; }
    if (frameMs > 40) this.verySlow++;
    if (this.sampleFrames < 120) return;
    const slow = this.slowFrames / this.sampleFrames, very = this.verySlow / this.sampleFrames, most = Math.min(this.preset.maxPixelRatio, window.devicePixelRatio);
    this.sampleFrames = this.slowFrames = this.verySlow = 0;
    if (slow > 0.15) {
      if (this.tried < 15) this.patience = Math.min(STEP.most, this.patience * 2);
      this.tried = Infinity;
      const one = Math.min(1, most);
      if (this.autoScale <= one && !this.plain) this.plain = true;
      else this.scaleTo(Math.max(this.plain ? STEP.least : one, this.autoScale - STEP.by * (very > 0.5 ? 2 : 1)));
    } else if (this.smooth >= this.patience && (this.autoScale < most || this.plain)) {
      this.tried = this.smooth = 0;
      if (this.plain && this.autoScale >= 1) this.plain = false;
      else this.scaleTo(Math.min(most, this.autoScale + STEP.by));
    }
  }

  private scaleTo(scale: number) {
    if (scale === this.autoScale) return;
    this.autoScale = scale;
    this.resize();
  }
}
