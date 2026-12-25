import { type RosterEntry, type VotesMsg } from '@blockops/shared';
import { glyph } from './HudIcons.ts';
import { mapVariants, pickIcons, type MapVariant } from './MapPicker.ts';
import { ENEMY_CSS, MATE_CSS } from './teamColors.ts';

/**
 * End-of-match results on a tablet (owner 2026-12-13): the same bezel as the loadout tablet, drawn over the whole
 * HUD (banners, kill feed…). Who won and your place, the awards, a full table of everyone's K / D / A / K/D / HS %,
 * and your duels: who killed you how many times, and whom you killed.
 */

export interface ResultRow extends Pick<RosterEntry, 'id' | 'name' | 'team' | 'kills' | 'deaths' | 'assists'> {
  hs: number;
  head: string;
  bot?: boolean;
}
export interface DuelRow {
  id: number;
  name: string;
  head: string;
  count: number;
}
export interface ResultsData {
  winner: number;
  myTeam: number;
  myId: number;
  map: string;
  rows: ResultRow[];
  awards: { label: string; name: string; value: string }[];
  killedBy: DuelRow[];
  killed: DuelRow[];
  /** Map vote: the variant being played now, and everyone's head (voter pips). */
  current: string;
  heads: Map<number, string>;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/**
 * The RESULTS and MAP VOTE pages of the one tablet (owner: results live on the same tablet as MATCH / LOADOUT /
 * SETTINGS). LoadoutPanel hosts `main`, `vote` and `info` (map + countdown in the title bar).
 */
export class ResultsTablet {
  readonly main: HTMLDivElement;
  readonly vote: HTMLDivElement;
  readonly info: HTMLSpanElement;
  /** Results are up (between matches): the tablet shows the RESULTS / MAP VOTE tabs. */
  active = false;
  /** LoadoutPanel: results appeared / went away. */
  onChange: () => void = () => {};
  private next: HTMLElement | null = null;
  private shownSecs = -1;
  /** Map vote: picked a card (the host game sends it to the server). */
  onVote: (variantId: string) => void = () => {};
  private variants: MapVariant[] = mapVariants();
  private data: ResultsData | null = null;
  private tally: VotesMsg = {};

  constructor() {
    this.main = document.createElement('div');
    this.main.className = 'res-page res-main';
    this.main.hidden = true;
    this.vote = document.createElement('div');
    this.vote.className = 'res-page res-vote';
    this.vote.hidden = true;
    this.vote.innerHTML = `<p class="res-vote-hint"></p><div class="res-vote-grid"></div>`;
    this.vote.querySelector('.res-vote-grid')!.addEventListener('click', (e) => {
      const card = (e.target as HTMLElement).closest<HTMLElement>('.vote-card');
      if (card) this.onVote(card.dataset.id!);
    });
    this.info = document.createElement('span');
    this.info.className = 'res-info';
    this.info.hidden = true;
  }

  show(d: ResultsData) {
    const won = d.winner === d.myTeam, draw = d.winner < 0;
    // Everyone in one list; who won is the news.
    const ranked = [...d.rows].sort((a, b) => Number(b.team === d.winner) - Number(a.team === d.winner) || b.kills - a.kills || a.deaths - b.deaths);
    const winner = ranked.find((r) => r.team === d.winner);
    const title = draw ? 'DRAW' : won ? 'VICTORY' : winner ? `${esc(winner.name.toUpperCase())} WINS` : 'DEFEAT';

    const kd = (r: ResultRow) => (r.deaths ? r.kills / r.deaths : r.kills).toFixed(2);
    const hsp = (r: ResultRow) => (r.kills ? Math.round((r.hs / r.kills) * 100) : 0) + '%';
    const place = ranked.findIndex((r) => r.id === d.myId) + 1;
    const nth = ['TH', 'ST', 'ND', 'RD'][place % 100 > 3 && place % 100 < 21 ? 0 : place % 10] ?? 'TH';
    const score = `<span class="me">${place ? `${place}${nth} PLACE</span><i>·</i><span class="me">` : ''}${ranked[place ? place - 1 : 0]?.kills ?? 0} KILLS</span>`;
    const ranking = () =>
      ranked
        .map(
          (r, i) =>
            `<tr class="${r.id === d.myId ? 'me' : ''}"><td class="p"><b class="res-rank">${i + 1}</b><img src="${r.head}" alt="" style="box-shadow:0 0 0 1px ${r.id === d.myId ? MATE_CSS : ENEMY_CSS}"><span>${esc(r.name)}</span>${r.bot ? '<em>BOT</em>' : ''}</td>` +
            `<td>${r.kills}</td><td>${r.deaths}</td><td>${r.assists}</td><td>${kd(r)}</td><td>${hsp(r)}</td></tr>`,
        )
        .join('');
    const duels = (list: DuelRow[], empty: string, color: string) => {
      if (!list.length) return `<p class="res-empty">${empty}</p>`;
      const max = Math.max(...list.map((x) => x.count));
      return list
        .map(
          (x) =>
            `<div class="res-duel"><img src="${x.head}" alt=""><span class="n">${esc(x.name)}</span>` +
            `<span class="bar"><i style="width:${Math.max(10, Math.round((x.count / max) * 10) * 10)}%;background:${color}"></i></span><b>×${x.count}</b></div>`,
        )
        .join('');
    };
    const awards = d.awards
      .map((a) => `<div class="res-award">${glyph('crown')}<div><small>${esc(a.label)}</small><b>${esc(a.name)}</b><span>${esc(a.value)}</span></div></div>`)
      .join('');

    this.info.innerHTML = `<span class="res-map">${esc(d.map)}</span><span class="tab-chip res-next"></span>`;
    this.vote.querySelector('.res-vote-hint')!.textContent = 'Vote for the next map. Same room, same settings; ties keep this map.';
    this.main.innerHTML =
      `<div class="res-head"><div><h2 class="res-title ${draw ? '' : won ? 'won' : 'lost'}">${title}</h2>` +
      `<div class="res-score">${score}</div></div>` +
      `<div class="res-awards">${awards}</div></div>` +
      `<div class="res-body"><div class="res-table"><table><thead><tr><th>PLAYER</th><th>K</th><th>D</th><th>A</th><th>K/D</th><th>HS</th></tr></thead><tbody>` +
      ranking() +
      `</tbody></table></div>` +
      `<div class="res-duels"><h3>KILLED YOU</h3>${duels(d.killedBy, 'Nobody got you. Clean match.', ENEMY_CSS)}` +
      `<h3>YOU KILLED</h3>${duels(d.killed, 'No kills this match.', MATE_CSS)}</div></div>`;
    this.next = this.info.querySelector('.res-next');
    this.data = d;
    this.tally = {};
    this.renderVotes();
    this.shownSecs = -1;
    this.info.hidden = false;
    this.active = true;
    this.onChange();
  }

  /** The server's tally: variant id → voter player ids. */
  setVotes(tally: VotesMsg, myId: number) {
    this.tally = tally;
    if (this.data) this.data.myId = myId;
    this.renderVotes();
  }

  /** The vote picked another map: we're moving (the tablet stays up while we reconnect). */
  setMoving(name: string) {
    if (this.next) this.next.textContent = `MOVING TO ${name.toUpperCase()}…`;
    this.shownSecs = -2;
    this.vote.querySelector('.res-vote-hint')?.replaceChildren(`The vote picked ${name}. Moving the room…`);
  }

  private renderVotes() {
    const d = this.data;
    const grid = this.vote.querySelector('.res-vote-grid');
    if (!d || !grid) return;
    const mine = Object.entries(this.tally).find(([, ids]) => ids.includes(d.myId))?.[0];
    const max = Math.max(0, ...Object.values(this.tally).map((ids) => ids.length));
    grid.innerHTML = this.variants
      .map((v) => {
        const ids = this.tally[v.id] ?? [];
        const lead = ids.length > 0 && ids.length === max;
        const pips = ids.map((id) => `<img src="${d.heads.get(id) ?? ''}" alt="">`).join('');
        return (
          `<button type="button" class="vote-card${v.id === mine ? ' on' : ''}${lead ? ' lead' : ''}" data-id="${v.id}">` +
          `<span class="vc-img"><img src="${v.thumb}" alt=""></span>` +
          `<span class="vc-info"><b>${esc(v.name.toUpperCase())}</b><small>${esc(v.blurb)}</small>` +
          `<span class="vc-votes">${pips}<em>${ids.length ? `${ids.length} vote${ids.length === 1 ? '' : 's'}` : ''}</em></span></span>` +
          `<span class="vc-time">${pickIcons(v)}</span>${v.id === d.current ? '<span class="vc-cur">CURRENT</span>' : ''}</button>`
        );
      })
      .join('');
  }

  /** Countdown to the next match (seconds). */
  setTimer(seconds: number) {
    if (this.shownSecs === -2) return; // moving: keep the message
    const s = Math.max(0, Math.ceil(seconds));
    if (s === this.shownSecs || !this.next) return;
    this.shownSecs = s;
    this.next.textContent = `NEXT MATCH ${s}`;
  }

  hide() {
    if (!this.active) return;
    this.active = false;
    this.info.hidden = true;
    this.onChange();
  }
}
