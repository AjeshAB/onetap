/**
 * Keybinds (input/keybinds.ts): changing a key, what can't be a key, and what becomes of damaged saves.
 *   npx tsx scripts/keybinds-test.ts
 */
import assert from 'node:assert/strict';
import { bindable, cleanBinds, defaultBinds, isBound, rebind } from '../apps/client/src/input/keybinds.ts';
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
  assert.deepEqual(cleanBinds({ jump: ['Escape', 5] }).jump, ['', '']);
  assert.deepEqual(cleanBinds({ fire: ['', ''] }).fire, ['', '']);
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
});

console.log(fails ? `${fails} FAILED` : 'all PASS');
process.exit(fails ? 1 : 0);
