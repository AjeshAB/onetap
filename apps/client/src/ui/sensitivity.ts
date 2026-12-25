/**
 * Mouse sensitivity (owner, 2026-12-25): one mouse count turns you 0.07 degrees x the setting, the same scale as Valorant, so
 * people can type in the number they know. No DOM in here: scripts/sensitivity-test.ts runs it.
 */
export const SENS = { min: 0.01, max: 10, step: 0.01 } as const;
export const DEFAULT_SENSITIVITY = 1.44;
/** Radians per mouse count at sensitivity 1.0. */
export const MOUSE_RAD = (0.07 * Math.PI) / 180;
/** Which scale a saved value is on (`Settings.sensScale`). Saved without one: the first scale, 0.0011 rad per count. */
export const SENS_SCALE = 2;
const FIRST_SCALE_RAD = 0.0011;

const clamp = (v: number) => Math.min(SENS.max, Math.max(SENS.min, v));
const round = (v: number) => Math.round(v * 100) / 100;

/** The sensitivity of saved settings on today's scale: older ones turn you exactly as far as they did (so not rounded). */
export function migrateSensitivity(saved: { sensitivity?: unknown; sensScale?: unknown }): number {
  const v = saved.sensitivity;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return DEFAULT_SENSITIVITY;
  return clamp(saved.sensScale === SENS_SCALE ? v : (v * FIRST_SCALE_RAD) / MOUSE_RAD);
}

/** What somebody typed; nonsense keeps the `last` value. */
export function parseSensitivity(text: string, last: number): number {
  const v = Number(text.trim().replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? clamp(round(v)) : last;
}

/** An arrow key on the slider: 0.01 up or down, or 1% where that's more. (The slider's own step is less than 0.01 below 1.5: it would never move.) */
export const nudgeSensitivity = (v: number, dir: 1 | -1) => clamp(round(v + dir * Math.max(SENS.step, round(v / 100))));

/** The slider runs from 0 to 1000 and is logarithmic: most people play below 1, which gets two thirds of it. */
const DECADES = Math.log10(SENS.max / SENS.min);
export const sensToSlider = (v: number) => (Math.log10(clamp(v) / SENS.min) / DECADES) * 1000;
export const sliderToSens = (t: number) => clamp(round(SENS.min * 10 ** ((t / 1000) * DECADES)));
