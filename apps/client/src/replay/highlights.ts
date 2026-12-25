import { WEAPONS } from '@blockops/shared';
import type { Mark, ReplayMeta } from './format.ts';

/** A moment worth going back to: several kills in a row, or a streak. */
export interface Highlight {
  /** From its first kill to its last (ticks). */
  from: number;
  to: number;
  title: string;
  sub: string;
  /** How good it was, for picking the best. */
  worth: number;
}

export const MULTI = ['', '', 'DOUBLE KILL', 'TRIPLE KILL', 'QUAD KILL', 'RAMPAGE'];
/** As the game announces them (ui/Announcer.ts). */
const STREAKS: Record<number, string> = { 3: 'KILLING SPREE', 5: 'ON FIRE', 7: 'UNSTOPPABLE', 10: 'DOMINATING', 15: 'GODLIKE', 20: 'LEGENDARY' };

export const gunName = (id: string) => WEAPONS[id]?.name ?? '';
/** A lead-in before a moment, and a little after it (ticks). */
export const LEAD = 4 * 60, TAIL = 2 * 60;
export const TICKS = 60;

export function highlights({ marks }: Pick<ReplayMeta, 'marks'>): Highlight[] {
  const out: Highlight[] = [], kills = marks.filter((m) => m.kind === 'kill');
  let run: Mark[] = [];
  const close = () => {
    const last = run.at(-1);
    if (!last) return;
    const n = run.length, streak = run.map((m) => STREAKS[m.streak ?? 0]).filter(Boolean).at(-1);
    const guns = [...new Set(run.map((m) => gunName(m.weapon)).filter(Boolean))];
    if (n >= 2 || streak) out.push({ from: run[0]!.t, to: last.t, title: n >= 2 ? MULTI[Math.min(n, 5)]! : streak!, sub: [n >= 2 ? streak : '', guns.slice(0, 2).join(', ')].filter(Boolean).join(' · '), worth: n * 10 + (last.streak ?? 0) });
    run = [];
  };
  for (const k of kills) {
    if ((k.multi ?? 1) < 2) close();
    run.push(k);
  }
  close();
  return out;
}

/** 3725 ticks → 1:02 */
export const clock = (ticks: number) => {
  const s = Math.max(0, Math.floor(ticks / TICKS));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * A match as a small strip in the list: your kills stand up in white (taller for several in a row), your deaths hang down in red. (Over a
 * replay there's room for icons: ui/ReplayMarks.ts.)
 */
export function strip({ marks, ticks }: Pick<ReplayMeta, 'marks' | 'ticks'>): string {
  return marks
    .filter((m) => m.kind !== 'assist')
    .map((m) => `<i class="${m.kind}" style="left:${((m.t / Math.max(1, ticks)) * 100).toFixed(2)}%;--n:${Math.min(5, m.kind === 'kill' ? (m.multi ?? 1) : 1)}"></i>`)
    .join('');
}
