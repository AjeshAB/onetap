/**
 * Mouse sensitivity (ui/sensitivity.ts): 0.07 degrees per mouse count x value, Valorant's scale, and what became of older settings.
 *   npx tsx scripts/sensitivity-test.ts
 */
import { MOUSE_RAD, migrateSensitivity, nudgeSensitivity, parseSensitivity, sensToSlider, sliderToSens } from '../apps/client/src/ui/sensitivity.ts';

let fails = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
};
const near = (a: number, b: number, e = 1e-9) => Math.abs(a - b) < e;

check(near((MOUSE_RAD * 180) / Math.PI, 0.07), 'one count at 1.00 turns 0.07 degrees');
for (const old of [0.2, 1.6, 5]) check(near(migrateSensitivity({ sensitivity: old }) * MOUSE_RAD, old * 0.0011), `an old ${old} turns you exactly as far`);
check(migrateSensitivity({ sensitivity: 0.35, sensScale: 2 }) === 0.35, 'a converted value is left alone');
check(migrateSensitivity({ sensitivity: 'x' }) === 1.44, 'a broken value falls back to the default');
check(migrateSensitivity({}) === 1.44, 'no value: the default');
check(parseSensitivity('', 0.4) === 0.4 && parseSensitivity('abc', 0.4) === 0.4 && parseSensitivity('-1', 0.4) === 0.4, 'nonsense keeps the last value');
check(parseSensitivity('0.314', 1) === 0.31 && parseSensitivity('0,31', 1) === 0.31, 'two decimals, comma allowed');
check(parseSensitivity('0.001', 1) === 0.01 && parseSensitivity('50', 1) === 10, 'kept in range');
check(sliderToSens(0) === 0.01 && sliderToSens(1000) === 10 && near(sliderToSens(sensToSlider(0.35)), 0.35), 'the slider covers the range');
const still = [0.05, 0.1, 0.35, 0.5, 0.8, 1.44057959918607, 5].filter((v) => !(nudgeSensitivity(v, 1) > v && nudgeSensitivity(v, -1) < v));
check(!still.length, `an arrow key always moves it (stuck at: ${still.join() || 'none'})`);
check(nudgeSensitivity(0.35, 1) === 0.36 && nudgeSensitivity(0.35, -1) === 0.34, 'by 0.01 where it matters');
check(nudgeSensitivity(0.01, -1) === 0.01 && nudgeSensitivity(10, 1) === 10, 'and stays in range');
console.log(fails ? `${fails} FAILED` : 'all PASS');
process.exit(fails ? 1 : 0);
