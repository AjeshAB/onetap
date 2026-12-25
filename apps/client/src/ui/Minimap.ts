import type { MapDef } from '@blockops/shared';

/**
 * Minimap (docs/design/HUD.md → Minimap; owner 2026-12-13): top-right, zoomed in to the area around you (not the whole
 * map), rotating with your view. You always; everyone else only for a moment after they fire.
 * The map itself is drawn once from the map's blocks (top-down, by height) and then just
 * blitted rotated onto a small 2D canvas every frame (owner: 30 Hz felt choppy while turning). No per-frame allocations.
 */

/** Canvas size (CSS px) and how many metres it shows across. */
const SIZE = 184;
const SPAN_M = 60; // owner: 40 was too zoomed in
/** Map image resolution (px per metre). */
const PX_PER_M = 6;
/** How long an enemy stays on the map after firing (ms). */
const PING_MS = 2000;

/** Something to draw: another player. */
export type MarkerSource = (cb: (id: number, x: number, z: number, yaw: number, team: number, dead: boolean) => void) => void;

export class Minimap {
  readonly el: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private img: HTMLCanvasElement | null = null;
  private x0 = 0;
  private z0 = 0;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private clip: Path2D;
  private font = '';
  private pings = new Map<number, number>();
  // Per-frame state for the marker callback (set before forEach; avoids a closure per frame).
  private myTeam = 0;
  private now = 0;
  private ca = 0;
  private sa = 0;
  private px = 0;
  private pz = 0;
  private yaw = 0;
  private readonly drawMarker = (id: number, x: number, z: number, yaw: number, team: number, dead: boolean) => {
    if (dead) return;
    const mate = team === this.myTeam;
    if (!mate) {
      const until = this.pings.get(id);
      if (!until || until < this.now) return;
    }
    const s = (SIZE / SPAN_M) * this.dpr;
    const dx = x - this.px, dz = z - this.pz;
    const sx = (SIZE / 2) * this.dpr + s * (dx * this.ca - dz * this.sa);
    const sy = (SIZE / 2) * this.dpr + s * (dx * this.sa + dz * this.ca);
    const g = this.g;
    if (mate) {
      g.save();
      g.translate(sx, sy);
      g.rotate(this.yaw - yaw);
      this.arrow(5 * this.dpr, '#b9b8b4'); // teammates: off-white, a touch dimmer than you
      g.restore();
    } else {
      g.beginPath();
      g.arc(sx, sy, 4.5 * this.dpr, 0, Math.PI * 2);
      g.fillStyle = '#ff4a3c';
      g.fill();
      g.lineWidth = 2 * this.dpr;
      g.strokeStyle = 'rgba(255, 74, 60, 0.35)';
      g.stroke();
    }
  };

  constructor(parent: HTMLElement) {
    this.el = document.createElement('canvas');
    this.el.id = 'minimap';
    parent.append(this.el);
    this.g = this.el.getContext('2d')!;
    this.clip = new Path2D();
    this.resize();
  }

  private resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.el.width = this.el.height = Math.round(SIZE * this.dpr);
    const r = 8 * this.dpr, n = SIZE * this.dpr;
    this.clip = new Path2D();
    this.clip.roundRect(0, 0, n, n, r);
    this.font = `700 ${10 * this.dpr}px 'Chakra Petch', system-ui, sans-serif`;
  }

  set visible(v: boolean) {
    this.el.hidden = !v;
  }

  /** Draw the map image from its blocks: floors first, taller blocks on top, darker the lower they are. */
  setMap(map: MapDef) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, ground = Infinity;
    for (const b of map.blocks) {
      if (b.hidden) continue;
      x0 = Math.min(x0, b.p[0] - b.s[0] / 2);
      x1 = Math.max(x1, b.p[0] + b.s[0] / 2);
      z0 = Math.min(z0, b.p[2] - b.s[2] / 2);
      z1 = Math.max(z1, b.p[2] + b.s[2] / 2);
      ground = Math.min(ground, b.p[1] + b.s[1] / 2);
    }
    if (!isFinite(x0)) return;
    this.x0 = x0;
    this.z0 = z0;
    this.w = x1 - x0;
    this.h = z1 - z0;
    const c = document.createElement('canvas');
    c.width = Math.ceil(this.w * PX_PER_M);
    c.height = Math.ceil(this.h * PX_PER_M);
    const g = c.getContext('2d')!;
    g.fillStyle = '#20242b';
    g.fillRect(0, 0, c.width, c.height);
    const blocks = map.blocks.filter((b) => !b.hidden).sort((a, b) => a.p[1] + a.s[1] / 2 - (b.p[1] + b.s[1] / 2));
    for (const b of blocks) {
      const top = b.p[1] + b.s[1] / 2 - ground;
      // Floors keep their colour (muted); anything you can't see over is dark, with a light rim so walls read.
      const wall = top > 1.6;
      const k = wall ? 0.3 : 0.55 + Math.min(0.15, top * 0.1);
      const r = ((b.color >> 16) & 255) * k, gg = ((b.color >> 8) & 255) * k, bb = (b.color & 255) * k;
      g.save();
      g.translate((b.p[0] - x0) * PX_PER_M, (b.p[2] - z0) * PX_PER_M);
      if (b.r) g.rotate((-b.r[1] * Math.PI) / 180);
      const w = b.s[0] * PX_PER_M, h = b.s[2] * PX_PER_M;
      g.fillStyle = `rgb(${r | 0},${gg | 0},${bb | 0})`;
      g.fillRect(-w / 2, -h / 2, w, h);
      if (wall) {
        g.strokeStyle = 'rgba(255, 255, 255, 0.18)';
        g.lineWidth = 1;
        g.strokeRect(-w / 2 + 0.5, -h / 2 + 0.5, w - 1, h - 1);
      }
      g.restore();
    }
    this.img = c;
  }

  /** An enemy fired: show them for a moment. */
  ping(id: number) {
    this.pings.set(id, performance.now() + PING_MS);
  }

  clearPings() {
    this.pings.clear();
  }

  /** Redraw (every frame, so it turns as smoothly as the view). `yaw` = your view's yaw (0 = −Z). */
  update(px: number, pz: number, yaw: number, myTeam: number, markers: MarkerSource | null) {
    const now = performance.now();
    if (this.el.hidden) return;
    if ((window.devicePixelRatio || 1) !== this.dpr && this.dpr !== 2) this.resize();
    const g = this.g, d = this.dpr, n = SIZE * d, s = (SIZE / SPAN_M) * d;
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, n, n);
    g.save();
    g.clip(this.clip);
    g.fillStyle = '#20242b';
    g.fillRect(0, 0, n, n);
    // World → screen: you at the centre, your view pointing up.
    const a = s * ca, b = s * sa, c = -s * sa, dd = s * ca;
    g.setTransform(a, b, c, dd, n / 2 - (a * px + c * pz), n / 2 - (b * px + dd * pz));
    if (this.img) g.drawImage(this.img, this.x0, this.z0, this.w, this.h);
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (markers) {
      this.myTeam = myTeam;
      this.now = now;
      this.ca = ca;
      this.sa = sa;
      this.px = px;
      this.pz = pz;
      this.yaw = yaw;
      markers(this.drawMarker);
    }
    // You (centre, pointing up) and north on the rim.
    g.translate(n / 2, n / 2);
    this.arrow(7 * d, '#ecebe8');
    g.setTransform(1, 0, 0, 1, 0, 0);
    const rr = n / 2 - 9 * d;
    g.font = this.font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(255, 255, 255, 0.75)';
    g.fillText('N', n / 2 + rr * sa, n / 2 - rr * ca);
    g.restore();
  }

  /** An arrow pointing up at the current origin. */
  private arrow(r: number, color: string) {
    const g = this.g;
    g.beginPath();
    g.moveTo(0, -r * 1.3);
    g.lineTo(r, r);
    g.lineTo(0, r * 0.45);
    g.lineTo(-r, r);
    g.closePath();
    g.fillStyle = color;
    g.fill();
    g.lineWidth = this.dpr;
    g.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    g.stroke();
  }
}

