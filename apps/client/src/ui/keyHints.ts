import { defaultBinds, type Action, type Binds } from '../input/keybinds.ts';

/**
 * The keys in hints and help, as the player set them. In HTML: `data-bind="loadout"` shows an action's first key,
 * `data-binds="forward,left"` holds a <kbd> for every key of those actions. Code that writes its own HTML uses `kbd()`.
 */
const NAMES: Record<string, string> = {
  '': '–', Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'M4', Mouse4: 'M5',
  ShiftLeft: 'SHIFT', ShiftRight: 'R SHIFT', ControlLeft: 'CTRL', ControlRight: 'R CTRL', AltLeft: 'ALT', AltRight: 'R ALT',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', PageUp: 'PG UP', PageDown: 'PG DN', Insert: 'INS', Delete: 'DEL',
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/', IntlBackslash: '<', IntlRo: 'RO', IntlYen: '¥',
  NumpadAdd: 'NUM +', NumpadSubtract: 'NUM -', NumpadMultiply: 'NUM *', NumpadDivide: 'NUM /', NumpadDecimal: 'NUM .', NumpadComma: 'NUM ,', NumpadEqual: 'NUM =',
};
type Layout = ReadonlyMap<string, string>;

let binds: Binds = defaultBinds();
/** What's printed on the keys, where the browser tells (Chrome, Edge). Without it: a US keyboard. */
let printed: Layout | undefined;

/** A key's name on its keycap. */
export function keyLabel(code: string, layout: Layout | undefined = printed): string {
  if (code.startsWith('Digit')) return code.slice(5);
  const own = layout?.get(code)?.trim(), big = own?.toUpperCase();
  if (own && big) return big.length === own.length ? big : own; // (ß: its capital would be SS)
  return NAMES[code] ?? (code.startsWith('Key') ? code.slice(3) : code.startsWith('Numpad') ? `NUM ${code.slice(6).toUpperCase()}` : code.toUpperCase());
}

const firstKey = (a: Action) => keyLabel(binds[a][0] || binds[a][1]);
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** HTML of one hint: the action's first key. */
export function kbd(a: Action, tag = 'kbd', cls = ''): string {
  return `<${tag}${cls ? ` class="${cls}"` : ''} data-bind="${a}">${escape(firstKey(a))}</${tag}>`;
}

function relabel() {
  for (const el of document.querySelectorAll<HTMLElement>('[data-bind]')) el.textContent = firstKey(el.dataset.bind as Action);
  for (const el of document.querySelectorAll<HTMLElement>('[data-binds]')) {
    const keys = el.dataset.binds!.split(',').flatMap((a) => binds[a as Action].filter((c) => c !== ''));
    el.replaceChildren(...(keys.length ? keys : ['']).map((c) => Object.assign(document.createElement('kbd'), { textContent: keyLabel(c) })));
  }
}

/** The player's keys, now and whenever they change: every hint on the page follows. */
export function setHintBinds(b: Binds): void {
  binds = b;
  relabel();
}

/** Asks the browser what's printed on the keys; `then` runs if it knows. */
export async function readKeyboard(then: () => void): Promise<void> {
  const kb = (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<Layout> } }).keyboard;
  try {
    const map = await kb?.getLayoutMap?.();
    if (!map) return;
    printed = map;
    relabel();
    then();
  } catch {
    /* not allowed here: the US names stay */
  }
}
