/**
 * Attachments, the rules (packages/shared/src/weapons/attachments.ts; docs/design/WEAPONS.md), no server needed.
 *   npx tsx scripts/attachments-test.ts
 */
import {
  DEFAULT_LOADOUT, G18, HANDCANNON, LONGBOW, SERVICE, SIXER, SPARROW, WHISPER, cleanAttachments, createWeaponState, currentSpread, effectiveGun, makeLoadout, modsFor,
  oneTapKills, sameMods, shotRng, tickWeapon, type GunDef,
} from '@blockops/shared';
import { cleanReticles } from '../apps/client/src/render/Reticles.ts';
import { loadSettings } from '../apps/client/src/ui/settings.ts';

let fails = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
};
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

const fits = (g: GunDef) => [g.slots?.optic, g.slots?.barrel, g.slots?.rail].map((l) => (l ?? []).join()).join(' | ');
for (const g of [LONGBOW, SPARROW]) check(fits(g) === ' |  | laser-a,laser-b,flashlight-a,flashlight-b', `${g.name}: rail only`);
for (const g of [SERVICE, WHISPER, G18]) check(fits(g) === 'reddot-b,magnified-b | suppressor | laser-a,laser-b,flashlight-b', `${g.name}: all three`);
for (const g of [HANDCANNON, SIXER]) check(fits(g) === 'reddot-b,magnified-b |  | laser-a,laser-b,flashlight-b', `${g.name}: no suppressor`);

check([SERVICE, WHISPER, G18].map((g) => effectiveGun(g, true).damage).join() === '28,30,22', 'suppressed damage');
check(effectiveGun(SERVICE, false) === SERVICE && effectiveGun(SERVICE, true) === effectiveGun(SERVICE, true), 'the suppressed gun is made once');
check(effectiveGun(LONGBOW, true) === LONGBOW, 'no suppressor to put on: the gun itself');
check(oneTapKills(effectiveGun(G18, true), 'head', false), 'a suppressed headshot still kills');

/** Standing still on the ground. */
const spread = (gun: GunDef, o: { rail?: string; railOn?: boolean; ads: number; suppressed?: boolean }) => {
  const st = createWeaponState([gun, ...makeLoadout(DEFAULT_LOADOUT).slice(1)], { suppressed: [!!o.suppressed, false, false], optic: ['', '', ''], rail: [o.rail ?? '', '', ''] });
  st.ads = o.ads;
  st.railOn = o.railOn ?? true;
  return currentSpread(effectiveGun(gun, st.suppressed[0]!), st, { speed: 0, grounded: true, crouched: false });
};
check(near(spread(LONGBOW, { rail: 'laser-a', ads: 0 }), 0.8 * spread(LONGBOW, { ads: 0 })), 'laser: 20% tighter unscoped');
check(spread(LONGBOW, { rail: 'laser-a', railOn: false, ads: 0 }) === spread(LONGBOW, { ads: 0 }), 'laser off: nothing');
check(spread(LONGBOW, { rail: 'laser-a', ads: 1 }) === spread(LONGBOW, { ads: 1 }), 'laser scoped in: nothing');
check(spread(SIXER, { rail: 'flashlight-b', ads: 0 }) === spread(SIXER, { ads: 0 }), 'a light changes nothing');
check(spread(WHISPER, { suppressed: true, ads: 0 }) < spread(WHISPER, { ads: 0 }), 'the Whisper gets more accurate');
check(spread(SERVICE, { suppressed: true, ads: 0 }) === spread(SERVICE, { ads: 0 }), 'the Service does not');

/** How far the gun is up after a third of a second of aiming. */
const aimed = (optic: string) => {
  const guns = [SERVICE], st = createWeaponState(guns, { suppressed: [false], optic: [optic], rail: [''] });
  for (let i = 0; i < 20; i++) tickWeapon(guns, st, { fire: false, alt: true, reload: false, toggleMode: false, slot: 0 }, { speed: 0, grounded: true, crouched: false }, 1 / 60, (k) => shotRng(1, i, k));
  return st.ads;
};
check(aimed('reddot-b') === aimed('') && aimed('magnified-b') < aimed('') && near(Math.log(1 - 14 / 60 * 0.9) * 20, Math.log(1 - aimed('magnified-b'))), 'the 2x scope: aiming in is 10% slower, the Micro Dot costs nothing');

const junk = [null, 7, 'x', [], { kv47: { rail: 'laser-a' } }, { longbow: null }, { butterfly: { rail: 'laser-a' } }, { longbow: { optic: 'reddot-b', rail: ['laser-a'] } }, JSON.parse('{"__proto__":{"rail":"laser-a"}}'), { constructor: { rail: 'laser-a' } }];
for (const j of junk) check(Object.values(cleanAttachments(j)).every((a) => !Object.keys(a).length), `junk: ${JSON.stringify(j)}`);
check(JSON.stringify(cleanAttachments({ service: { optic: 'holo-b', rail: 'laser-b' } })) === '{"service":{"rail":"laser-b"}}', 'a part that is gone goes, the rest stays');

const mods = modsFor(makeLoadout(['sparrow', 'g18', 'tanto']), { sparrow: { rail: 'flashlight-a' }, longbow: { rail: 'laser-a' }, g18: { barrel: 'suppressor', optic: 'reddot-b' } });
check(JSON.stringify(mods) === '{"suppressed":[false,true,false],"optic":["","reddot-b",""],"rail":["flashlight-a","",""]}', 'each gun gets its own parts');
check(sameMods(mods, structuredClone(mods)) && !sameMods(mods, { ...mods, optic: ['', '', ''] }), 'telling two sets apart');

check(JSON.stringify(cleanReticles({ 'reddot-b': { shape: 'star', color: 'red' } })) === '{}', 'a reticle there is no such shape of');
check(JSON.stringify(cleanReticles({ 'reddot-b': { shape: 'cross', color: 'green', x: 1 }, 'holo-b': { shape: 'dot', color: 'red' } })) === '{"reddot-b":{"shape":"cross","color":"green"}}', 'reticles: the good ones stay');

const saved = { attachments: { g18: { optic: 'reddot-b', barrel: 'suppressor' }, kv47: { optic: 'holo-b' } }, reticles: { 'reddot-b': { shape: 'x', color: 'blue' }, junk: 1 } };
const load = (o: unknown) => {
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => (o === null ? null : JSON.stringify(o)) };
  const { attachments, reticles } = loadSettings();
  return JSON.stringify({ attachments, reticles });
};
check(load(saved) === '{"attachments":{"g18":{"optic":"reddot-b","barrel":"suppressor"}},"reticles":{"reddot-b":{"shape":"x","color":"blue"}}}', 'saved choices come back, cleaned');
check(load({}) === '{"attachments":{},"reticles":{}}' && load(null) === load({}) && load({ attachments: 'x', reticles: 5 }) === load({}), 'nothing saved, or damaged: nothing on');

console.log(fails ? `\n${fails} FAILED` : '\nall good');
process.exit(fails ? 1 : 0);
