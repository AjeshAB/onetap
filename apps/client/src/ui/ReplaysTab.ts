import { mapById } from '@blockops/shared';
import type { Mark } from '../replay/format.ts';
import { clock, highlights, LEAD, strip } from '../replay/highlights.ts';
import { mapVersion } from '../replay/mapVersion.ts';
import type { ReplayMeta } from '../replay/format.ts';
import { KEEP, replayStore } from '../replay/store.ts';
import { mapVariants } from './MapPicker.ts';
import { drawMarks, groupMarks } from './ReplayMarks.ts';
import './replays.css';

export interface ReplaysHost {
  recording(): boolean;
  setRecording(on: boolean): void;
  watch(id: string, at?: number): void;
  /** To the PLAY tab. */
  play(): void;
}

const ICON = {
  play: '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>',
  save: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7.5 11l4.5 4.5L16.5 11M5 20h14"/></svg>',
  bin: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>',
  open: '<svg viewBox="0 0 24 24"><path d="M4 19V6h6l2 2h8v11z"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  cut: '<svg viewBox="0 0 24 24"><circle cx="6.5" cy="7" r="2.5"/><circle cx="6.5" cy="17" r="2.5"/><path d="M8.6 8.5L20 17M8.6 15.5L20 7"/></svg>',
};
/** A match that never was, for the empty page: what a replay looks like, in one line. */
const SAMPLE: { ticks: number; at: number; clip: [number, number]; marks: Mark[] } = {
  ticks: 1000, at: 0.31, clip: [488, 618],
  marks: ([[52, 'kill', 'longbow', true], [128, 'kill', 'longbow'], [176, 'death', 'longbow'], [262, 'kill', 'service'], [300, 'kill', 'longbow', true], [392, 'kill', 'sparrow'], [436, 'death', 'longbow'], [520, 'kill', 'longbow', true, 1], [548, 'kill', 'longbow', false, 2], [584, 'kill', 'longbow', true, 3],
    [668, 'kill', 'butterfly'], [716, 'death', 'sixer'], [796, 'kill', 'longbow', false, 1], [822, 'kill', 'longbow', true, 2], [908, 'kill', 'longbow', true], [958, 'death', 'tomahawk']] as [number, 'kill' | 'death', string, boolean?, number?][])
    .map(([t, kind, weapon, head, multi]) => ({ t, kind, weapon, who: '', head, multi })),
};
const VARIANTS = mapVariants();
const variant = (m: ReplayMeta) => VARIANTS.find((v) => v.map === m.map && v.time === m.time) ?? VARIANTS.find((v) => v.map === m.map)!;

/** "Today 19:12", "Yesterday 21:40", "Dec 12 18:05" */
function when(at: number): string {
  const d = new Date(at), day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), ago = Math.round((day(new Date()) - day(d)) / 86400e3);
  return `${ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : d.toLocaleDateString('en', { month: 'short', day: 'numeric' })} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
const outcome = (m: ReplayMeta): [string, string] =>
  !m.result ? ['LEFT EARLY', 'left'] : m.result.draw ? ['DRAW', 'left'] : m.result.won ? ['VICTORY', 'won'] : ['DEFEAT', 'lost'];

/** The REPLAYS tab of the menu tablet (docs/design/REPLAYS.md): your last matches, what happened in them, and the switch that records them. */
export class ReplaysTab {
  readonly root = document.createElement('div');
  private list: ReplayMeta[] = [];
  private picked = '';
  private readonly rows: HTMLElement;
  private readonly side: HTMLElement;
  private readonly note: HTMLElement;
  private readonly empty: HTMLElement;
  private readonly acts: HTMLElement;
  private timer = 0;

  constructor(private readonly host: ReplaysHost) {
    this.root.className = 'pt rp-tab';
    this.root.innerHTML = `
      <div class="rp-main"><p class="pt-label rp-head"><span>YOUR LAST MATCHES</span><span class="rp-kept"></span></p><div class="rp-list"></div></div>
      <div class="rp-side"></div>
      <div class="rp-empty" hidden></div>
      <div class="rp-bar">
        <label class="rp-rec"><i class="rp-dot"></i><span><b>RECORD MY MATCHES</b><small></small></span><input type="checkbox"></label>
        <button type="button" class="rp-tool rp-open" title="Open a replay a friend saved">${ICON.open}<span>OPEN FILE</span></button><input type="file" accept=".replay" hidden>
        <div class="rp-acts"></div>
      </div>
      <p class="rp-note" hidden></p>`;
    const q = <T extends HTMLElement>(s: string) => this.root.querySelector<T>(s)!;
    this.rows = q('.rp-list');
    this.side = q('.rp-side');
    this.empty = q('.rp-empty');
    this.acts = q('.rp-acts');
    this.note = q('.rp-note');
    const file = q<HTMLInputElement>('input[type=file]');
    q('.rp-rec input').addEventListener('change', (e) => this.record((e.target as HTMLInputElement).checked));
    q('.rp-open').addEventListener('click', () => file.click());
    file.addEventListener('change', () => { const f = file.files?.[0]; file.value = ''; if (f) void this.take(f); });
    // A file dropped anywhere on the page of the tablet
    this.root.addEventListener('dragover', (e) => e.preventDefault());
    this.root.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) void this.take(f); });
    this.rows.addEventListener('click', (e) => { const el = (e.target as HTMLElement).closest<HTMLElement>('[data-id]'); if (el) this.pick(el.dataset.id!); });
    this.rows.addEventListener('dblclick', (e) => { const el = (e.target as HTMLElement).closest<HTMLElement>('[data-id]'); if (el) this.watch(el.dataset.id!); });
    replayStore.onChange = () => { if (!this.root.hidden) void this.refresh(); };
  }

  private record(on: boolean) {
    this.host.setRecording(on);
    this.draw();
  }

  show() {
    this.say('');
    void this.refresh();
    window.clearInterval(this.timer);
    this.timer = window.setInterval(() => { if (this.list.some((m) => m.live || m.opens > Date.now() - 2000)) void this.refresh(); }, 1000);
  }
  hide() {
    window.clearInterval(this.timer);
  }

  async refresh() {
    this.list = await replayStore.list();
    if (!this.list.some((m) => m.id === this.picked)) this.picked = this.list[0]?.id ?? '';
    this.draw();
  }

  /** A line under the list (what went wrong). */
  say(text: string) {
    this.note.textContent = text;
    this.note.hidden = !text;
  }
  private async take(f: File) {
    this.say('');
    try {
      this.picked = await replayStore.fromFile(f);
      await this.refresh();
    } catch (e) {
      this.say(e instanceof Error ? e.message : 'This file could not be opened.');
    }
  }
  private pick(id: string) {
    this.picked = id;
    this.draw();
  }
  private locked = (m: ReplayMeta) => !!m.live || m.opens > Date.now();
  private watch(id: string, at?: number) {
    const m = this.list.find((x) => x.id === id);
    if (m && !this.locked(m)) this.host.watch(id, at);
  }

  private drawn = '';
  private draw() {
    // (Asked once a second while a match is still on. Drawn again only when something is different; the time left is just a text)
    const key = JSON.stringify([this.picked, this.host.recording(), this.list.map((m) => [m.id, m.live, m.ticks, this.locked(m)])]);
    if (key === this.drawn) return this.countDown();
    this.drawn = key;
    const on = this.host.recording(), none = !this.list.length, q = <T extends HTMLElement>(s: string) => this.root.querySelector<T>(s)!;
    q<HTMLInputElement>('.rp-rec input').checked = on;
    q('.rp-rec').classList.toggle('on', on);
    q('.rp-rec small').textContent = on ? 'On: every match is kept' : 'Off. Switch it on to keep your matches here';
    q('.rp-kept').textContent = `${this.list.length} OF ${KEEP} KEPT, ${(this.list.reduce((n, m) => n + m.bytes, 0) / 1e6).toFixed(1)} MB`;
    this.root.classList.toggle('none', none);
    this.empty.hidden = !none;
    this.rows.parentElement!.hidden = this.side.hidden = this.acts.hidden = none;
    if (none) return this.drawEmpty(on);
    this.rows.replaceChildren(...this.list.map((m) => {
      const v = variant(m), b = document.createElement('button'), [end, cls] = outcome(m);
      b.type = 'button';
      b.className = `rp-row${m.id === this.picked ? ' on' : ''}`;
      b.dataset.id = m.id;
      b.innerHTML = `<img src="${v.thumb}" alt=""><span class="rp-what"><b>${v.name}</b><small>${when(m.at)}</small></span>
        <span class="rp-strip">${strip(m)}</span>
        <span class="rp-end ${cls}"><b>${end}</b><small>${m.kills} / ${m.deaths} / ${m.assists}</small></span><span class="rp-len">${clock(m.ticks)}</span>`;
      return b;
    }));
    const m = this.list.find((x) => x.id === this.picked);
    if (m) this.drawSide(m);
  }

  /** Nothing here yet: what this is, with the real thing drawn along the bottom, and the one button that gets you there. */
  private drawEmpty(on: boolean) {
    const { ticks, marks, at, clip } = SAMPLE, pc = (t: number) => `${(t / ticks) * 100}%`;
    this.empty.innerHTML = `
      <img src="/maps/art/afterhours-night.webp" alt="">
      <div class="rp-pitch"><h3>${on ? 'YOUR NEXT MATCH WILL BE HERE' : 'SEE IT AGAIN'}</h3>
        <p>${on ? 'Recording is on. Play a match, then come back.' : 'Your matches, through your own eyes. Go straight to your best kills and save them as a video.'}</p>
        <button type="button" class="pt-go"><i class="pt-go-ic">${on ? ICON.play : '<i class="rp-dot"></i>'}</i><span><b>${on ? 'FIND A MATCH' : 'START RECORDING'}</b></span><i class="pt-go-arrow">${ICON.next}</i></button></div>
      <div class="rp-sample" aria-hidden="true" style="--at:${at * 100}%"><div class="ry-line"><div class="ry-track"><i class="ry-done"></i><i class="ry-range" style="left:${pc(clip[0])};width:${pc(clip[1] - clip[0])}"><span class="rp-cut">${ICON.cut}YOUR VIDEO</span></i><i class="ry-knob"></i></div><div class="ry-marks"></div></div></div>`;
    const line = this.empty.querySelector<HTMLElement>('.ry-marks')!;
    line.innerHTML = drawMarks(groupMarks(marks, ticks, line.clientWidth || 900), ticks);
    this.empty.querySelector('button')!.addEventListener('click', () => (this.host.recording() ? this.host.play() : this.record(true)));
  }

  /** Under LOCKED: how long the match you left goes on. */
  private countDown() {
    const m = this.list.find((x) => x.id === this.picked), el = this.acts.querySelector('.rp-watch small');
    if (m && el) el.textContent = m.live ? 'Still recording' : `Opens in ${clock(((m.opens - Date.now()) / 1000) * 60)}`;
  }

  private drawSide(m: ReplayMeta) {
    const v = variant(m), [end, cls] = outcome(m), best = highlights(m).sort((a, b) => b.worth - a.worth).slice(0, 5).sort((a, b) => a.from - b.from);
    const wait = this.locked(m);
    const old = m.mapVersion !== mapVersion(m.map);
    this.side.innerHTML = `
      <div class="rp-hero"><img src="${v.art}" alt=""><div class="rp-hero-t"><small class="${cls}">${end}</small><h3>${mapById(m.map).def.name}</h3></div></div>
      <dl class="rp-nums"><div><dt>KILLS</dt><dd>${m.kills}</dd></div><div><dt>DEATHS</dt><dd>${m.deaths}</dd></div><div><dt>ASSISTS</dt><dd>${m.assists}</dd></div><div><dt>LENGTH</dt><dd>${clock(m.ticks)}</dd></div></dl>
      <p class="pt-label">BEST MOMENTS</p>
      <div class="rp-best"></div>
      ${old ? '<p class="rp-old">This map has changed since. You may see people walk through walls.</p>' : ''}`;
    this.acts.innerHTML = `
      <button type="button" class="pt-go rp-watch"${wait ? ' disabled title="You left this match. Its replay opens when it ends"' : ''}><i class="pt-go-ic">${ICON.play}</i><span><b>${wait ? 'LOCKED' : 'WATCH'}</b>${wait ? '<small></small>' : ''}</span></button>
      <button type="button" class="rp-tool" data-a="save" title="Save it as a file, to keep or to send"${wait ? ' disabled' : ''}>${ICON.save}<span>SAVE</span></button>
      <button type="button" class="rp-tool" data-a="bin" title="Delete it"${m.live ? ' disabled' : ''}>${ICON.bin}<span>DELETE</span></button>`;
    const q = <T extends HTMLElement>(s: string) => (this.side.querySelector<T>(s) ?? this.acts.querySelector<T>(s))!;
    this.countDown();
    const box = q('.rp-best');
    if (!best.length) box.innerHTML = `<p class="rp-dim">${m.kills > 1 ? `${m.kills} kills, one at a time` : m.kills ? 'One kill' : 'No kills in this one'}</p>`;
    else
      box.replaceChildren(...best.map((h) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.disabled = wait;
        b.innerHTML = `<time>${clock(h.from)}</time><b>${h.title}</b><small>${h.sub}</small>`;
        b.addEventListener('click', () => this.watch(m.id, h.from - LEAD));
        return b;
      }));
    q('.rp-watch').addEventListener('click', () => this.watch(m.id));
    q('[data-a=save]').addEventListener('click', () => void this.save(m.id));
    const bin = q('[data-a=bin]');
    bin.addEventListener('click', () => {
      // (Asks once, like the LEAVE button)
      if (bin.classList.contains('armed')) return void replayStore.remove(m.id);
      bin.classList.add('armed');
      bin.querySelector('span')!.textContent = 'SURE?';
      window.setTimeout(() => { bin.classList.remove('armed'); const s = bin.querySelector('span'); if (s) s.textContent = 'DELETE'; }, 3000);
    });
  }

  private async save(id: string) {
    try {
      const { name, blob } = await replayStore.toFile(id);
      download(name, blob);
    } catch (e) {
      this.say(e instanceof Error ? e.message : 'The file could not be written.');
    }
  }
}

export function download(name: string, blob: Blob) {
  const a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
