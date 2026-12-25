import type { UiSfx } from '../audio/UiSfx.ts';

/**
 * Keyboard navigation + sounds for the tablet (owner, 2026-12-14: "very satisfying to navigate", everything reachable
 * from the keyboard, a sound for every action).
 *
 *  - Arrow keys move focus to the nearest control in that direction (spatial, so grids and side columns just work).
 *    Sliders keep ← → for their value and text boxes keep ← → for the caret; ↑ ↓ always move on.
 *  - Enter / Space press the focused control (buttons natively; switches too).
 *  - Q / E: previous / next tab (keycaps shown at the ends of the tab bar).
 *  - Esc / B / F keep their LoadoutPanel meanings; this only adds their sounds.
 *
 * Sounds are wired by delegation on the tablet root, so every page (PLAY, LOADOUT, results…) gets them without
 * knowing about it.
 */
const FOCUSABLE = 'button:not([disabled]), input:not([type=hidden]):not([disabled]), [tabindex]:not([tabindex="-1"])';
const HOVERABLE = 'button, [role=button], label.set-row, .seg-slider, .dd-opt, input[type=checkbox]';
const CONFIRM = '.pt-go, .tm-btn.main, #create-go';
const BACK = '.tab-back, .tab-x';
const EQUIP = '.tab-card, .tab-att, .tab-opt, .tab-ret';
const SELECT = '.pt-map, .pt-room, .vote-card, .dd-opt, .set-choice button, .skin-grid > *, .seg button, .pt-practice';

/** Distance between two 1-D ranges (0 when they overlap). */
const gap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.max(a0, b0) - Math.min(a1, b1));

/** Is the player driving with the keyboard right now? (Last input was a key, not the mouse.) */
let kbd = false;
window.addEventListener('keydown', () => (kbd = true), true);
window.addEventListener('pointerdown', () => (kbd = false), true);
window.addEventListener('pointermove', (e) => {
  if (Math.abs(e.movementX) + Math.abs(e.movementY) > 3) kbd = false;
}, true);
/** The page that redraws itself asks, to put focus back where the player was. */
export const kbdMode = () => kbd;

export class TabletNav {
  private hovered: Element | null = null;
  private wasOpen: boolean;

  constructor(
    private root: HTMLElement,
    private sfx: UiSfx,
    private isOpen: () => boolean,
  ) {
    this.wasOpen = !root.hidden;
    this.addKeyHints();
    window.addEventListener('keydown', (e) => this.onKey(e), true);
    // Keyboard → (after LoadoutPanel's own handler, which ran first in the capture phase) the sounds for its keys.
    window.addEventListener('keydown', (e) => this.afterPanelKey(e));

    root.addEventListener('pointerover', (e) => {
      const el = (e.target as Element).closest(HOVERABLE);
      if (el === this.hovered) return;
      this.hovered = el;
      if (el && !(el as HTMLButtonElement).disabled) this.sfx.hover();
    });
    root.addEventListener('pointerleave', () => (this.hovered = null));
    // Keys LoadoutPanel handles itself (1-4, R, C) ask for their sound this way.
    root.addEventListener('tablet-sfx', (e) => {
      const k = (e as CustomEvent<string>).detail;
      if (k === 'select') this.sfx.select();
      else this.sfx.press();
    });
    // A page redrew under keyboard focus (picked something, switched view): land on what's selected there, silently,
    // so the arrows carry on without a first press to find your place again.
    let pending = 0;
    new MutationObserver(() => {
      if (pending || !kbd || !this.isOpen()) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        const a = document.activeElement as HTMLElement | null;
        if (!kbd || !this.isOpen() || (a && a !== document.body && this.root.contains(a) && this.visible(a))) return;
        const all = this.candidates();
        const pick = all.find((el) => el.matches('.on, .selected, [aria-selected=true]'));
        pick?.focus({ preventScroll: true });
      });
    }).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    root.addEventListener('click', (e) => this.onClick(e), true);
    root.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.type === 'checkbox') this.sfx.toggle(t.checked);
    });
    // Sliders: a detent tick each time another block lights up.
    const lastBlock = new WeakMap<HTMLInputElement, number>();
    root.addEventListener('input', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.type !== 'range') return;
      const min = Number(t.min || 0), max = Number(t.max || 100);
      const f = (Number(t.value) - min) / (max - min || 1);
      const b = Math.round(f * 20);
      if (lastBlock.get(t) === b) return;
      lastBlock.set(t, b);
      this.sfx.step(f);
    });
    // Power on / off with the tablet itself.
    new MutationObserver(() => {
      const open = !root.hidden;
      if (open === this.wasOpen) return;
      this.wasOpen = open;
      this.sfx.open(open);
      if (!open) this.hovered = null;
    }).observe(root, { attributes: true, attributeFilter: ['hidden'] });
  }

  /** Q / E keycaps at the two ends of every tab bar. */
  private addKeyHints() {
    const add = () => {
      for (const nav of this.root.querySelectorAll<HTMLElement>('.tab-tabs')) {
        if (nav.querySelector('.tab-keyq')) continue;
        nav.insertAdjacentHTML('afterbegin', '<i class="key-glyph cap tab-keyq" aria-hidden="true">Q</i>');
        nav.insertAdjacentHTML('beforeend', '<i class="key-glyph cap tab-keye" aria-hidden="true">E</i>');
      }
    };
    add();
    new MutationObserver(add).observe(this.root, { childList: true, subtree: true });
  }

  private onClick(e: MouseEvent) {
    const t = e.target as HTMLElement;
    if (t.closest('input[type=checkbox], label.row-check, .seg-slider')) return; // switches / sliders: their own sounds
    const tabBtn = t.closest<HTMLElement>('.tab-tab');
    if (tabBtn) {
      if (tabBtn.classList.contains('on')) return;
      const all = this.tabs();
      const cur = all.findIndex((b) => b.classList.contains('on'));
      this.sfx.tab(all.indexOf(tabBtn) >= cur ? 1 : -1);
      return;
    }
    const el = t.closest<HTMLElement>('button, [role=button], .tab-slot');
    if (!el || (el as HTMLButtonElement).disabled) return;
    if (el.matches(CONFIRM)) this.sfx.confirm();
    else if (el.matches(BACK)) this.sfx.back();
    else if (el.matches(EQUIP)) this.sfx.equip();
    else if (el.matches(SELECT) || el.closest(SELECT)) this.sfx.select();
    else this.sfx.press();
  }

  private tabs(): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>('.tab-tab')].filter((b) => !b.hidden && b.offsetParent !== null);
  }

  private visible(el: HTMLElement) {
    if (el.closest('[hidden]') || el.matches('select, .dd-native')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2;
  }

  private candidates(): HTMLElement[] {
    // Inside the tab only: the tab bar is Q / E's job (owner), so arrows never land on it.
    return [...this.root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => this.visible(el) && !el.closest('.tab-bar, .tab-tabs'));
  }

  private onKey(e: KeyboardEvent) {
    if (!this.isOpen() || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement;
    const inRoot = this.root.contains(t);
    if (inRoot && t.closest('.dd.open')) return; // an open dropdown list owns the keys
    const typing = t instanceof HTMLInputElement && (t.type === 'text' || t.type === 'search' || !t.type) && inRoot;

    if ((e.code === 'KeyQ' || e.code === 'KeyE') && !typing) {
      const all = this.tabs();
      let cur = all.findIndex((b) => b.classList.contains('on'));
      // On HOW TO PLAY (the "?" after the last tab, not a tab itself): Q steps back onto the last tab.
      if (cur < 0 && this.root.querySelector('.tab-helpbtn.on')) cur = all.length;
      const next = all[cur + (e.code === 'KeyE' ? 1 : -1)];
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!next) return this.sfx.deny();
      (document.activeElement as HTMLElement | null)?.blur();
      next.click();
      return;
    }

    const dir = e.key === 'ArrowLeft' ? 'l' : e.key === 'ArrowRight' ? 'r' : e.key === 'ArrowUp' ? 'u' : e.key === 'ArrowDown' ? 'd' : null;
    if (dir) {
      // ← → stay with sliders and text boxes.
      if (inRoot && (dir === 'l' || dir === 'r') && (typing || (t as HTMLInputElement).type === 'range')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.go(dir, inRoot ? t : null);
      return;
    }

    if (e.key === 'Enter' && inRoot && t instanceof HTMLInputElement && t.type === 'checkbox') {
      e.preventDefault();
      t.click();
    }
  }

  /** Sounds for the keys LoadoutPanel handles (it marks them handled with preventDefault). */
  private afterPanelKey(e: KeyboardEvent) {
    if (!e.defaultPrevented) return;
    if (e.code === 'Escape' && this.isOpen()) this.sfx.back();
    else if (e.code === 'KeyF' && this.isOpen()) this.sfx.press();
  }

  /** Move focus to the nearest control in direction `d` (from `from`, or a sensible start). */
  private go(d: 'l' | 'r' | 'u' | 'd', from: HTMLElement | null) {
    const all = this.candidates();
    if (!all.length) return;
    const cur = from && all.includes(from) ? from : null;
    if (!cur) {
      // Start on what's selected in the page, else the first control under the tab bar.
      const content = all;
      const pick =
        content.find((el) => el.matches('.on, [aria-selected=true]')) ??
        content.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top || a.getBoundingClientRect().left - b.getBoundingClientRect().left)[0] ??
        all[0]!;
      return this.focus(pick);
    }
    const c = cur.getBoundingClientRect();
    const cx = c.left + c.width / 2, cy = c.top + c.height / 2;
    let best: HTMLElement | null = null, bestScore = Infinity;
    for (const el of all) {
      if (el === cur) continue;
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      let main: number, side: number;
      if (d === 'r' || d === 'l') {
        if (d === 'r' ? x <= cx + 4 : x >= cx - 4) continue;
        main = d === 'r' ? r.left - c.right : c.left - r.right;
        side = gap(r.top, r.bottom, c.top, c.bottom) + Math.abs(y - cy) * 0.25;
      } else {
        if (d === 'd' ? y <= cy + 4 : y >= cy - 4) continue;
        main = d === 'd' ? r.top - c.bottom : c.top - r.bottom;
        side = gap(r.left, r.right, c.left, c.right) + Math.abs(x - cx) * 0.25;
      }
      const score = Math.max(0, main) + side * 2;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    if (best) this.focus(best);
    else this.sfx.deny(); // edge of the screen: a soft knock instead of silence
  }

  private focus(el: HTMLElement) {
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: el.closest('.cz-opts') ? 'smooth' : 'auto' });
    this.sfx.move();
  }
}
