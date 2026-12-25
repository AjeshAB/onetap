import { ACTIONS, bindable, rebind, type Action, type ActionDef, type Binds } from '../input/keybinds.ts';
import { keyLabel } from './keyHints.ts';

const GROUPS: readonly ActionDef['group'][] = ['MOVE', 'FIGHT', 'GAME'];
const labelOf = (a: Action) => ACTIONS.find((x) => x.id === a)!.label;

interface Box {
  action: Action;
  slot: 0 | 1;
  btn: HTMLButtonElement;
}

/**
 * CONTROLS in Settings: every action with its two keys. Click a key and it waits for the next one: any key or mouse
 * button takes the place, Esc leaves it, Backspace clears it. The left button only counts on the waiting key itself, so
 * clicking elsewhere never takes it from Fire.
 *
 * Its listeners run first (made before the tablet's, on window, capturing) and keep what they use to themselves: the
 * tablet would switch tabs on Q.
 */
export class KeybindForm {
  private boxes: Box[] = [];
  private rows = new Map<Action, HTMLElement>();
  private note = document.createElement('p');
  private waiting: Box | null = null;
  /** The rest of a press we took (its keyup, its mouseup and click) is ours too. */
  private tookKey = '';
  private tookButton = -1;
  /** A left Ctrl waits a moment: AltGr on Windows sends one first, then the right Alt it means. */
  private ctrlTimer = 0;

  constructor(private root: HTMLElement, private get: () => Binds, private set: (b: Binds) => void) {
    for (const group of GROUPS) {
      const col = document.createElement('div');
      col.className = 'kb-col';
      col.append(Object.assign(document.createElement('small'), { textContent: group }));
      for (const a of ACTIONS) if (a.group === group) col.append(this.row(a));
      root.append(col);
    }
    this.note.className = 'kb-note';
    this.note.setAttribute('aria-live', 'polite');
    root.append(this.note);

    window.addEventListener('keydown', (e) => this.onKey(e), true);
    window.addEventListener('keyup', (e) => {
      if (!this.tookKey || e.code !== this.tookKey) return;
      this.tookKey = '';
      eat(e);
    }, true);
    window.addEventListener('mousedown', (e) => this.onMouse(e), true);
    for (const type of ['mouseup', 'click', 'auxclick'] as const) {
      window.addEventListener(type, (e) => {
        if (e.button !== this.tookButton) return;
        if (type !== 'mouseup') this.tookButton = -1;
        eat(e);
      }, true);
    }
    window.addEventListener('blur', () => this.wait(null));
    this.sync();
  }

  /** Everything back to how it was: an old note would be wrong now. */
  clearNote(): void {
    this.note.textContent = '';
  }

  /** Shows the binds as they are now. */
  sync(): void {
    const b = this.get();
    for (const box of this.boxes) {
      const code = b[box.action][box.slot], on = box === this.waiting;
      box.btn.textContent = on ? 'PRESS A KEY' : keyLabel(code);
      box.btn.classList.toggle('on', on);
      box.btn.classList.toggle('none', !on && !code);
      box.btn.setAttribute('aria-label', `${labelOf(box.action)}, key ${box.slot + 1}: ${on ? 'press a key' : code ? keyLabel(code) : 'none'}`);
    }
    for (const [a, row] of this.rows) row.classList.toggle('unbound', !b[a][0] && !b[a][1]);
  }

  private row(a: ActionDef): HTMLElement {
    const row = document.createElement('div');
    row.className = 'kb-row';
    row.append(Object.assign(document.createElement('span'), { textContent: a.label }));
    for (const slot of [0, 1] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const box: Box = { action: a.id, slot, btn };
      btn.addEventListener('click', () => {
        this.note.textContent = 'Esc cancels, Backspace clears. For the left mouse button, click the same key again.';
        this.wait(box);
      });
      this.boxes.push(box);
      row.append(btn);
    }
    this.rows.set(a.id, row);
    return row;
  }

  private wait(box: Box | null) {
    window.clearTimeout(this.ctrlTimer);
    if (box === this.waiting) return;
    if (!box) this.note.textContent = '';
    this.waiting = box;
    this.sync();
  }

  private onKey(e: KeyboardEvent) {
    this.tookKey = '';
    this.tookButton = -1;
    if (!this.waiting) return;
    if (this.root.offsetParent === null) return this.wait(null); // (gone from the screen meanwhile)
    if (e.metaKey && !e.code.startsWith('Meta')) return; // (Cmd+R and the like are the browser's)
    eat(e);
    this.tookKey = e.code;
    if (e.repeat) return;
    window.clearTimeout(this.ctrlTimer);
    if (e.code === 'Escape') this.wait(null);
    else if (e.code === 'Backspace') this.take('');
    else if (e.code === 'ControlLeft') this.ctrlTimer = window.setTimeout(() => this.take('ControlLeft'), 50);
    else if (bindable(e.code)) this.take(e.code);
    else this.note.textContent = "That key can't be used.";
  }

  private onMouse(e: MouseEvent) {
    this.tookButton = -1;
    if (!this.waiting) return;
    if (this.root.offsetParent === null || (e.button === 0 && !this.waiting.btn.contains(e.target as Node))) return this.wait(null);
    eat(e);
    this.tookButton = e.button;
    if (e.button === 0 && e.detail > 1) return; // (a double click only wanted to start)
    if (bindable(`Mouse${e.button}`)) this.take(`Mouse${e.button}`);
  }

  private take(code: string) {
    const { action, slot } = this.waiting!;
    const { binds, lost } = rebind(this.get(), action, slot, code);
    this.wait(null);
    this.set(binds);
    if (lost) this.note.textContent = `${keyLabel(code)} was on ${labelOf(lost)}. It's on ${labelOf(action)} now.`;
    this.sync();
  }
}

function eat(e: Event) {
  e.preventDefault();
  e.stopImmediatePropagation();
}
