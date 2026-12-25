import type { Game } from '../game/Game.ts';
import type { ReplayPlayer } from './ReplayPlayer.ts';
import { HudPainter } from './HudPainter.ts';

/**
 * A piece of a replay as a video file (docs/design/REPLAYS.md, "Clips"). Not a recording of the screen: the replay's clock is ours, so the clip
 * is *made*, frame by frame, 1080p at 60 a second on any computer, and nothing has to be allowed or shared.
 *
 *  1. The sound, at normal speed: the browser's audio only runs in real time. You see and hear the clip meanwhile.
 *  2. The picture, as fast as it goes: play a tick, draw it, paint the HUD over it, encode.
 */
export interface ClipOptions {
  /** Ticks. */
  from: number;
  to: number;
  hud: boolean;
  step(text: string, f: number): void;
  signal: AbortSignal;
}
const HEIGHT = 1080, FPS = 60, BITS = 18e6;
export const LONGEST = 60 * FPS;

const stop = (s: AbortSignal) => { if (s.aborted) throw new DOMException('Stopped', 'AbortError'); };
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
/** Let the page draw and answer clicks (also with the tab in the background). */
const breath = () => new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });

export const canMakeClips = () => typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';

export async function makeClip(game: Game, rp: ReplayPlayer, o: ClipOptions): Promise<{ blob: Blob; ext: string }> {
  if (!canMakeClips()) throw new Error("This browser can't make videos. Chrome or Edge can.");
  const mb = await import('mediabunny'); // (only comes down when somebody makes a clip)
  const was = rp.at, canvas = game.renderer.gl.domElement;
  rp.setPaused(true);
  rp.exporting = true;
  let painter: HudPainter | null = null;
  try {
    const sound = await listen(game, rp, o);
    // ── The picture ──
    game.renderer.fix(HEIGHT);
    const w = canvas.width & ~1, h = canvas.height & ~1; // (video wants even numbers)
    const pic = new OffscreenCanvas(w, h), g = pic.getContext('2d', { alpha: false })!;
    const size = { width: w, height: h, bitrate: BITS };
    const video = await mb.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], size);
    if (!video) throw new Error("This browser can't make videos of this size.");
    const audio = sound && (await mb.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: sound.sampleRate, bitrate: 192e3 }));
    const target = new mb.BufferTarget(), out = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const film = new mb.CanvasSource(pic, { codec: video, bitrate: BITS, keyFrameInterval: 1 });
    out.addVideoTrack(film, { frameRate: FPS });
    const track = audio ? new mb.AudioBufferSource({ codec: audio, bitrate: 192e3 }) : null;
    if (track) out.addAudioTrack(track);
    await out.start();
    if (track) await track.add(sound!);
    if (await HudPainter.works()) {
      painter = new HudPainter(o.hud);
      await painter.ready();
    }
    await rp.goTo(o.from);
    const n = o.to - o.from;
    for (let k = 0; k < n; k++) {
      stop(o.signal);
      rp.step(true); // (the sound is held: nothing of this is heard)
      g.drawImage(canvas, 0, 0, w, h); // (in the same breath: the browser empties the game's canvas after showing it)
      if (painter) g.drawImage(await painter.paint(), 0, 0, w, h);
      await film.add(k / FPS, 1 / FPS);
      if (k % 6 === 0) {
        o.step('Making the picture', k / n);
        await breath();
      }
    }
    o.step('Almost there', 1);
    await out.finalize();
    return { blob: new Blob([target.buffer!], { type: 'video/mp4' }), ext: 'mp4' };
  } finally {
    painter?.done();
    game.renderer.fix(null);
    rp.exporting = false;
    game.holdSound(true);
    await rp.seek(was);
  }
}

/** Play it through at its own speed and keep what comes out of the speakers. Null: there's no sound to be had. */
async function listen(game: Game, rp: ReplayPlayer, o: ClipOptions): Promise<AudioBuffer | null> {
  for (;;) {
    stop(o.signal);
    await rp.goTo(o.from);
    game.holdSound(false);
    const tape = await game.sfx.tape();
    if (!tape) return null;
    try {
      const { ctx } = tape, start = ctx.currentTime + 0.08, n = o.to - o.from;
      let whole = true, last = performance.now();
      while (rp.at < o.to) {
        await frame();
        stop(o.signal);
        // The tab went to the background: the browser stopped us, not the sound. Once more from the top when it's back
        const now = performance.now();
        if (now - last > 400) { whole = false; break; }
        last = now;
        const due = Math.min(o.to, o.from + Math.floor((ctx.currentTime - start) * FPS) + 1);
        while (rp.at < due) rp.step(rp.at === due - 1);
        o.step('Listening to the sound', (rp.at - o.from) / n);
      }
      if (whole) return tape.cut(start, n / FPS);
    } finally {
      tape.close();
      game.holdSound(true);
    }
  }
}
