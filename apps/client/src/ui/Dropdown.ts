/**
 * Custom dropdowns in the tablet style (owner: no system dropdown bodies). Each native <select> stays in the DOM
 * (hidden) as the source of truth, so existing code keeps reading `.value` and listening for 'change'; this just
 * draws a button + an option list over it and keeps the two in sync (also when code sets `.value`).
 *
 * Keyboard: Enter / Space / ↓ open; ↑ ↓ move; Enter picks; Esc or Tab closes (Esc doesn't reach the menu's own Esc).
 */

const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>';

let openOne: Dropdown | null = null;
document.addEventListener('pointerdown', (e) => {
  if (openOne && !openOne.root.contains(e.target as Node)) openOne.close();
});

class Dropdown {
  readonly root: HTMLDivElement;
  private btn: HTMLButtonElement;
  private label: HTMLSpanElement;
  private list: HTMLDivElement;
  private active = -1;

  constructor(private sel: HTMLSelectElement) {
    this.root = document.createElement('div');
    this.root.className = 'dd';
    this.btn = document.createElement('button');
    this.btn.type = 'button';
    this.btn.className = 'dd-btn';
    this.btn.setAttribute('aria-haspopup', 'listbox');
    this.btn.setAttribute('aria-expanded', 'false');
    this.btn.innerHTML = `<span class="dd-val"></span>${CHEVRON}`;
    this.label = this.btn.firstElementChild as HTMLSpanElement;
    this.list = document.createElement('div');
    this.list.className = 'dd-list';
    this.list.setAttribute('role', 'listbox');
    this.list.hidden = true;
    this.root.append(this.btn, this.list);
    sel.classList.add('dd-native');
    sel.tabIndex = -1;
    sel.after(this.root);
    // A <label> around the select would "click" the hidden native select (and pop the system list) whenever the label
    // is clicked. Move the select out of the label, so the label's control becomes our button instead.
    const label = sel.closest('label');
    if (label) label.after(sel);
    if (sel.title) this.btn.title = sel.title;

    this.btn.addEventListener('click', () => (this.list.hidden ? this.open() : this.close()));
    this.btn.addEventListener('keydown', (e) => this.onKey(e));
    this.list.addEventListener('click', (e) => {
      e.preventDefault(); // inside a label: don't let it re-click the button and reopen the list
      const o = (e.target as HTMLElement).closest<HTMLElement>('.dd-opt');
      if (o) this.pick(Number(o.dataset.i));
    });
    this.list.addEventListener('pointermove', (e) => {
      const o = (e.target as HTMLElement).closest<HTMLElement>('.dd-opt');
      if (o) this.setActive(Number(o.dataset.i));
    });
    sel.addEventListener('change', () => this.render());
    // Code that sets `select.value` / `selectedIndex` directly should show up too.
    const self = this;
    for (const prop of ['value', 'selectedIndex'] as const) {
      const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, prop)!;
      Object.defineProperty(sel, prop, {
        configurable: true,
        get() { return d.get!.call(this); },
        set(v) { d.set!.call(this, v); self.render(); },
      });
    }
    this.render();
  }

  private render() {
    this.label.textContent = this.sel.selectedOptions[0]?.textContent ?? '';
    if (!this.list.hidden) this.fill();
  }

  private fill() {
    const cur = this.sel.selectedIndex;
    this.list.innerHTML = [...this.sel.options]
      .map((o, i) => `<div class="dd-opt${i === cur ? ' on' : ''}" role="option" aria-selected="${i === cur}" data-i="${i}"><span>${escape(o.textContent ?? '')}</span>${i === cur ? CHECK : ''}</div>`)
      .join('');
    this.setActive(cur);
  }

  open() {
    if (openOne && openOne !== this) openOne.close();
    openOne = this;
    this.fill();
    this.list.hidden = false;
    this.root.classList.add('open');
    this.btn.setAttribute('aria-expanded', 'true');
    // Open upwards when there isn't room below — within the window and within any scrolling / clipping box it sits in
    // (e.g. the Settings window).
    const r = this.btn.getBoundingClientRect();
    let bottom = window.innerHeight, top = 0;
    for (let el = this.root.parentElement; el; el = el.parentElement) {
      const o = getComputedStyle(el).overflowY;
      if (o !== 'visible') {
        const b = el.getBoundingClientRect();
        bottom = Math.min(bottom, b.bottom);
        top = Math.max(top, b.top);
      }
    }
    const need = Math.min(this.list.scrollHeight, 260) + 10;
    this.root.classList.toggle('up', bottom - r.bottom < need && r.top - top > bottom - r.bottom);
    this.list.querySelector('.dd-opt.on')?.scrollIntoView({ block: 'nearest' });
  }

  close() {
    if (openOne === this) openOne = null;
    this.list.hidden = true;
    this.root.classList.remove('open', 'up');
    this.btn.setAttribute('aria-expanded', 'false');
  }

  private pick(i: number) {
    if (i >= 0 && i < this.sel.options.length && i !== this.sel.selectedIndex) {
      this.sel.selectedIndex = i;
      this.sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    this.close();
    this.btn.focus();
  }

  private setActive(i: number) {
    this.active = i;
    this.list.querySelectorAll('.dd-opt').forEach((el, j) => el.classList.toggle('act', j === i));
  }

  private onKey(e: KeyboardEvent) {
    const n = this.sel.options.length;
    const isOpen = !this.list.hidden;
    if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      e.stopPropagation(); // close just the list, not the panel / picker behind it
      this.close();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) return this.open();
      this.setActive((this.active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
      this.list.querySelector('.dd-opt.act')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (isOpen) this.pick(this.active);
      else this.open();
    } else if (e.key === 'Tab' && isOpen) this.close();
  }
}

function escape(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

/** Replace the look of these selects with the custom dropdown (idempotent). */
export function enhanceSelects(selects: Iterable<HTMLSelectElement>) {
  for (const s of selects) if (!s.classList.contains('dd-native')) new Dropdown(s);
}
