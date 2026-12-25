/**
 * One Tap's rules (packages/shared/src/onetap.ts; docs/design/GAME_MODES.md), no server needed.
 *   npx tsx scripts/onetap-rules-test.ts
 */
import {
  BUTTERFLY, DEFAULT_LOADOUT, LONGBOW, MAPS, MELEES, MOVE, ONETAP, PRIMARIES, SECONDARIES, SIXER, SPARROW, TICK_DT, WEAPONS, commandsFor, createMoveState, createWeaponState, currentSpread, hasOneTap,
  makeLoadout, oneTapKills, oneTapLoadout, stepMovement, type GunDef, type MoveInput,
} from '@blockops/shared';

let fails = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
};

check(ONETAP.killLimit === 30 && ONETAP.killLimits.join() === '20,30,40,50' && ONETAP.timeLimit === 10 && ONETAP.fov === 105, 'first to 30, 10 minutes, a view of 105');
for (const g of [LONGBOW, SPARROW]) for (const z of ['head', 'chest', 'stomach', 'legs'] as const) check(oneTapKills(g, z, false), `${g.name} ${z} kills`);
for (const g of SECONDARIES) check(oneTapKills(g, 'head', false) && !oneTapKills(g, 'chest', false), `${g.name}: only a headshot kills`);
check(oneTapKills(BUTTERFLY, 'legs', true) && !oneTapKills(BUTTERFLY, 'head', false), 'a stab kills, a slash does not');

check(oneTapLoadout(['kv47', 'sixer', 'tanto']).join() === 'longbow,sixer,tanto', 'a rifle becomes the Longbow');
check(oneTapLoadout(['sparrow', 'g18', 'combat']).join() === 'sparrow,g18,combat', 'allowed picks stay');
check(oneTapLoadout(['sixer', 'longbow', 'kv47']).join() === ['longbow', DEFAULT_LOADOUT[1], DEFAULT_LOADOUT[2]].join(), 'allowed weapons in the wrong slots do not');
check(oneTapLoadout(null).join() === ['longbow', DEFAULT_LOADOUT[1], DEFAULT_LOADOUT[2]].join(), 'nothing sent: the defaults');
check([PRIMARIES, SECONDARIES, MELEES].map((l) => l.map((w) => w.id).join()).join(' ') === 'longbow,sparrow service,whisper,g18,handcannon,sixer butterfly,combat,tanto,tomahawk', 'snipers, sidearms and knives');
check(Object.keys(WEAPONS).length === 11, 'and no other weapon exists');

check(MAPS.map((m) => m.id).join() === 'saffron,afterhours' && MAPS.every((m) => hasOneTap(m.id)), 'its maps');
const cmds = commandsFor('online').map((c) => c.name);
check(cmds.includes('give') && cmds.includes('time') && cmds.includes('end') && !cmds.includes('nades') && !cmds.includes('level') && !cmds.includes('team'), 'its chat commands');

const spreadOf = (gun: GunDef, o: { ads: number; grounded: boolean; steadyAir?: boolean; speed: number; tired?: number }) => {
  const st = createWeaponState([gun, ...makeLoadout(DEFAULT_LOADOUT).slice(1)]);
  st.ads = o.ads;
  st.sprintPenalty = o.tired ?? 0;
  return currentSpread(gun, st, { speed: o.speed, grounded: o.grounded, crouched: false, steadyAir: o.steadyAir });
};
for (const g of [LONGBOW, SPARROW]) {
  const still = spreadOf(g, { ads: 1, grounded: true, speed: 0 });
  check(spreadOf(g, { ads: 1, grounded: false, steadyAir: true, speed: 8, tired: 1 }) === still, `${g.name}: scoped in the air = standing still`);
  check(spreadOf(g, { ads: 1, grounded: false, speed: 8 }) > still * 10, `${g.name}: without that it goes wild`);
  check(spreadOf(g, { ads: 0, grounded: false, steadyAir: true, speed: 8 }) === spreadOf(g, { ads: 0, grounded: false, speed: 8 }), `${g.name}: a no-scope in the air stays wild`);
}
check(spreadOf(SIXER, { ads: 1, grounded: false, steadyAir: true, speed: 8 }) === spreadOf(SIXER, { ads: 1, grounded: false, speed: 8 }), 'sidearms keep their air spread');

/** One jump on flat ground: how high, how long. */
const jump = (gravity: number | undefined) => {
  const s = createMoveState(), input: MoveInput = { forward: 0, right: 0, jump: true, crouch: false, sprint: false, ads: false, yaw: 0, gravity };
  s.grounded = true;
  let y = 0, top = 0, ticks = 0;
  do {
    stepMovement(s, input, TICK_DT, ticks === 0);
    s.grounded = false;
    y += s.vel.y * TICK_DT;
    top = Math.max(top, y);
  } while (++ticks < 300 && y > 0);
  return { top, secs: ticks * TICK_DT };
};
const low = jump(ONETAP.gravity), normal = jump(undefined);
check(Math.abs(low.top - 2.36) < 0.12 && Math.abs(low.secs - 1.31) < 0.05, `jumps about 2.4 m for 1.3 s (${low.top.toFixed(2)} m, ${low.secs.toFixed(2)} s)`);
check(Math.abs(normal.top - 1.18) < 0.08 && MOVE.gravity === 22, `on normal gravity as before (${normal.top.toFixed(2)} m)`);
console.log(fails ? `${fails} FAILED` : 'all PASS');
process.exit(fails ? 1 : 0);
