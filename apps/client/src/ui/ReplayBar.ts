import type { Game } from '../game/Game.ts';
import { LONGEST, canMakeClips, makeClip } from '../replay/clip.ts';
import { LEAD, TAIL, clock, gunName, highlights, type Highlight } from '../replay/highlights.ts';
import { SPEEDS, type ReplayPlayer } from '../replay/ReplayPlayer.ts';
import { drawMarks, groupMarks, groupTitle, iconOf, markIcon, type MarkGroup } from './ReplayMarks.ts';
import { download } from './ReplaysTab.ts';
import { weaponSilhouette } from './WeaponIcons.ts';
import './replays.css';

const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>',
  again: '<svg viewBox="0 0 24 24"><path d="M5 12a7 7 0 1 0 2.2-5.1M5 4v4h4"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  prev: '<svg viewBox="0 0 24 24"><path d="M18 6l-8 6 8 6zM6 6v12"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M6 6l8 6-8 6zM18 6v12"/></svg>',
  clip: '<svg viewBox="0 0 24 24"><circle cx="6.5" cy="7" r="2.5"/><circle cx="6.5" cy="17" r="2.5"/><path d="M8.6 8.5L20 17M8.6 15.5L20 7"/></svg>',
};
const SEC = 60;
/** The controls go away when the mouse has been still for this long (ms) and it's playing. */
const IDLE = 2200;
const LISTENING = 'Listening to the sound';

/**
 * The controls over a replay (docs/design/REPLAYS.md): the match as a strip along the bottom, with your kills and deaths
 * on it, and everything a video player has. Clicks and keys go here, never to the game.
 */
export class ReplayBar {
  private readonly root = document.createElement('div');
  private readonly best: Highlight[];
  private readonly undo = new AbortController();
  private idle = 0;
  /** The clip being picked [from, to], or null. */
  private range: [number, number] | null = null;
  private hud = true;
  private making: AbortController | null = null;

  constructor(
    private readonly game: Game,
    private readonly rp: ReplayPlayer,
    title: string,
    sub: string,
    private readonly leave: () => void,
  ) {
    const { root } = this, { meta } = rp;
    this.best = highlights(meta);
    root.id = 'replay';
    root.innerHTML = `
      <div class="ry-stage"></div>
      <div class="ry-top"><button type="button" class="ry-back">${ICON.back}REPLAYS</button><span class="ry-title"><b></b><small></small></span></div>
      <div class="ry-bottom">
        <div class="ry-line">
          <div class="ry-track"><i class="ry-done"></i><i class="ry-range" hidden><em class="a"></em><em class="b"></em></i><i class="ry-knob"></i></div>
          <div class="ry-marks"></div>
          <div class="ry-tip" hidden></div>
        </div>
        <div class="ry-row">
          <button type="button" data-a="prev" title="Moment before (P)">${ICON.prev}</button><button type="button" data-a="play" class="ry-play" title="Play or pause (Space)"></button><button type="button" data-a="next" title="Next moment (N)">${ICON.next}</button>
          <span class="ry-time"><b></b> / ${clock(rp.length)}</span>
          <span class="ry-now"></span>
          <span class="ry-keys"><kbd>←</kbd><kbd>→</kbd> 5 s <kbd>,</kbd><kbd>.</kbd> one frame <kbd>TAB</kbd> scores</span>
          <button type="button" data-a="speed" class="ry-speed" title="Speed (up and down arrows)"></button>
          <button type="button" data-a="clip" class="ry-clip" title="Make a video of a part (C)">${ICON.clip}CLIP</button>
        </div>
        <div class="ry-row ry-clipbar" hidden>
          <span class="ry-what"><b>YOUR CLIP</b><small></small></span>
          <button type="button" data-a="in"><kbd>I</kbd>START HERE</button><button type="button" data-a="out"><kbd>O</kbd>END HERE</button><button type="button" data-a="try">${ICON.play}PREVIEW</button>
          <label class="ry-hud"><input type="checkbox" checked>Show the HUD</label>
          <span class="ry-sp"></span>
          <button type="button" data-a="no">CANCEL</button><button type="button" data-a="make" class="ry-make">MAKE VIDEO</button>
        </div>
      </div>
      <div class="ry-making" hidden><div><b>MAKING YOUR CLIP</b><small></small><span class="ry-bar"><i></i></span><button type="button" data-a="stop">CANCEL</button></div></div>
      <div class="ry-said" hidden></div>`;
    this.q('.ry-title b').textContent = title;
    this.q('.ry-title small').textContent = sub;
    document.body.append(root);
    document.body.classList.add('replaying');
    this.wire();
    this.place();
    rp.onChange = () => this.draw();
    this.wake();
    this.draw();
  }

  private q<T extends HTMLElement = HTMLElement>(s: string): T {
    return this.root.querySelector<T>(s)!;
  }

  close() {
    this.making?.abort();
    this.undo.abort();
    window.clearTimeout(this.idle);
    this.root.remove();
    document.body.classList.remove('replaying');
  }

  private pc(t: number) {
    return `${((t / Math.max(1, this.rp.length)) * 100).toFixed(3)}%`;
  }

  // ---------------------------------------------------------------- what it shows

  private groups: MarkGroup[] = [];
  private badges: HTMLElement[] = [];
  /** The icons along the line: which of them fit side by side depends on how wide it is. */
  private place() {
    const el = this.q('.ry-marks');
    this.groups = groupMarks(this.rp.meta.marks, this.rp.length, el.clientWidth || window.innerWidth);
    el.innerHTML = drawMarks(this.groups, this.rp.length);
    this.badges = [...el.querySelectorAll<HTMLElement>('.mk-b')];
  }

  private shown = '';
  private draw() {
    const { rp } = this, ended = rp.at >= rp.length;
    // (The one you're watching right now stands out)
    this.groups.forEach((g, i) => {
      const on = rp.at >= g.from - 30 && rp.at <= g.to + TAIL / 2, b = this.badges[i]!;
      if (b.classList.contains('on') !== on) b.classList.toggle('on', on);
    });
    this.q('.ry-done').style.width = this.q('.ry-knob').style.left = this.pc(rp.at);
    const now = this.best.find((h) => rp.at >= h.from - LEAD / 2 && rp.at <= h.to + TAIL);
    const key = [clock(rp.at), rp.paused, ended, rp.speed, now?.title, this.range?.join()].join('|');
    if (key === this.shown) return;
    this.shown = key;
    this.q('.ry-time b').textContent = clock(rp.at);
    this.q('.ry-play').innerHTML = ended ? ICON.again : rp.paused ? ICON.play : ICON.pause;
    this.q('.ry-speed').textContent = `${rp.speed}×`;
    this.q('.ry-speed').classList.toggle('on', rp.speed !== 1);
    this.q('.ry-now').textContent = now ? now.title : '';
    this.root.classList.toggle('paused', rp.paused);
    if (rp.paused) this.root.classList.remove('idle');
    const r = this.range;
    this.q('.ry-range').hidden = this.q('.ry-clipbar').hidden = !r;
    this.root.classList.toggle('clipping', !!r);
    if (!r) return;
    this.q('.ry-range').style.left = this.pc(r[0]);
    this.q('.ry-range').style.width = this.pc(r[1] - r[0]);
    this.q('.ry-what small').textContent = `${clock(r[0])} to ${clock(r[1])}, ${((r[1] - r[0]) / SEC).toFixed(1)} s`;
  }

  private wake() {
    this.root.classList.remove('idle');
    window.clearTimeout(this.idle);
    this.idle = window.setTimeout(() => {
      if (!this.rp.paused && !this.range && !this.making && !this.q('.ry-bottom').matches(':hover')) this.root.classList.add('idle');
    }, IDLE);
  }

  private sayTimer = 0;
  private say(text: string) {
    const el = this.q('.ry-said');
    el.textContent = text;
    el.hidden = false;
    window.clearTimeout(this.sayTimer);
    this.sayTimer = window.setTimeout(() => (el.hidden = true), 5000);
  }

  // ---------------------------------------------------------------- what you do

  private wire() {
    const { root, rp } = this, signal = this.undo.signal, line = this.q('.ry-line');
    root.addEventListener('mousemove', () => this.wake(), { signal });
    this.q('.ry-stage').addEventListener('click', () => this.act('play'), { signal });
    this.q('.ry-back').addEventListener('click', () => this.leave(), { signal });
    this.q<HTMLInputElement>('.ry-hud input').addEventListener('change', (e) => (this.hud = (e.target as HTMLInputElement).checked), { signal });
    root.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
      if (!b) return;
      b.blur(); // (or Space would press it again)
      this.act(b.dataset.a!);
    }, { signal });

    // The line: click or drag. A jump takes a tenth of a second or two: while you drag, it goes to where the mouse is as often as it can
    const at = (e: PointerEvent) => {
      const r = line.getBoundingClientRect();
      return Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * rp.length);
    };
    let hold: 'line' | 'a' | 'b' | null = null, want = -1, waiting = false;
    const go = (t: number) => {
      want = t;
      if (waiting) return;
      waiting = true;
      requestAnimationFrame(() => {
        waiting = false;
        if (want >= 0) void rp.seek(want);
        want = -1;
      });
    };
    line.addEventListener('pointerdown', (e) => {
      if (this.making) return;
      const el = e.target as HTMLElement, g = el.closest<HTMLElement>('[data-g]');
      if (g) return go(Math.max(0, this.groups[Number(g.dataset.g)]!.from - LEAD)); // (an icon: four seconds before it happened)
      line.setPointerCapture(e.pointerId);
      hold = el.matches('.ry-range .a') ? 'a' : el.matches('.ry-range .b') ? 'b' : 'line';
      if (hold === 'line') go(at(e));
    }, { signal });
    line.addEventListener('pointermove', (e) => {
      const t = at(e), g = hold ? null : (e.target as HTMLElement).closest<HTMLElement>('[data-g]');
      this.tip(t, g ? this.groups[Number(g.dataset.g)]! : null);
      if (hold === 'line') go(t);
      else if (hold) this.trim(hold === 'a' ? t : null, hold === 'b' ? t : null);
    }, { signal });
    const drop = () => { hold = null; };
    line.addEventListener('pointerup', drop, { signal });
    line.addEventListener('pointercancel', drop, { signal });
    line.addEventListener('pointerleave', () => { if (!hold) this.q('.ry-tip').hidden = true; }, { signal });

    window.addEventListener('keydown', (e) => this.key(e), { signal, capture: true });
    window.addEventListener('keyup', (e) => {
      if (e.code !== 'Tab') return;
      rp.board = false;
      if (rp.paused && !this.making) rp.redraw();
    }, { signal, capture: true });
    window.addEventListener('blur', () => (rp.board = false), { signal });
    let sized = 0;
    window.addEventListener('resize', () => {
      window.clearTimeout(sized);
      sized = window.setTimeout(() => {
        this.place();
        this.draw();
        if (rp.paused && !this.making) rp.redraw();
      }, 60);
    }, { signal });
  }

  private tipFor: MarkGroup | null = null;
  /** What's under the mouse: the time, and on an icon what happened there, like in the kill feed. */
  private tip(t: number, g: MarkGroup | null) {
    const el = this.q('.ry-tip'), line = this.q('.ry-line');
    if (g && this.tipFor === g && !el.hidden) return;
    this.tipFor = g;
    el.hidden = false;
    el.classList.toggle('what', !!g);
    const make = (tag: string, cls: string, text = '') => {
      const x = document.createElement(tag);
      x.className = cls;
      x.textContent = text; // (a name is text, never markup)
      return x;
    };
    el.replaceChildren(make('b', '', g ? groupTitle(g) : clock(t)));
    for (const m of g?.marks.slice(0, 6) ?? []) {
      const row = make('span', m.kind), icon = make('i', 'ry-tip-i'), gun = document.createElement('img');
      icon.innerHTML = markIcon(iconOf(m));
      gun.alt = gunName(m.weapon);
      if (gun.alt) void weaponSilhouette(m.weapon).then((u) => (gun.src = u));
      else gun.hidden = true;
      row.append(make('time', '', clock(m.t)), icon, gun, make('em', '', m.who || (m.kind === 'death' ? 'your own doing' : '')));
      el.append(row);
    }
    if (g && g.marks.length > 6) el.append(make('small', '', `and ${g.marks.length - 6} more`));
    // Over it, but never off the screen
    const w = line.clientWidth, half = el.offsetWidth / 2, x = ((g ? (g.from + g.to) / 2 : t) / Math.max(1, this.rp.length)) * w;
    el.style.left = `${Math.max(half - 10, Math.min(w - half + 10, x))}px`;
  }

  private key(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey || /^F\d/.test(e.code)) return;
    const { rp } = this;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (this.making) {
      if (e.code === 'Escape') this.act('stop');
      return;
    }
    this.wake();
    const speed = SPEEDS.indexOf(rp.speed as (typeof SPEEDS)[number]), hop = (e.shiftKey ? 1 : 5) * SEC;
    switch (e.code) {
      case 'Space': case 'KeyK': return e.repeat ? undefined : this.act('play');
      case 'ArrowLeft': return void rp.seek(rp.at - hop);
      case 'ArrowRight': return void rp.seek(rp.at + hop);
      case 'ArrowUp': return rp.setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, speed + 1)]!);
      case 'ArrowDown': return rp.setSpeed(SPEEDS[Math.max(0, speed - 1)]!);
      case 'Period': // (one frame on is simply the next one)
        rp.setPaused(true);
        return void rp.nudge().then(() => this.draw());
      case 'Comma':
        rp.setPaused(true);
        return void rp.seek(rp.at - 2);
      case 'KeyN': return this.act('next');
      case 'KeyP': return this.act('prev');
      case 'KeyC': return this.act('clip');
      case 'KeyI': return this.act('in');
      case 'KeyO': return this.act('out');
      case 'Home': return void rp.seek(0);
      case 'End': return void rp.seek(rp.length - 1);
      case 'Tab':
        rp.board = true;
        if (rp.paused) rp.redraw();
        return;
      case 'Escape': return this.range ? this.act('no') : this.leave();
    }
    if (/^Digit\d$/.test(e.code)) void rp.seek((Number(e.code[5]) / 10) * rp.length);
  }

  private act(a: string) {
    const { rp } = this;
    if (this.making && a !== 'stop') return;
    switch (a) {
      case 'play':
        rp.setPaused(!rp.paused);
        this.wake();
        break;
      case 'speed':
        rp.setSpeed(SPEEDS[(SPEEDS.indexOf(rp.speed as (typeof SPEEDS)[number]) + 1) % SPEEDS.length]!);
        break;
      case 'next': case 'prev': {
        // The best moments, and every death: that's what people go looking for
        const all = [...this.best.map((h) => h.from), ...rp.meta.marks.filter((m) => m.kind === 'death').map((m) => m.t)].map((t) => Math.max(0, t - LEAD)).sort((x, y) => x - y);
        const t = a === 'next' ? all.find((x) => x > rp.at + SEC / 2) : all.filter((x) => x < rp.at - 2 * SEC).at(-1);
        if (t !== undefined) void rp.seek(t);
        break;
      }
      case 'clip':
        if (this.range) this.range = null;
        else this.pick();
        break;
      case 'no': this.range = null; break;
      case 'in':
        if (!this.range) this.pick();
        this.trim(rp.at, null);
        break;
      case 'out':
        if (!this.range) this.pick();
        this.trim(null, rp.at);
        break;
      case 'try':
        if (!this.range) break;
        void rp.seek(this.range[0]);
        rp.setPaused(false);
        break;
      case 'make': void this.make(); break;
      case 'stop': this.making?.abort(); break;
    }
    this.draw();
  }

  /** Where a clip starts out: the moment you're looking at, with a run-up, or else the last eight seconds. */
  private pick() {
    if (!canMakeClips()) return this.say("This browser can't make videos. Chrome or Edge can.");
    const { rp } = this, near = this.best.find((h) => rp.at >= h.from - LEAD - SEC && rp.at <= h.to + 4 * TAIL);
    const [a, b] = near ? [near.from - LEAD, near.to + TAIL] : [rp.at - 8 * SEC, rp.at + 2 * SEC];
    const from = Math.max(0, a), to = Math.min(rp.length, b, from + LONGEST);
    this.range = to - from < SEC ? [0, Math.min(rp.length, 10 * SEC)] : [from, to];
  }

  /** Move an end of it: a second at least, a minute at most; the other end gives way. */
  private trim(a: number | null, b: number | null) {
    const r = this.range, end = this.rp.length;
    if (!r) return;
    if (a !== null) {
      r[0] = Math.max(0, Math.min(a, end - SEC));
      r[1] = Math.min(end, Math.max(r[0] + SEC, Math.min(r[1], r[0] + LONGEST)));
    }
    if (b !== null) {
      r[1] = Math.min(end, Math.max(b, SEC));
      r[0] = Math.max(0, Math.min(r[1] - SEC, Math.max(r[0], r[1] - LONGEST)));
    }
    this.draw();
  }

  private async make() {
    const r = this.range, box = this.q('.ry-making');
    if (!r || this.making) return;
    const mine = (this.making = new AbortController()), bar = this.q('.ry-bar i'), text = this.q('.ry-making small');
    box.hidden = false;
    this.root.classList.add('making');
    try {
      const { blob, ext } = await makeClip(this.game, this.rp, {
        from: r[0], to: r[1], hud: this.hud, signal: mine.signal,
        step: (t, f) => {
          text.textContent = t === LISTENING ? `${t}. Keep this tab in front` : t;
          bar.style.width = `${(t === LISTENING ? f * 0.4 : 0.4 + f * 0.6) * 100}%`;
        },
      });
      download(`One Tap ${this.q('.ry-title b').textContent} ${clock(r[0]).replace(':', '.')}.${ext}`, blob);
      this.say(`Saved: ${((r[1] - r[0]) / SEC).toFixed(0)} seconds, ${Math.max(1, Math.round(blob.size / 1e6))} MB`);
      this.range = null;
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        console.warn('[replay] no clip', e);
        this.say(e instanceof Error ? e.message : 'The clip could not be made.');
      }
    } finally {
      this.making = null;
      box.hidden = true;
      this.root.classList.remove('making');
      this.draw();
    }
  }
}
