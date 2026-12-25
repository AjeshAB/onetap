import { isMelee } from '@blockops/shared';
import type { Mark } from '../replay/format.ts';
import { MULTI } from '../replay/highlights.ts';

/**
 * What happened, as icons along a line (owner, 2026-12-24: "annotated with icons instead of bars"): your kills above it, your deaths
 * below. A headshot is the game's own headshot sign, a plain kill the hit marker, a knife a knife. Several kills in a row are one white badge with their
 * number. Used over a replay (ReplayBar) and on the empty REPLAYS tab.
 */
const PATHS = {
  kill: '<path d="M5 5l5 5M19 5l-5 5M5 19l5-5M19 19l-5-5"/>',
  headshot: '<circle cx="12" cy="12" r="6.5"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
  knife: '<path d="M20 3c-6 1.5-10.5 6-12.5 11l2.5 2.5C15 14.5 19 9.5 20 3z"/><path d="M8 16l-4 4.5"/>',
  skull: '<path d="M5 11a7 7 0 1 1 14 0v4h-3v4H8v-4H5z"/><circle cx="9.3" cy="11" r="1.3"/><circle cx="14.7" cy="11" r="1.3"/>',
} as const;
type Icon = keyof typeof PATHS;
export const markIcon = (name: Icon) => `<svg class="mk" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`;

export function iconOf(m: Mark): Icon {
  if (m.kind === 'death') return 'skull';
  if (isMelee(m.weapon)) return 'knife';
  return m.head ? 'headshot' : 'kill';
}

/** One badge: a kill or a death, or several that would lie on top of each other. */
export interface MarkGroup {
  kind: 'kill' | 'death';
  marks: Mark[];
  from: number;
  to: number;
  /** The most kills in one go in it (1: none). */
  multi: number;
}

/** Widths of the badges on screen (px; replays.css), and the least room between two. */
const ONE = 24, MANY = 40, ROOM = 3;

/** Badges for a line `width` px long that stands for `ticks`. Kills in a row are one badge; so are any two there's no room for side by side. */
export function groupMarks(marks: readonly Mark[], ticks: number, width: number): MarkGroup[] {
  const px = width / Math.max(1, ticks), out: MarkGroup[] = [];
  for (const kind of ['kill', 'death'] as const) {
    const row: MarkGroup[] = [];
    const span = (g: MarkGroup) => {
      const mid = ((g.from + g.to) / 2) * px, half = (g.marks.length > 1 ? MANY : ONE) / 2;
      return [mid - half, mid + half] as const;
    };
    for (const m of marks) {
      if (m.kind !== kind) continue;
      const last = row.at(-1), chained = kind === 'kill' && (m.multi ?? 1) > 1 && !!last;
      if (chained) add(last, m);
      else row.push({ kind, marks: [m], from: m.t, to: m.t, multi: kind === 'kill' ? (m.multi ?? 1) : 1 });
      // (Growing or arriving, it may run into the one before, and that into the one before it)
      while (row.length > 1 && span(row.at(-1)!)[0] < span(row.at(-2)!)[1] + ROOM) {
        const b = row.pop()!, a = row.at(-1)!;
        for (const x of b.marks) add(a, x);
      }
    }
    out.push(...row);
  }
  return out;
}
function add(g: MarkGroup, m: Mark) {
  g.marks.push(m);
  g.to = m.t;
  g.multi = Math.max(g.multi, m.multi ?? 1);
}

/** "TRIPLE KILL", "2 KILLS", "HEADSHOT", "KILLED" */
export function groupTitle(g: MarkGroup): string {
  const n = g.marks.length;
  if (g.kind === 'death') return n > 1 ? `KILLED ${n} TIMES` : 'KILLED';
  if (g.multi > 1) return MULTI[Math.min(5, g.multi)]!;
  if (n > 1) return `${n} KILLS`;
  const i = iconOf(g.marks[0]!);
  return i === 'headshot' ? 'HEADSHOT' : i === 'knife' ? 'KNIFED' : 'KILL';
}

/** The badges as HTML. Numbers and our own icons only: no name from a file gets in here. */
export function drawMarks(groups: readonly MarkGroup[], ticks: number): string {
  const pc = (t: number) => `${((t / Math.max(1, ticks)) * 100).toFixed(3)}%`;
  return groups
    .map((g, i) => {
      const n = g.marks.length, icons = new Set(g.marks.map(iconOf)), icon = icons.size === 1 ? [...icons][0]! : g.kind === 'death' ? 'skull' : 'kill';
      return `${g.multi > 1 ? `<i class="mk-span" style="left:${pc(g.from)};width:${pc(g.to - g.from)}"></i>` : ''}<span class="mk-b ${g.kind}${g.multi > 1 ? ' multi' : ''}${n > 1 ? ' many' : ''}" data-g="${i}" style="left:${pc((g.from + g.to) / 2)}">${markIcon(icon)}${n > 1 ? `<b>${n}</b>` : ''}</span>`;
    })
    .join('');
}
