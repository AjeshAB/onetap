/**
 * The keys you play with: every action, its default keys, and the rules for changing them (Settings, CONTROLS).
 * Two keys per action, and a key does one thing only. Keys are `KeyboardEvent.code`s, mouse buttons `Mouse0`..`Mouse4`
 * (`MouseEvent.button`), '' is an empty slot. Esc, F3, the wheel and the keys of menus, replays and spectating are fixed.
 */
export type Action =
  | 'forward' | 'back' | 'left' | 'right' | 'jump' | 'sprint' | 'crouch'
  | 'fire' | 'aim' | 'aimToggle' | 'primary' | 'secondary' | 'melee' | 'lastWeapon' | 'fireMode' | 'light' | 'inspect'
  | 'scoreboard' | 'loadout' | 'chat';
export type Keys = readonly [string, string];
export type Binds = Record<Action, Keys>;

export interface ActionDef {
  id: Action;
  group: 'MOVE' | 'FIGHT' | 'GAME';
  label: string;
  keys: Keys;
}

export const ACTIONS: readonly ActionDef[] = [
  { id: 'forward', group: 'MOVE', label: 'Move forward', keys: ['KeyW', ''] },
  { id: 'back', group: 'MOVE', label: 'Move back', keys: ['KeyS', ''] },
  { id: 'left', group: 'MOVE', label: 'Move left', keys: ['KeyA', ''] },
  { id: 'right', group: 'MOVE', label: 'Move right', keys: ['KeyD', ''] },
  { id: 'jump', group: 'MOVE', label: 'Jump', keys: ['Space', ''] },
  { id: 'sprint', group: 'MOVE', label: 'Sprint', keys: ['ShiftLeft', 'ShiftRight'] },
  { id: 'crouch', group: 'MOVE', label: 'Crouch / slide', keys: ['KeyC', 'ControlLeft'] },
  { id: 'fire', group: 'FIGHT', label: 'Fire', keys: ['Mouse0', ''] },
  { id: 'aim', group: 'FIGHT', label: 'Aim (hold)', keys: ['Mouse2', ''] },
  { id: 'aimToggle', group: 'FIGHT', label: 'Aim (toggle)', keys: ['KeyZ', ''] },
  { id: 'primary', group: 'FIGHT', label: 'Sniper', keys: ['Digit1', ''] },
  { id: 'secondary', group: 'FIGHT', label: 'Sidearm', keys: ['Digit2', ''] },
  { id: 'melee', group: 'FIGHT', label: 'Knife', keys: ['Digit3', ''] },
  { id: 'lastWeapon', group: 'FIGHT', label: 'Last weapon', keys: ['KeyQ', ''] },
  { id: 'fireMode', group: 'FIGHT', label: 'Fire mode', keys: ['KeyV', ''] },
  { id: 'light', group: 'FIGHT', label: 'Laser / light', keys: ['KeyT', ''] },
  { id: 'inspect', group: 'FIGHT', label: 'Show off / ready up', keys: ['KeyF', ''] },
  { id: 'scoreboard', group: 'GAME', label: 'Scoreboard', keys: ['Tab', ''] },
  { id: 'loadout', group: 'GAME', label: 'Loadout', keys: ['KeyB', ''] },
  { id: 'chat', group: 'GAME', label: 'Chat', keys: ['Slash', ''] },
];

/** A list of what can be a key, not of what can't: Esc, F keys, Cmd, Caps Lock and the like belong to the game or the system. */
const BINDABLE = new RegExp(
  '^(Key[A-Z]|Digit\\d|Numpad(\\d|Add|Subtract|Multiply|Divide|Decimal|Enter|Equal|Comma)|Arrow(Up|Down|Left|Right)|Mouse[0-4]' +
    '|(Shift|Control|Alt)(Left|Right)|Space|Tab|Enter|Insert|Delete|Home|End|PageUp|PageDown|Backquote|Minus|Equal' +
    '|Bracket(Left|Right)|Backslash|Semicolon|Quote|Comma|Period|Slash|Intl(Backslash|Ro|Yen))$',
);
export function bindable(code: string): boolean {
  return BINDABLE.test(code);
}

/**
 * Is this press the browser's (Cmd+R, Ctrl+T)? While the game has the mouse, Ctrl and Alt are keys like any other: you
 * crouch on Ctrl. A modifier on its own is never a shortcut.
 */
export function isShortcut(e: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey'>, mouseTaken: boolean): boolean {
  if (e.metaKey && !e.code.startsWith('Meta')) return true;
  return !mouseTaken && ((e.ctrlKey && !e.code.startsWith('Control')) || (e.altKey && !e.code.startsWith('Alt')));
}

export function defaultBinds(): Binds {
  return Object.fromEntries(ACTIONS.map((a) => [a.id, a.keys])) as Binds;
}

export function isBound(b: Binds, a: Action, code: string): boolean {
  return code !== '' && (b[a][0] === code || b[a][1] === code);
}

const without = (k: Keys, code: string): Keys => [k[0] === code ? '' : k[0], k[1] === code ? '' : k[1]];

/** `code` on one slot of an action ('' clears it). A key that was elsewhere moves; `lost` is the other action it was on. */
export function rebind(b: Binds, a: Action, slot: 0 | 1, code: string): { binds: Binds; lost: Action | null } {
  const binds = { ...b };
  let lost: Action | null = null;
  for (const { id } of ACTIONS) {
    if (!isBound(b, id, code)) continue;
    binds[id] = without(b[id], code);
    if (id !== a) lost = id;
  }
  binds[a] = slot === 0 ? [code, binds[a][1]] : [binds[a][0], code];
  return { binds, lost };
}

/** Saved binds, made safe: bad codes go and no key is there twice. An action the save doesn't know, or with nothing usable
 * left (cleared on purpose is fine), gets its defaults still free. */
export function cleanBinds(raw: unknown): Binds {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const used = new Set<string>();
  const take = (v: unknown) => {
    if (typeof v !== 'string' || !bindable(v) || used.has(v)) return '';
    used.add(v);
    return v;
  };
  const binds = {} as Record<Action, Keys>;
  for (const { id } of ACTIONS) {
    const v = saved[id];
    if (Array.isArray(v) && ((v[0] === '' && v[1] === '') || v.some((c) => typeof c === 'string' && bindable(c)))) binds[id] = [take(v[0]), take(v[1])];
  }
  for (const { id, keys } of ACTIONS) binds[id] ??= [take(keys[0]), take(keys[1])];
  return binds;
}
