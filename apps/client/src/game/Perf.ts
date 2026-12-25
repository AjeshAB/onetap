import type { Renderer } from '../render/Renderer.ts';

/**
 * Frame timing for the F3 panel (ui/PerfPanel.ts, docs/PERFORMANCE.md → The F3 panel).
 *
 * Every frame played is recorded, panel open or not, so opening it right after a stutter still shows it: how long
 * the frame was on screen, where the CPU time went, and (Chrome, panel open) what the GPU took. The menu, the pause
 * screen and a hidden tab don't count. Recording is a handful of clock reads and array writes; everything that costs
 * more (GPU timers, memory, sorting) only runs while the panel is open.
 */

/** Where a frame's CPU time goes. `net` is the message handling between frames; `panel` is the F3 panel's own cost. */
export const PART = { sim: 0, world: 1, draw: 2, hud: 3, net: 4, panel: 5 } as const;
export const PARTS = 6;

/** A frame longer than this missed 60 fps (the same line Renderer.adapt draws). */
export const SLOW_MS = 20;
/** A stutter: longer than this, and clearly longer than the frames around it. */
const HITCH_MS = 25;
const HITCH_OVER = 1.8;
export const HITCHES = 3;
/** A game's first moments don't count: the loading screen is still fading and the first frame is always a long one. */
const SETTLE_MS = 1000;

/** The averages and lows look this far back. */
const WINDOW_MS = 60_000;
/** Frames kept: the whole window up to 240 Hz (a power of two, so an index wraps with a mask). */
const CAP = 16384;
const MASK = CAP - 1;
/** GPU timers waiting for their answer (it comes a few frames later). */
const QUERIES = 8;

/** Screens people have. A steady frame rate at one of these is the screen's, not the game's limit. */
const REFRESH = [60, 72, 75, 90, 100, 120, 144, 165, 175, 180, 200, 240, 280, 300, 360];

export interface Hitch {
  /** The frame (its number this session), and when it ended (ms). */
  frame: number;
  at: number;
  ms: number;
  /** First seen in that frame: shader programs, textures, meshes. */
  shaders: number;
  textures: number;
  meshes: number;
  gc: boolean;
  /** The render scale changed (Renderer.adapt). */
  resized: boolean;
}

interface TimerExt { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number }
type ChromePerformance = Performance & { memory?: { usedJSHeapSize: number } };

export class Perf {
  /** Frames recorded this session; frame `n` is at index `n & MASK`. */
  count = 0;
  private readonly ms = new Float32Array(CAP);
  private readonly cpu = new Float32Array(CAP);
  private readonly gpu = new Float32Array(CAP); // (NaN: not measured)
  private readonly parts = new Float32Array(CAP * PARTS);
  private readonly gc = new Uint8Array(CAP);

  /** Newest first from `hitchN - 1`, wrapping. */
  readonly hitches: Hitch[] = Array.from({ length: HITCHES }, () => ({ frame: -1, at: 0, ms: 0, shaders: 0, textures: 0, meshes: 0, gc: false, resized: false }));
  hitchN = 0;

  // ---- results, refreshed by recent() and lows() ----
  fps = 0;
  /** Over the last minute (or since the game began): frames per second. The lows need enough frames: 0 = not yet. */
  avgFps = 0;
  minFps = 0;
  low1 = 0;
  low01 = 0;
  /** Frame lengths (ms): the middle one, and what 95% / 99% of frames stay under. */
  p50 = 0;
  p95 = 0;
  p99 = 0;
  /** Share of frames over SLOW_MS, 0 to 1. */
  slow = 0;
  /** Seconds the figures above cover. */
  span = 0;
  /** Averages over the last second, and the worst of the last five (ms). gpuAvg is NaN when it can't be measured. */
  readonly partAvg = new Float32Array(PARTS);
  readonly partPeak = new Float32Array(PARTS);
  cpuAvg = 0;
  cpuPeak = 0;
  gpuAvg = NaN;
  gpuPeak = NaN;
  limit = '';
  /** JS memory (Chrome only; 0 = unknown): in use (MB), how fast it is filling (MB/s), clean-ups in the window. */
  heapMb = 0;
  heapRate = 0;
  gcs = 0;
  /** The last frame's draw calls and triangles; `worldCalls` of them before the gun in your hands. */
  calls = 0;
  worldCalls = 0;
  tris = 0;

  /** The panel is open: also time the GPU and watch the memory. */
  detail = false;

  private who: unknown = null;
  private open = false;
  private gap = false;
  private frameAt = 0;
  /** Nothing is recorded before this (ms). */
  private from = 0;
  private last = 0;
  private netMs = 0;
  private readonly cur = new Float32Array(PARTS);
  private curGc = false;
  /** The usual frame length lately (ms), to tell a stutter from a slow machine. */
  private usual = 16.7;

  private programs = 0;
  private textures = 0;
  private geometries = 0;
  private ratio = 0;
  private newShaders = 0;
  private newTextures = 0;
  private newMeshes = 0;
  private resized = false;

  private heap = 0;
  private heapGrown = 0;
  private heapSince = 0;

  private readonly gl: WebGL2RenderingContext;
  private ext: TimerExt | null = null;
  private readonly queries: WebGLQuery[] = [];
  private readonly queryFrame = new Float64Array(QUERIES).fill(-1);
  private qHead = 0;
  private qTail = 0;
  private timing = false;

  private readonly sorted = new Float32Array(CAP);

  constructor(private readonly renderer: Renderer) {
    this.gl = renderer.gl.getContext() as WebGL2RenderingContext;
    // A hidden tab draws nothing: the time it was away is not a frame.
    document.addEventListener('visibilitychange', () => (this.gap = true));
  }

  // ---------------------------------------------------------------- recording (every frame)

  /**
   * A frame starts. `now`: its timestamp. `who`: the game being played (a new one starts the record again).
   * `playing`: false on the menu and pause screen. `netMs`: time spent on messages so far this game (Net.traffic).
   */
  begin(now: number, who: unknown, playing: boolean, netMs: number) {
    const t = performance.now();
    if (who !== this.who) {
      this.who = who;
      this.clear();
      this.from = now + SETTLE_MS;
    }
    if (this.timing) this.stopTimer(); // (the last frame broke off halfway)
    if (this.open && playing && !this.gap && now > this.frameAt) this.record(now, Math.max(0, netMs - this.netMs));
    this.gap = false;
    this.open = playing && now >= this.from;
    this.frameAt = now;
    this.netMs = netMs;
    this.last = t;
    this.cur.fill(0);
    this.readTimers();
    if (this.detail && this.open) this.startTimer();
  }

  /** The time since the last mark went to `part`. */
  mark(part: number) {
    const t = performance.now();
    this.cur[part]! += t - this.last;
    this.last = t;
  }

  /** The world is drawn, the gun in your hands is next. */
  worldDrawn() {
    this.worldCalls = this.renderer.gl.info.render.calls;
  }

  /** The frame's work is done (what's left goes to `part`). Its length is only known when the next one starts. */
  end(part: number) {
    if (this.timing) this.stopTimer();
    const info = this.renderer.gl.info;
    this.calls = info.render.calls;
    this.tris = info.render.triangles;
    const programs = info.programs?.length ?? 0, { textures, geometries } = info.memory, ratio = this.renderer.pixelRatio;
    this.newShaders = programs - this.programs;
    this.newTextures = textures - this.textures;
    this.newMeshes = geometries - this.geometries;
    this.resized = ratio !== this.ratio;
    this.programs = programs;
    this.textures = textures;
    this.geometries = geometries;
    this.ratio = ratio;
    this.curGc = false;
    if (this.detail) {
      const used = (performance as ChromePerformance).memory?.usedJSHeapSize ?? 0;
      const d = used - this.heap;
      if (this.heap && d > 0) this.heapGrown += d;
      else if (this.heap && d < -5e5) this.curGc = true; // (it only shrinks when the browser cleans up)
      this.heap = used;
    } else this.heap = 0;
    this.mark(part);
  }

  /** The frame begun last is over: `now` is when the next one started. */
  private record(now: number, net: number) {
    const ms = now - this.frameAt;
    const n = this.count++, i = n & MASK;
    this.cur[PART.net] = net;
    let cpu = 0;
    for (let p = 0; p < PARTS; p++) cpu += this.parts[i * PARTS + p] = this.cur[p]!;
    this.ms[i] = ms;
    this.cpu[i] = cpu;
    this.gpu[i] = NaN;
    this.gc[i] = this.curGc ? 1 : 0;
    if (ms > HITCH_MS && ms > this.usual * HITCH_OVER) {
      const h = this.hitches[this.hitchN++ % HITCHES]!;
      h.frame = n;
      h.at = now;
      h.ms = ms;
      h.shaders = this.newShaders;
      h.textures = this.newTextures;
      h.meshes = this.newMeshes;
      h.gc = this.curGc;
      h.resized = this.resized;
    }
    // Settles in about a second, so a machine that got slow is one or two stutters, not a stream of them.
    this.usual += (Math.min(ms, this.usual * 3) - this.usual) * Math.min(0.3, ms / 1000);
  }

  /** Forget everything: a new game. */
  private clear() {
    this.count = this.hitchN = 0;
    this.open = false;
    this.usual = 16.7;
    this.fps = this.avgFps = this.minFps = this.low1 = this.low01 = this.p50 = this.p95 = this.p99 = this.slow = this.span = 0;
    this.heapGrown = this.heapSince = this.gcs = this.heapRate = 0;
    this.queryFrame.fill(-1); // (answers still on their way belong to the last game)
  }

  // ---------------------------------------------------------------- GPU timers (Chrome / Edge)

  private startTimer() {
    this.ext ??= this.gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExt | null;
    if (!this.ext || this.qHead - this.qTail >= QUERIES) return;
    const k = this.qHead % QUERIES;
    const q = (this.queries[k] ??= this.gl.createQuery()!);
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.queryFrame[k] = this.count;
    this.qHead++;
    this.timing = true;
  }

  private stopTimer() {
    this.gl.endQuery(this.ext!.TIME_ELAPSED_EXT);
    this.timing = false;
  }

  private readTimers() {
    const gl = this.gl;
    while (this.qTail < this.qHead) {
      const k = this.qTail % QUERIES, q = this.queries[k]!;
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) return;
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
      const n = this.queryFrame[k]!;
      this.qTail++;
      // Disjoint: the GPU changed speed or was busy elsewhere, so the figure means nothing.
      if (n >= 0 && n < this.count && this.count - n < CAP && !gl.getParameter(this.ext!.GPU_DISJOINT_EXT)) this.gpu[n & MASK] = ns / 1e6;
    }
  }

  // ---------------------------------------------------------------- results (only while the panel is open)

  /** Frame `back` from the newest (0): its length, CPU and GPU time in ms (GPU NaN: not measured), or null past the start. */
  at(back: number, out: { ms: number; cpu: number; gpu: number }): boolean {
    if (back >= this.count || back >= CAP) return false;
    const i = (this.count - 1 - back) & MASK;
    out.ms = this.ms[i]!;
    out.cpu = this.cpu[i]!;
    out.gpu = this.gpu[i]!;
    return true;
  }

  /** CPU time of one part of frame `n` (ms), and its GPU time (NaN: not measured). */
  partOf(n: number, part: number): number {
    return this.count - n > CAP ? 0 : this.parts[(n & MASK) * PARTS + part]!;
  }
  gpuOf(n: number): number {
    return this.count - n > CAP ? NaN : this.gpu[n & MASK]!;
  }

  /** The figures that move: current fps, where the time goes, what holds it back. A few times a second. */
  recent(now: number) {
    const have = Math.min(this.count, CAP);
    this.partAvg.fill(0);
    this.partPeak.fill(0);
    let t = 0, n = 0, cpu = 0, gpu = 0, gpuN = 0, half = 0;
    this.cpuPeak = 0;
    this.gpuPeak = NaN;
    for (let b = 0; b < have && t < 5000; b++) {
      const i = (this.count - 1 - b) & MASK, g = this.gpu[i]!, c = this.cpu[i]!;
      if (t < 1000) {
        n = b + 1;
        this.sorted[b] = this.ms[i]!;
        cpu += c;
        if (g === g) (gpu += g), gpuN++;
        for (let p = 0; p < PARTS; p++) this.partAvg[p]! += this.parts[i * PARTS + p]!;
      }
      if (c > this.cpuPeak) this.cpuPeak = c;
      if (g === g && !(g <= this.gpuPeak)) this.gpuPeak = g;
      for (let p = 0; p < PARTS; p++) if (this.parts[i * PARTS + p]! > this.partPeak[p]!) this.partPeak[p] = this.parts[i * PARTS + p]!;
      t += this.ms[i]!;
      if (t < 500 || !half) (half = b + 1), (this.fps = (half * 1000) / t);
    }
    for (let p = 0; p < PARTS; p++) this.partAvg[p]! /= n || 1;
    this.cpuAvg = cpu / (n || 1);
    this.gpuAvg = gpuN ? gpu / gpuN : NaN;
    this.limit = this.limitedBy(n);

    this.heapMb = this.heap / 1048576;
    const secs = (now - this.heapSince) / 1000;
    if (secs >= 2) {
      this.heapRate = this.heapSince ? this.heapGrown / 1048576 / secs : 0;
      this.heapGrown = 0;
      this.heapSince = now;
    }
  }

  /** What the frame rate waits for, from the last second's `n` frames (their lengths are in `sorted`). */
  private limitedBy(n: number): string {
    if (n < 3) return '';
    const mid = this.sorted.subarray(0, n).sort()[n >> 1]!;
    let hz = 0;
    for (const r of REFRESH) if (Math.abs(1000 / r - mid) < Math.abs(1000 / (hz || 1) - mid)) hz = r;
    const want = 1000 / hz;
    if (Math.abs(mid - want) < want * 0.04) {
      let near = 0;
      for (let i = 0; i < n; i++) if (Math.abs(this.sorted[i]! - want) < want * 0.15) near++;
      if (near >= n * 0.9) return `the screen (${hz} Hz)`;
    }
    const cpu = this.cpuAvg / mid, gpu = this.gpuAvg / mid;
    if (cpu > 0.7 && !(gpu > cpu)) return 'the CPU';
    if (gpu > 0.7) return 'the GPU';
    if (this.gpuAvg !== this.gpuAvg) return 'not the CPU, so likely the GPU';
    return 'neither CPU nor GPU: browser or system';
  }

  /** The figures over the last minute: average, lows, percentiles. Sorts the window, so once a second is plenty. */
  lows() {
    const have = Math.min(this.count, CAP), s = this.sorted;
    let n = 0, sum = 0, slow = 0;
    this.gcs = 0;
    while (n < have && sum < WINDOW_MS) {
      const i = (this.count - 1 - n) & MASK, v = this.ms[i]!;
      s[n++] = v;
      sum += v;
      if (v > SLOW_MS) slow++;
      this.gcs += this.gc[i]!;
    }
    if (!n) return;
    s.subarray(0, n).sort();
    this.span = sum / 1000;
    this.avgFps = (n * 1000) / sum;
    this.minFps = 1000 / s[n - 1]!;
    this.p50 = s[n >> 1]!;
    this.p95 = s[Math.floor(n * 0.95)]!;
    this.p99 = s[Math.floor(n * 0.99)]!;
    this.slow = slow / n;
    this.low1 = this.worst(n, 0.01);
    this.low01 = this.worst(n, 0.001);
  }

  /** The average fps of the slowest `share` of the `n` sorted frames; 0 until that is at least one whole frame. */
  private worst(n: number, share: number): number {
    const k = Math.floor(n * share + 1e-6);
    let sum = 0;
    for (let i = n - k; i < n; i++) sum += this.sorted[i]!;
    return k ? (k * 1000) / sum : 0;
  }
}
