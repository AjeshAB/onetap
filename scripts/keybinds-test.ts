/**
 * Keybinds (input/keybinds.ts): changing a key, what can't be a key, and what becomes of damaged saves.
 *   npx tsx scripts/keybinds-test.ts
 */
import assert from 'node:assert/strict';
import { bindable, cleanBinds, defaultBinds, isBound, isShortcut, rebind } from '../apps/client/src/input/keybinds.ts';
import { keyLabel } from '../apps/client/src/ui/keyHints.ts';

let fails = 0;
const test = (what: string, run: () => void) => {
  try {
    run();
    console.log(`PASS  ${what}`);
  } catch (e) {
    fails++;
    console.log(`FAIL  ${what}\n${(e as Error).message}`);
  }
};
const d = defaultBinds();

test('a taken key moves, and says who lost it', () => {
  const r = rebind(d, 'jump', 0, 'KeyC');
  assert.deepEqual(r.binds.jump, ['KeyC', '']);
  assert.deepEqual(r.binds.crouch, ['', 'ControlLeft']);
  assert.equal(r.lost, 'crouch');
  assert.deepEqual(d, defaultBinds()); // the old binds are untouched
});
test('from its own other slot it just moves', () => {
  const r = rebind(d, 'crouch', 1, 'KeyC');
  assert.deepEqual(r.binds.crouch, ['', 'KeyC']);
  assert.equal(r.lost, null);
});
test('a slot can be cleared', () => assert.deepEqual(rebind(d, 'fire', 0, '').binds.fire, ['', '']));
test('what can be a key', () => {
  for (const c of ['KeyP', 'Mouse3', 'Mouse4', 'AltLeft', 'ArrowUp', 'Numpad5', 'IntlBackslash']) assert.ok(bindable(c), c);
  for (const c of ['', 'Escape', 'Backspace', 'F3', 'F11', 'MetaLeft', 'MetaRight', 'ContextMenu', 'Mouse5']) assert.ok(!bindable(c), c);
});
test('isBound looks at both slots, and never matches an empty one', () => {
  assert.ok(isBound(d, 'crouch', 'KeyC') && isBound(d, 'crouch', 'ControlLeft'));
  assert.ok(!isBound(d, 'crouch', 'KeyB') && !isBound(d, 'jump', ''));
});
test('nonsense in the save: the defaults', () => {
  for (const bad of [undefined, null, 7, 'x', [], {}]) assert.deepEqual(cleanBinds(bad), d);
});
test('bad codes go, a key cleared on purpose stays cleared', () => {
  assert.deepEqual(cleanBinds({ jump: ['Escape', 'KeyP'] }).jump, ['', 'KeyP']);
  assert.deepEqual(cleanBinds({ fire: ['', ''] }).fire, ['', '']);
});
test('a damaged entry with nothing usable left gets its defaults', () => {
  assert.deepEqual(cleanBinds({ fire: ['Foo', null] }).fire, ['Mouse0', '']);
  assert.deepEqual(cleanBinds({ crouch: ['Escape', 5], jump: ['KeyC', ''] }).crouch, ['', 'ControlLeft']); // (only those still free)
});
test("the browser's shortcuts stay its own", () => {
  const e = { code: 'KeyR', metaKey: false, ctrlKey: false, altKey: false };
  assert.ok(isShortcut({ ...e, metaKey: true }, false) && isShortcut({ ...e, metaKey: true }, true));
  assert.ok(isShortcut({ ...e, ctrlKey: true }, false));
  assert.ok(!isShortcut({ ...e, ctrlKey: true }, true), 'crouching on Ctrl in a game, keys still count');
  assert.ok(!isShortcut(e, false) && !isShortcut({ ...e, code: 'ControlLeft', ctrlKey: true }, false) && !isShortcut({ ...e, code: 'AltLeft', altKey: true }, false));
});
test('no key does two things after loading', () => {
  const dup = cleanBinds({ jump: ['KeyP', ''], chat: ['KeyP', ''] });
  assert.deepEqual(dup.jump, ['KeyP', '']);
  assert.deepEqual(dup.chat, ['', '']);
  const old = cleanBinds({ jump: ['KeyB', ''] }); // loadout missing from the save: its default B is taken
  assert.deepEqual(old.jump, ['KeyB', '']);
  assert.deepEqual(old.loadout, ['', '']);
});

test('what a key is called', () => {
  const labels = { KeyW: 'W', Digit1: '1', Space: 'SPACE', Tab: 'TAB', ShiftLeft: 'SHIFT', ShiftRight: 'R SHIFT', ControlLeft: 'CTRL', ControlRight: 'R CTRL',
    AltLeft: 'ALT', Slash: '/', ArrowUp: '↑', Numpad5: 'NUM 5', Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'M4', Mouse4: 'M5', '': '–' };
  for (const [c, l] of Object.entries(labels)) assert.equal(keyLabel(c), l);
});
test('by what is printed on it, where the browser knows', () => {
  const azerty = new Map([['KeyW', 'z']]);
  assert.equal(keyLabel('KeyW', azerty), 'Z');
  assert.equal(keyLabel('Space', azerty), 'SPACE');
  assert.equal(keyLabel('Minus', new Map([['Minus', 'ß']])), 'ß'); // (German: its capital is two letters)
});

// Input, on a page that isn't there: the listeners it adds, called by hand.
const on: Record<string, (e: object) => void> = {};
const page = { addEventListener: (type: string, f: (e: object) => void) => (on[type] = f), pointerLockElement: null };
Object.assign(globalThis, { window: page, document: page });
const { Input } = await import('../apps/client/src/input/Input.ts');
const press = (type: string, e: object) => {
  let prevented = false;
  on[type]!({ ...e, preventDefault: () => (prevented = true) });
  return prevented;
};

test('a key without a name does nothing', () => {
  const input = new Input({} as HTMLCanvasElement);
  input.locked = true;
  press('keydown', { code: '' });
  assert.ok(!input.fire && !input.held('jump') && !input.tapped('primary'));
  press('keydown', { code: 'Space' });
  assert.ok(input.held('jump') && input.tapped('jump') && !input.tapped('jump'));
});
test('a side button that is one of your keys never goes back a page', () => {
  const input = new Input({} as HTMLCanvasElement);
  input.setBinds(rebind(d, 'loadout', 0, 'Mouse3').binds);
  input.locked = true;
  assert.ok(press('mousedown', { button: 3 }));
  input.locked = false; // (the tablet took the mouse back before the button came up)
  assert.ok(press('mouseup', { button: 3 }) && press('mousedown', { button: 3 }));
  assert.ok(!press('mouseup', { button: 4 }), 'the other one stays the browser\'s');
});

test('a spectator, who keeps the mouse, can use every key', () => {
  const input = new Input({} as HTMLCanvasElement);
  input.keysOnly = () => true;
  input.setBinds(rebind(rebind(d, 'scoreboard', 0, 'ControlLeft').binds, 'chat', 0, 'Mouse1').binds);
  press('keydown', { code: 'ControlLeft', ctrlKey: true });
  assert.ok(input.held('scoreboard'));
  press('keyup', { code: 'ControlLeft' });
  assert.ok(!input.held('scoreboard'));
  press('mousedown', { button: 1 });
  assert.ok(input.tapped('chat'));
  press('keydown', { code: 'KeyR', ctrlKey: true });
  assert.ok(!input.keys.has('KeyR'), "Ctrl+R is still the browser's");
  input.keysOnly = () => false;
  press('mouseup', { button: 1 });
  press('mousedown', { button: 1 });
  assert.ok(!input.tapped('chat'), 'not on the menus');
});
test('AltGr on Windows comes with a left Ctrl nobody pressed', () => {
  const input = new Input({} as HTMLCanvasElement);
  input.locked = true;
  press('keydown', { code: 'ControlLeft', ctrlKey: true });
  press('keydown', { code: 'AltRight', key: 'AltGraph', ctrlKey: true, altKey: true });
  assert.ok(!input.held('crouch') && !input.tapped('crouch') && input.keys.has('AltRight'));
  press('keydown', { code: 'ControlLeft', ctrlKey: true, repeat: true });
  assert.ok(!input.held('crouch'));
});
test("Firefox's quick find stays shut in a game", () => {
  const input = new Input({} as HTMLCanvasElement);
  input.setBinds(rebind(d, 'chat', 0, 'KeyT').binds);
  input.locked = true;
  assert.ok(press('keydown', { code: 'Slash', key: '/' }) && press('keydown', { code: 'Quote', key: "'" }) && press('keydown', { code: 'Digit7', key: '/' }));
});

test('laser / light is T; whoever put something else there keeps it', () => {
  assert.deepEqual(d.light, ['KeyT', '']);
  const { light: _, ...before } = rebind(d, 'chat', 0, 'KeyT').binds; // (saved before there was such an action)
  const b = cleanBinds(before);
  assert.deepEqual(b.chat, ['KeyT', '']);
  assert.deepEqual(b.light, ['', '']);
});

console.log(fails ? `${fails} FAILED` : 'all PASS');
process.exit(fails ? 1 : 0);
