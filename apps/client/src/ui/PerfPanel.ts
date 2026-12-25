import { HITCHES, PART, SLOW_MS, type Hitch, type Perf } from '../game/Perf.ts';

/**
 * The F3 panel (docs/PERFORMANCE.md → The F3 panel): the frame time graph, the frame rates that matter, where each
 * frame's time goes, the last stutters with what caused them, and the usual counters. Numbers over their budget
 * (docs/PERFORMANCE.md) are red. The numbers change a few times a second so they can be read; it only touches the DOM
 * for the ones that did change.
 */

const GRAPH_W = 340;
const GRAPH_H = 92;
/** The graph redraws this often (ms), the numbers this often, the minute's figures this often. */
const GRAPH_EVERY = 66;
const TEXT_EVERY = 250;
const LOWS_EVERY = 1000;
/** The frame length we're after: 60 fps. */
const TARGET_MS = 1000 / 60;
/** Budgets from docs/PERFORMANCE.md. */
const BUDGET = { cpu: 4, calls: 300, tris: 500_000, shaders: 30 };

/** The parts of a frame, in the order they run: what the table calls them, and what a stutter blames. */
const PART_NAMES: [part: number, label: string, blame: string][] = [
  [PART.sim, 'Simulation', 'simulation'],
  [PART.world, 'World', 'world update'],
  [PART.draw, 'Drawing', 'drawing'],
  [PART.hud, 'HUD', 'HUD'],
  [PART.net, 'Network', 'network messages'],
  [PART.panel, 'This panel', 'this panel'],
];

const ROWS: [key: string, label: string][] = [
  ['calls', 'Draw calls'],
  ['tris', 'Triangles'],
  ['shaders', 'Shaders'],
  ['res', 'Resolution'],
  ['heap', 'Memory'],
  ['ping', 'Ping'],
  ['traffic', 'Traffic'],
  ['snaps', 'Snapshots'],
  ['predict', 'Prediction'],
  ['scene', 'Scene'],
  ['pos', 'Position'],
  ['card', 'GPU'],
];

export class PerfPanel {
  private readonly cells = new Map<string, { el: HTMLElement; text: string; over: boolean }>();
  private g: CanvasRenderingContext2D | null = null;
  private dpr = 0;
  private graphAt = 0;
  private textAt = 0;
  private lowsAt = 0;
  private readonly f = { ms: 0, cpu: 0, gpu: 0 };

  constructor(private readonly root: HTMLElement) {}

  show(on: boolean) {
    if (on && !this.g) this.build();
    this.root.hidden = !on;
    this.root.closest('#hud')?.classList.toggle('perf-on', on); // (the wave number steps aside)
    this.graphAt = this.textAt = this.lowsAt = 0;
  }

  private build() {
    // (`key-more`: figures beside the main one, never red.)
    const row = (key: string, label: string) => `<div class="pf-row" data-row="${key}"><span>${label}</span><div><b data-k="${key}"></b><b data-k="${key}-more"></b></div></div>`;
    const time = (key: string, label: string, sub = '') => `<div class="pf-time${sub}"><span>${label}</span><b data-k="${key}"></b><b data-k="${key}-peak"></b></div>`;
    this.root.innerHTML =
      `<div class="pf-head"><div class="pf-fps"><b data-k="fps"></b><small>FPS</small></div>` +
      ['avg:Avg', 'low1:1% low', 'low01:0.1% low', 'min:Min'].map((s) => s.split(':')).map(([k, l]) => `<div class="pf-stat"><small>${l}</small><b data-k="${k}"></b></div>`).join('') +
      `</div><canvas></canvas>` +
      `<div class="pf-key"><i class="k-frame"></i>Frame<i class="k-slow"></i>Over ${SLOW_MS} ms<i class="k-cpu"></i>CPU<i class="k-gpu"></i>GPU</div>` +
      row('spread', 'Frame') + row('slow', 'Slow frames') + row('limit', 'Held back by') +
      `<div class="pf-time pf-cap"><small>Time per frame, ms</small><small>Now</small><small>Peak 5 s</small></div>` +
      time('cpu', 'CPU') + PART_NAMES.map(([p, label]) => time(`p${p}`, label, ' pf-sub')).join('') + time('gpu', 'GPU') +
      `<div class="pf-cap"><small>Last stutters</small></div>` +
      Array.from({ length: HITCHES }, (_, i) => `<div class="pf-hitch" data-k="h${i}"></div>`).join('') +
      `<div class="pf-cap"><small>Counters</small></div>` +
      ROWS.map(([k, l]) => row(k, l)).join('');
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-k]')) this.cells.set(el.dataset.k!, { el, text: '', over: false });
    // Drawn by the CPU (0.03 ms a frame): on the GPU it got in the way of the game's own work and showed up as spikes in
    // the very times it draws.
    this.g = this.root.querySelector('canvas')!.getContext('2d', { willReadFrequently: true });
  }

  /** Put `text` in cell `key`; `over` = past its budget (red). */
  set(key: string, text: string, over = false) {
    const c = this.cells.get(key);
    if (!c) return;
    if (c.text !== text) c.el.textContent = c.text = text;
    if (c.over !== over) c.el.classList.toggle('over', (c.over = over));
  }

  /** Every frame while open. True when the numbers are due: the caller then fills in the counters it knows (set). */
  update(now: number, perf: Perf): boolean {
    if (now - this.graphAt >= GRAPH_EVERY || now < this.graphAt) {
      this.graphAt = now;
      this.graph(perf);
    }
    if (now - this.textAt < TEXT_EVERY && now >= this.textAt) return false;
    this.textAt = now;
    if (now - this.lowsAt >= LOWS_EVERY || now < this.lowsAt) {
      this.lowsAt = now;
      perf.lows();
    }
    perf.recent(now);
    this.numbers(now, perf);
    return true;
  }

  private numbers(now: number, p: Perf) {
    // A low needs its share of the frames to be at least one: "..." until then.
    const fps = (v: number) => (v ? v.toFixed(v < 100 ? 1 : 0) : '...');
    this.set('fps', p.fps.toFixed(0), p.count > 30 && p.fps < 55);
    this.set('avg', fps(p.avgFps));
    this.set('low1', fps(p.low1));
    this.set('low01', fps(p.low01));
    this.set('min', fps(p.minFps));
    this.set('spread', `${p.p50.toFixed(1)} ms   95% ${p.p95.toFixed(1)}   99% ${p.p99.toFixed(1)}`);
    this.set('slow', `${(p.slow * 100).toFixed(p.slow < 0.1 ? 1 : 0)}% over ${SLOW_MS} ms, last ${p.span.toFixed(0)} s`, p.slow > 0.01);
    this.set('limit', p.limit || '...');
    const ms = (v: number) => (v === v ? v.toFixed(2) : '');
    this.set('cpu', ms(p.cpuAvg), p.cpuAvg > BUDGET.cpu);
    this.set('cpu-peak', ms(p.cpuPeak));
    for (const [k] of PART_NAMES) {
      this.set(`p${k}`, ms(p.partAvg[k]!));
      this.set(`p${k}-peak`, ms(p.partPeak[k]!));
    }
    this.set('gpu', p.gpuAvg === p.gpuAvg ? ms(p.gpuAvg) : 'n/a', p.gpuAvg > TARGET_MS);
    this.set('gpu-peak', ms(p.gpuPeak));
    for (let i = 0; i < HITCHES; i++) {
      const n = p.hitchN - 1 - i;
      this.set(`h${i}`, n < 0 ? (i ? '' : 'None yet') : hitchLine(now, p, p.hitches[n % HITCHES]!));
    }
    this.set('calls', `${p.calls} / ${BUDGET.calls}`, p.calls > BUDGET.calls);
    this.set('calls-more', `   ${p.calls - p.worldCalls} for the gun`);
    this.set('tris', `${(p.tris / 1000).toFixed(0)}k / ${BUDGET.tris / 1000}k`, p.tris > BUDGET.tris);
    this.set('heap', p.heapMb ? `${p.heapMb.toFixed(0)} MB, +${p.heapRate.toFixed(1)} MB/s, ${p.gcs} clean-up${p.gcs === 1 ? '' : 's'}` : 'n/a');
  }

  /** What's loaded on the GPU, the shaders against their budget (Game knows them). */
  loaded(shaders: number, textures: number, meshes: number) {
    this.set('shaders', `${shaders} / ${BUDGET.shaders}`, shaders > BUDGET.shaders);
    this.set('shaders-more', `   ${textures} textures, ${meshes} meshes`);
  }

  /** Rows that only mean something online. */
  online(on: boolean) {
    for (const k of ['ping', 'traffic', 'snaps', 'predict']) {
      const el = this.root.querySelector<HTMLElement>(`[data-row="${k}"]`);
      if (el && el.hidden === on) el.hidden = !on;
    }
  }

  // ---------------------------------------------------------------- the graph: one pixel a frame, newest on the right

  private graph(p: Perf) {
    const g = this.g!, W = GRAPH_W, H = GRAPH_H, f = this.f;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (dpr !== this.dpr) {
      this.dpr = dpr;
      g.canvas.width = Math.round(W * dpr);
      g.canvas.height = Math.round(H * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    g.clearRect(0, 0, W, H);

    // The scale fits the worst frame on show, in steps, so it holds still. Fast screens get a closer one.
    let top = 0;
    for (let b = 0; b < W && p.at(b, f); b++) top = Math.max(top, f.ms, f.gpu === f.gpu ? f.gpu : 0);
    let scale = p.p50 && p.p50 < 10 ? 20 : 40;
    while (scale < top * 1.05 && scale < 1280) scale *= 2;
    const k = H / scale;

    g.fillStyle = 'rgba(236, 235, 232, 0.26)';
    this.columns(p, k, (o) => (o.ms > SLOW_MS ? 0 : o.ms));
    g.fillStyle = '#d8423a';
    this.columns(p, k, (o) => (o.ms > SLOW_MS ? o.ms : 0));
    // The CPU's share, lighter: grey, or on a slow frame a lighter red (a frame that was all CPU must still read red).
    g.fillStyle = '#8b8d93';
    this.columns(p, k, (o) => (o.ms > SLOW_MS ? 0 : Math.min(o.cpu, o.ms)));
    g.fillStyle = '#ec7a70';
    this.columns(p, k, (o) => (o.ms > SLOW_MS ? Math.min(o.cpu, o.ms) : 0));

    // Grid: half and full scale are hairlines; 60 fps is the dashed line that matters.
    g.font = '9px ui-monospace, Menlo, Consolas, monospace';
    g.fillStyle = 'rgba(255, 255, 255, 0.12)';
    const half = Math.round(H / 2);
    if (Math.abs(scale / 2 - TARGET_MS) > scale * 0.12) {
      g.fillRect(0, half, W, 1);
      this.label(`${scale / 2} ms`, half);
    }
    this.label(`${scale} ms`, 0);
    const y = Math.round(H - TARGET_MS * k) + 0.5;
    g.strokeStyle = 'rgba(236, 235, 232, 0.7)';
    g.lineWidth = 1;
    g.setLineDash([6, 4]);
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
    g.setLineDash([]);

    g.strokeStyle = '#ffffff';
    g.lineWidth = 1.5;
    g.lineJoin = 'round';
    g.beginPath();
    let pen = false;
    for (let b = 0; b < W && p.at(b, f); b++) {
      if (f.gpu !== f.gpu) { pen = false; continue; }
      const gx = W - b - 0.5, gy = H - f.gpu * k;
      if (pen) g.lineTo(gx, gy);
      else g.moveTo(gx, gy);
      pen = true;
    }
    g.stroke();
    this.label('60 fps', y > H - 24 ? y - 13 : y); // (zoomed out, the line is low down: its name goes above it)
  }

  private columns(p: Perf, k: number, of: (f: { ms: number; cpu: number }) => number) {
    const g = this.g!;
    g.beginPath();
    for (let b = 0; b < GRAPH_W && p.at(b, this.f); b++) {
      const h = of(this.f) * k;
      if (h > 0) g.rect(GRAPH_W - 1 - b, GRAPH_H - h, 1, h);
    }
    g.fill();
  }

  /** A line's name, just under `y` at the left, on a dark patch so it reads over the bars. */
  private label(text: string, y: number) {
    const g = this.g!;
    g.fillStyle = 'rgba(12, 13, 15, 0.72)';
    g.fillRect(0, y + 1, g.measureText(text).width + 6, 11);
    g.fillStyle = '#ecebe8';
    g.fillText(text, 3, y + 9.5);
  }
}

/** "12 s ago   48 ms   drawing 36 ms, 2 new shaders": the biggest piece of the frame, and anything new in it. */
function hitchLine(now: number, p: Perf, h: Hitch): string {
  const ago = Math.max(0, Math.round((now - h.at) / 1000));
  const why: string[] = [];
  let best = 0, name = '';
  for (const [part, , blame] of PART_NAMES) {
    const v = p.partOf(h.frame, part);
    if (v > best) (best = v), (name = blame);
  }
  const gpu = p.gpuOf(h.frame);
  if (gpu > best) (best = gpu), (name = 'GPU');
  // Under a third of the frame isn't the reason: the time went somewhere the game can't see.
  why.push(best > h.ms / 3 ? `${name} ${best.toFixed(0)} ms` : 'browser or system');
  if (h.shaders > 0) why.push(`${h.shaders} new shader${h.shaders > 1 ? 's' : ''}`);
  if (h.textures > 0) why.push(`${h.textures} new texture${h.textures > 1 ? 's' : ''}`);
  if (h.meshes > 0) why.push(`${h.meshes} new mesh${h.meshes > 1 ? 'es' : ''}`);
  if (h.gc) why.push('memory clean-up');
  if (h.resized) why.push('resolution change');
  return `${(ago < 100 ? `${ago} s` : `${Math.round(ago / 60)} min`).padStart(6)} ago ${h.ms.toFixed(0).padStart(4)} ms  ${why.join(', ')}`;
}

/** The graphics card's name out of WebGL's long description of it. */
export function gpuName(gl: WebGL2RenderingContext): string {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const raw = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  // "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x2504) Direct3D11 vs_5_0 ps_5_0, D3D11)", "ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)"
  const m = /^ANGLE \([^,]+, (?:ANGLE Metal Renderer: )?(.+?)(?: \(0x[0-9a-fA-F]+\))?(?: Direct3D.*)?(?:, [^,]*)?\)$/.exec(raw);
  return (m?.[1] ?? raw).slice(0, 38);
}
