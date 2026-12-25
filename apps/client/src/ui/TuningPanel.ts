import { TUNABLES, applyTuning, defaultTune, getTune, sanitizeTune, type Tunable } from '@blockops/shared';

/**
 * DEV-ONLY live tuning panel (F4 or ` to toggle). Loaded with a dynamic import behind
 * `import.meta.env.DEV`, so production builds don't contain it. Online: every change goes to the
 * server, which validates it and broadcasts the full override set to everyone (prediction stays
 * exact). Practice / menu: applied locally. "Copy JSON" copies only the changed values.
 */
export interface TuningHost {
  /** Send a change to the server; returns false when offline (then it's applied locally). */
  send(msg: { path: string; value: number } | { reset: true }): boolean;
  /** Pointer lock helpers so the panel can take the mouse. */
  unlock(): void;
  relock(): void;
  online(): boolean;
}

const CSS = `
#tuning { position: fixed; top: 0; right: 0; bottom: 0; width: min(380px, 100vw); z-index: 50; display: flex; flex-direction: column;
  background: rgba(14, 17, 23, 0.95); border-left: 2px solid #2b3240; color: #fff; font: 13px/1.3 'Segoe UI', -apple-system, system-ui, sans-serif;
  text-shadow: none; user-select: none; box-shadow: -12px 0 40px rgba(0,0,0,.45); }
#tuning header { padding: 12px 14px 10px; border-bottom: 1px solid #2b3240; display: grid; gap: 8px; }
#tuning header .t { display: flex; align-items: baseline; gap: 8px; }
#tuning header b { font-size: 15px; letter-spacing: 0.12em; }
#tuning header .dev { font-size: 10px; font-weight: 800; letter-spacing: 0.15em; color: #1a1a1a; background: #f0c24b; border-radius: 3px; padding: 1px 5px; }
#tuning header .x { margin-left: auto; cursor: pointer; opacity: 0.7; font-size: 18px; line-height: 1; }
#tuning header .x:hover { opacity: 1; }
#tuning header .scope { font-size: 11px; opacity: 0.65; }
#tuning header .btns { display: flex; gap: 6px; }
#tuning button { font: inherit; font-size: 11px; font-weight: 800; letter-spacing: 0.08em; border: 0; border-radius: 5px; padding: 6px 10px; cursor: pointer;
  background: #2b3240; color: #fff; }
#tuning button.primary { background: #f0c24b; color: #1a1a1a; }
#tuning button:hover { filter: brightness(1.12); }
#tuning .body { overflow-y: auto; padding: 4px 0 20px; }
#tuning details { border-bottom: 1px solid #222833; }
#tuning summary { padding: 9px 14px; cursor: pointer; font-weight: 800; letter-spacing: 0.1em; font-size: 12px; display: flex; gap: 8px; align-items: center; }
#tuning summary .n { font-weight: 700; color: #f0c24b; font-size: 11px; letter-spacing: 0; }
#tuning summary .greset { margin-left: auto; padding: 2px 7px; font-size: 10px; }
#tuning .row { padding: 5px 14px 7px; display: grid; grid-template-columns: 1fr 70px 22px; gap: 3px 8px; align-items: center; }
#tuning .row label { opacity: 0.85; }
#tuning .row.changed label { color: #f0c24b; opacity: 1; font-weight: 700; }
#tuning .row input[type=number] { width: 70px; background: #0f131a; color: #fff; border: 1px solid #39414f; border-radius: 4px; padding: 3px 5px; font: inherit;
  font-variant-numeric: tabular-nums; text-align: right; }
#tuning .row input[type=range] { grid-column: 1 / 3; width: 100%; accent-color: #f0c24b; margin: 0; }
#tuning .row .r { grid-row: 1 / 3; grid-column: 3; cursor: pointer; opacity: 0; font-size: 14px; text-align: center; }
#tuning .row.changed .r { opacity: 0.8; }
#tuning .row.changed .r:hover { opacity: 1; }
#tuning .row.bool { grid-template-columns: 1fr 22px; }
#tuning .row.bool input { justify-self: end; accent-color: #f0c24b; width: 16px; height: 16px; }
#tuning .toast { position: absolute; left: 14px; bottom: 12px; font-size: 12px; color: #6fdc8c; opacity: 0; transition: opacity .4s; }
#tuning .toast.show { opacity: 1; transition: none; }
`;

const decimals = (step: number) => (step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step) - 1e-9)));

interface Row {
  t: Tunable;
  el: HTMLDivElement;
  range?: HTMLInputElement;
  num?: HTMLInputElement;
  check?: HTMLInputElement;
}

export class TuningPanel {
  private root = document.createElement('div');
  private rows = new Map<string, Row>();
  private groupCounts = new Map<string, HTMLSpanElement>();
  private scope!: HTMLSpanElement;
  private toastEl!: HTMLDivElement;
  private overrides: Record<string, number> = {};
  private pending = new Map<string, number>();
  private flushTimer = 0;
  open = false;

  constructor(private host: TuningHost) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    this.root.id = 'tuning';
    this.root.hidden = true;
    this.build();
    document.body.append(this.root);
    // Capture phase: works whether or not the pointer is locked (Input ignores keys while unlocked).
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.code === 'F4' || e.code === 'Backquote') {
          e.preventDefault();
          this.toggle();
        } else if (e.code === 'Escape' && this.open) {
          this.toggle(); // close; relock or fall back to the pause menu
        }
      },
      true,
    );
  }

  toggle() {
    this.setOpen(!this.open);
    if (this.open) this.host.unlock();
    else this.host.relock();
  }

  setOpen(v: boolean) {
    this.open = v;
    this.root.hidden = !v;
    if (v) this.refresh();
  }

  /** Server broadcast (or local change): the full override set. */
  sync(overrides: Record<string, number>) {
    this.overrides = { ...overrides };
    if (this.open) this.refresh();
  }

  /** Leaving a room / going offline: drop overrides (they belong to the session). */
  resetLocal() {
    this.overrides = {};
    applyTuning({});
    if (this.open) this.refresh();
  }

  private build() {
    const header = document.createElement('header');
    header.innerHTML = `<div class="t"><b>TUNING</b><span class="dev">DEV</span><span class="x" title="Close (F4 / \`)">✕</span></div>
      <span class="scope"></span>
      <div class="btns"><button class="primary" data-a="copy">COPY JSON</button><button data-a="reset">RESET ALL</button></div>`;
    this.scope = header.querySelector('.scope')!;
    header.querySelector('.x')!.addEventListener('click', () => this.toggle());
    header.querySelector('[data-a=copy]')!.addEventListener('click', () => void this.copy());
    header.querySelector('[data-a=reset]')!.addEventListener('click', () => this.resetAll());

    const body = document.createElement('div');
    body.className = 'body';
    const groups = new Map<string, HTMLDetailsElement>();
    for (const t of TUNABLES) {
      let g = groups.get(t.group);
      if (!g) {
        g = document.createElement('details');
        g.open = groups.size === 0;
        const sum = document.createElement('summary');
        const name = document.createElement('span');
        name.textContent = t.group.toUpperCase();
        const n = document.createElement('span');
        n.className = 'n';
        const gr = document.createElement('button');
        gr.className = 'greset';
        gr.textContent = 'RESET';
        const group = t.group;
        gr.addEventListener('click', (e) => {
          e.preventDefault();
          this.resetGroup(group);
        });
        sum.append(name, n, gr);
        g.append(sum);
        groups.set(t.group, g);
        this.groupCounts.set(t.group, n);
        body.append(g);
      }
      g.append(this.buildRow(t));
    }
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'toast';
    this.root.append(header, body, this.toastEl);
  }

  private buildRow(t: Tunable): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'row' + (t.bool ? ' bool' : '');
    const label = document.createElement('label');
    label.textContent = t.label;
    label.title = t.path;
    const reset = document.createElement('span');
    reset.className = 'r';
    reset.textContent = '↺';
    reset.title = 'Reset to default';
    reset.addEventListener('click', () => this.change(t.path, defaultTune(t.path), true));
    const row: Row = { t, el };
    if (t.bool) {
      const c = document.createElement('input');
      c.type = 'checkbox';
      c.addEventListener('change', () => this.change(t.path, c.checked ? 1 : 0, true));
      row.check = c;
      el.append(label, c, reset);
    } else {
      const num = document.createElement('input');
      num.type = 'number';
      num.min = String(t.min);
      num.max = String(t.max);
      num.step = String(t.step);
      const range = document.createElement('input');
      range.type = 'range';
      range.min = String(t.min);
      range.max = String(t.max);
      range.step = String(t.step);
      range.addEventListener('input', () => this.change(t.path, Number(range.value), false));
      range.addEventListener('change', () => this.change(t.path, Number(range.value), true));
      num.addEventListener('change', () => this.change(t.path, Number(num.value), true));
      row.num = num;
      row.range = range;
      el.append(label, num, reset, range);
    }
    this.rows.set(t.path, row);
    return el;
  }

  private refresh() {
    this.scope.textContent = this.host.online()
      ? 'Online: changes apply to everyone on this server. Reset when the last room closes.'
      : 'Offline: changes apply to your practice session.';
    const counts = new Map<string, number>();
    for (const row of this.rows.values()) {
      const v = getTune(row.t.path);
      const changed = Math.abs(v - defaultTune(row.t.path)) > 1e-9;
      if (changed) counts.set(row.t.group, (counts.get(row.t.group) ?? 0) + 1);
      row.el.classList.toggle('changed', changed);
      if (row.check) row.check.checked = v >= 0.5;
      if (row.num && document.activeElement !== row.num) row.num.value = v.toFixed(decimals(row.t.step));
      if (row.range && document.activeElement !== row.range) row.range.value = String(v);
    }
    for (const [g, el] of this.groupCounts) {
      const n = counts.get(g) ?? 0;
      el.textContent = n ? `${n} changed` : '';
    }
  }

  /** A slider/box changed: apply locally right away; online, also send (throttled while dragging). */
  private change(path: string, value: number, final: boolean) {
    const s = sanitizeTune(path, value);
    if (!s) return;
    const isDefault = Math.abs(s.value - defaultTune(path)) < 1e-9;
    const next = { ...this.overrides };
    if (isDefault) delete next[path];
    else next[path] = s.value;
    this.overrides = next;
    applyTuning(this.overrides);
    if (this.host.online()) {
      this.pending.set(path, s.value);
      if (final) this.flush();
      else if (!this.flushTimer) this.flushTimer = window.setTimeout(() => this.flush(), 100);
    }
    this.refresh();
  }

  private flush() {
    clearTimeout(this.flushTimer);
    this.flushTimer = 0;
    for (const [path, value] of this.pending) this.host.send({ path, value });
    this.pending.clear();
  }

  private resetGroup(group: string) {
    for (const t of TUNABLES) if (t.group === group && t.path in this.overrides) this.change(t.path, defaultTune(t.path), true);
  }

  private resetAll() {
    this.overrides = {};
    applyTuning({});
    this.pending.clear();
    this.host.send({ reset: true });
    this.refresh();
    this.toast('Reset to defaults');
  }

  private async copy() {
    const text = JSON.stringify(this.overrides, null, 2);
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0;left:0;top:0';
      document.body.append(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      ta.remove();
    }
    const n = Object.keys(this.overrides).length;
    this.toast(ok ? `Copied ${n} change${n === 1 ? '' : 's'}` : 'Select + copy the box below');
    if (!ok) this.showManualCopy(text);
  }

  /** Clipboard refused: show the JSON in a selected box at the bottom for Ctrl/Cmd+C. */
  private showManualCopy(text: string) {
    let box = this.root.querySelector('textarea.manual') as HTMLTextAreaElement | null;
    if (!box) {
      box = document.createElement('textarea');
      box.className = 'manual';
      box.readOnly = true;
      box.style.cssText =
        'margin: 0 14px 40px; min-height: 120px; background: #0f131a; color: #fff; border: 1px solid #f0c24b; border-radius: 5px; font: 12px ui-monospace, Menlo, Consolas, monospace; padding: 8px;';
      box.addEventListener('blur', () => box!.remove());
      this.root.append(box);
    }
    box.value = text;
    box.focus();
    box.select();
  }

  private toast(text: string) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    window.setTimeout(() => this.toastEl.classList.remove('show'), 1600);
  }
}
