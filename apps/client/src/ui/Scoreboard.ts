import { glyph } from './HudIcons.ts';
import { kbd } from './keyHints.ts';
import { pingCell } from './Segments.ts';
import { ENEMY_CSS, MATE_CSS } from './teamColors.ts';

/**
 * The in-match scoreboard (owner, 2026-12-14): the results table's look, live. Shown on a tablet while Tab is held
 * (ScoreTablet, display only: the game keeps running) and on the MATCH tab of the Esc tablet.
 */

export interface BoardRow {
  id: number;
  name: string;
  team: number;
  kills: number;
  deaths: number;
  assists: number;
  hs: number;
  head: string;
  bot?: boolean;
  dead: boolean;
  /** Round trip in ms (−1: not reported yet). */
  ping: number;
  /** In the warmup: they've readied up (a little tag, not a column). */
  ready?: boolean;
}
export interface BoardData {
  map: string;
  myId: number;
  clock: string;
  /** "FIRST TO 25", "WAVE 4"… */
  goal: string;
  rows: BoardRow[];
  /** Hosted with cheats on: a CHEATS tag by the mode (HOST CHEATS when only the host may use them). */
  cheats?: 'host' | 'all';
  /** Spectators' names (docs/design/SPECTATOR.md): a line under the table. */
  watching?: string[];
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/** The board's header: the map, the clock, the goal. */
export function boardHead(d: BoardData): string {
  return (
    `<div class="sb-head"><span class="sb-mode"><b>ONE TAP${d.cheats ? `<i class="sb-cheats">${d.cheats === 'host' ? 'HOST CHEATS' : 'CHEATS'}</i>` : ''}</b><small>${esc(d.map)}</small></span>` +
    `<span class="sb-clock">${esc(d.clock)}</span><span class="sb-goal">${esc(d.goal)}</span></div>`
  );
}

/** The table: one list, most kills first. You off-white, everyone else red. */
export function boardTable(d: BoardData): string {
  const kd = (r: BoardRow) => (r.deaths ? r.kills / r.deaths : r.kills).toFixed(2);
  const hsp = (r: BoardRow) => (r.kills ? Math.round((r.hs / r.kills) * 100) : 0) + '%';
  const row = (r: BoardRow) =>
    `<tr class="${r.id === d.myId ? 'me' : ''}${r.dead ? ' dead' : ''}">` +
    `<td class="p"><img src="${r.head}" alt="" style="box-shadow:0 0 0 1px ${r.id === d.myId ? MATE_CSS : ENEMY_CSS}"><span>${esc(r.name)}</span>${r.dead ? glyph('skull', 'sb-dead') : ''}${r.ready ? '<i class="sb-ready">READY</i>' : ''}</td>` +
    `<td>${r.kills}</td><td>${r.deaths}</td><td>${r.assists}</td><td>${kd(r)}</td><td>${hsp(r)}</td>` +
    `<td class="pg">${pingCell(r.ping, r.bot)}</td></tr>`;
  const rows = [...d.rows].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.assists - a.assists);
  return (
    `<div class="res-table sb-table"><table><thead><tr><th>PLAYER</th><th>K</th><th>D</th><th>A</th><th>K/D</th><th>HS</th><th class="pg">PING</th></tr></thead>` +
    `<tbody>${rows.map(row).join('')}</tbody></table></div>` +
    (d.watching?.length ? `<p class="sb-watch"><b>WATCHING</b> ${d.watching.map(esc).join(', ')}</p>` : '')
  );
}

/** A stable key for "did anything on the board change" (heads are data URLs: ids stand in for them). */
export function boardKey(d: BoardData): string {
  let k = `${d.clock}|${d.goal}|${d.watching?.join(',') ?? ''}|`;
  for (const r of d.rows) k += `${r.id},${r.name},${r.team},${r.kills},${r.deaths},${r.assists},${r.hs},${r.dead ? 1 : 0},${r.ping},${r.ready ? 1 : 0};`;
  return k;
}

/** Hold Tab: the scoreboard on a small tablet over the game (no pointer: the match goes on). */
export class ScoreTablet {
  readonly root: HTMLDivElement;
  private screen: HTMLDivElement;
  private key = '';

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'scoretab';
    this.root.hidden = true;
    const tab = document.createElement('div');
    tab.className = 'tab sb-tab';
    tab.innerHTML = `<i class="tab-cam"></i><i class="tab-screw s1"></i><i class="tab-screw s2"></i><i class="tab-screw s3"></i><i class="tab-screw s4"></i>`;
    this.screen = document.createElement('div');
    this.screen.className = 'tab-screen';
    tab.append(this.screen);
    this.root.append(tab);
    parent.append(this.root);
  }

  get shown() {
    return !this.root.hidden;
  }

  show(v: boolean) {
    if (this.root.hidden === !v) return;
    this.root.hidden = !v;
    if (!v) this.key = '';
  }

  update(d: BoardData) {
    const k = boardKey(d);
    if (k === this.key) return;
    this.key = k;
    this.screen.innerHTML = boardHead(d) + boardTable(d) + `<p class="sb-hint">Hold ${kbd('scoreboard')} · <kbd>Esc</kbd> for the match menu</p>`;
  }
}
