/** Fixed simulation rate. Client and (future) server tick the same movement code at this rate. */
export const TICK_RATE = 60;
export const TICK_DT = 1 / TICK_RATE;

/** Player body dimensions in metres (1 unit = 1 metre). */
export const PLAYER = {
  radius: 0.35,
  standHeight: 1.8,
  crouchHeight: 1.2,
  standEye: 1.62,
  crouchEye: 1.05,
  maxHealth: 100,
} as const;
