/**
 * Team colours are relative (owner 2026-12-13, palette: monotone + red on what matters): your team is off-white,
 * the enemy is red, whichever side you're on.
 */
export const MATE_CSS = '#ecebe8';
export const ENEMY_CSS = '#e2574c';

export const teamCss = (team: number, myTeam: number) => (team === myTeam ? MATE_CSS : ENEMY_CSS);
