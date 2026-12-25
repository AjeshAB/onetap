import { KILL_MOD, type DeathMsg, type KillcamMsg, type RosterEntry } from '@blockops/shared';
import { skinStore } from '../net/Skins.ts';
import type { Sfx } from '../audio/Sfx.ts';
import type { Hud } from './Hud.ts';
import { glyph, headUrl, hpColor } from './HudIcons.ts';
import { teamCss } from './teamColors.ts';
import { weaponSilhouette } from './WeaponIcons.ts';

/**
 * Kill feed, event log and streak announcements (docs/design/HUD.md → Kill feed, Kill streaks). Turns server messages
 * into rows of heads, names, weapon silhouettes and glyphs; Hud places them.
 */

/** Kills in a row without dying → announced to everyone (owner 2026-12-13). */
const STREAKS: Record<number, string> = { 3: 'KILLING SPREE', 5: 'ON FIRE', 7: 'UNSTOPPABLE', 10: 'DOMINATING', 15: 'GODLIKE', 20: 'LEGENDARY' };
/** Quick kills (each within COMBAT.multiKillWindow s) → shown to the killer. 5 and up: RAMPAGE. */
const MULTI = ['', '', 'DOUBLE KILL', 'TRIPLE KILL', 'QUAD KILL', 'RAMPAGE'];
/** Ending a streak this long earns a shutdown. */
const SHUTDOWN_AT = 5;

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);
/** Relative team colour for a player (you off-white, everyone else red). */
const colorOf = (team: number, roster: ReadonlyMap<number, RosterEntry>, myId: number) => teamCss(team, roster.get(myId)?.team ?? 0);

export class Announcer {
  /** Roster as of the last update (event log diffs against it); null until the first one. */
  private known: Map<number, { name: string; team: number; bot: boolean; spec: boolean }> | null = null;

  constructor(
    private hud: Hud,
    private sfx: Sfx,
  ) {}

  /** Forget the room (left / new session): the next roster is taken silently. */
  reset() {
    this.known = null;
  }

  /** `[head] Name` in team colour (you: amber). */
  private who(id: number, roster: ReadonlyMap<number, RosterEntry>, myId: number, small = false): string {
    const r = roster.get(id);
    const team = r?.team ?? 0;
    const name = esc(r?.name ?? `Player ${id}`);
    const head = headUrl(skinStore.look(id).tex);
    const color = colorOf(team, roster, myId);
    return `<span class="fp${small ? ' sm' : ''}" style="color:${color}"><img class="fh" src="${head}" style="box-shadow:0 0 0 1px ${color}" alt="">${name}</span>`;
  }

  /** A death: kill feed row (+ streak lines for everyone), banners for the killer, skill pop-ups stay in Game. */
  onDeath(m: DeathMsg, roster: ReadonlyMap<number, RosterEntry>, myId: number) {
    const self = m.killer === m.victim;
    let how: string;
    if (!m.killer) how = glyph(m.weapon === 'suicide' ? 'skull' : 'fall', 'glyph kf-g');
    else if (self) how = glyph('skull', 'glyph kf-g');
    else how = `<img class="kf-w" data-w="${esc(m.weapon)}" alt="">`;
    let mods = '';
    if (m.head) mods += glyph('headshot', 'glyph kf-g hs');
    if (m.mods & KILL_MOD.noscope) mods += glyph('noscope', 'glyph kf-g');
    const killer = m.killer && !self ? this.who(m.killer, roster, myId) : '';
    const assist = m.assist ? `<span class="kf-as">+ ${this.who(m.assist, roster, myId, true)}</span>` : '';
    const cls = m.killer === myId && !self ? 'me' : m.victim === myId ? 'died' : '';
    const row = this.hud.feed(`${killer}${assist}${how}${mods}${this.who(m.victim, roster, myId)}`, cls);
    const img = row.querySelector<HTMLImageElement>('.kf-w');
    if (img) void weaponSilhouette(img.dataset.w!).then((u) => (img.src = u));

    if (!m.killer || self) return;
    const name = esc(roster.get(m.killer)?.name ?? `Player ${m.killer}`);
    const mine = m.killer === myId;
    // Everyone: first blood, streak milestones, shutdowns (feed lines; a small banner when it isn't you).
    if (m.first) this.hud.feed(`${glyph('bolt', 'glyph kf-g')}<b>FIRST BLOOD</b>${this.who(m.killer, roster, myId)}`, 'streak');
    const streak = STREAKS[m.streak];
    if (streak) {
      this.hud.feed(`${this.who(m.killer, roster, myId)}${glyph('fire', 'glyph kf-g fire')}<b>${streak}</b><span class="kf-n">${m.streak}</span>`, 'streak');
      if (!mine) this.hud.banner(`${name} · ${streak}`, '', false);
    }
    if (m.ended >= SHUTDOWN_AT) {
      this.hud.feed(`${this.who(m.killer, roster, myId)}<span class="kf-t">ended</span>${this.who(m.victim, roster, myId)}<span class="kf-t">'s ${m.ended}-kill streak</span>`, 'streak');
    }
    if (!mine) return;
    // You: one big banner, the most notable thing first.
    const multi = MULTI[Math.min(m.multi, 5)] ?? '';
    const shutdown = m.ended >= SHUTDOWN_AT ? 'SHUTDOWN' : '';
    const title = multi || streak || shutdown || (m.first ? 'FIRST BLOOD' : '');
    if (!title) return;
    const sub = [streak && streak !== title ? streak : '', shutdown && shutdown !== title ? shutdown : '', m.first && title !== 'FIRST BLOOD' ? 'FIRST BLOOD' : '']
      .filter(Boolean)
      .join(' · ');
    this.hud.banner(title, sub, true);
    this.sfx.streak(Math.max(m.multi, streak ? 3 : 1));
  }
  /**
   * Your death: the killcam card (killer's head, name, streak, gun + how, their HP + distance once the server's numbers
   * are in). Falls and self-kills get a glyph and a line instead.
   */
  deathCard(m: DeathMsg, roster: ReadonlyMap<number, RosterEntry>, myId: number) {
    if (!m.killer || m.killer === m.victim) {
      const [g, text] = m.weapon === 'suicide' ? (['skull', 'YOU USED /KILL'] as const) : !m.killer ? (['fall', 'YOU FELL'] as const) : m.weapon === 'molotov' ? (['fire', 'YOU BURNED'] as const) : (['skull', 'YOU BLEW YOURSELF UP'] as const);
      this.hud.showDeathCard(`<div class="dc-solo">${glyph(g, 'glyph dc-big')}<b>${text}</b></div>`);
      return;
    }
    const r = roster.get(m.killer);
    const team = r?.team ?? 0;
    const name = esc(r?.name ?? `Player ${m.killer}`);
    const head = headUrl(skinStore.look(m.killer).tex);
    const streak = m.streak >= 3 ? `ON A ${m.streak} STREAK${STREAKS[m.streak] ? ' · ' + STREAKS[m.streak] : ''}` : '';
    let how = '';
    if (m.head) how += `<span class="hs">${glyph('headshot')}HEADSHOT</span>`;
    if (m.mods & KILL_MOD.noscope) how += `<span>${glyph('noscope')}NO-SCOPE</span>`;
    const gun = `<img class="dc-sil" alt="">`;
    const body = this.hud.showDeathCard(
      `<div class="dc-top"><small class="dc-by">KILLED BY</small></div>` +
        `<div class="dc-row"><img class="dc-head" src="${head}" style="box-shadow:0 0 0 2px ${colorOf(team, roster, myId)}" alt="">` +
        `<div class="dc-who"><b style="color:${colorOf(team, roster, myId)}">${name}</b>${streak ? `<small class="dc-streak">${streak}</small>` : ''}` +
        `<div class="dc-hp"><span class="dc-bar"><i></i></span><span class="dc-hpn"></span></div></div>` +
        `<div class="dc-gun">${gun}<div class="dc-how">${how}</div></div></div>`,
    );
    const img = body.querySelector<HTMLImageElement>('.dc-sil');
    if (img) void weaponSilhouette(m.weapon).then((u) => (img.src = u));
  }

  /** The server's killcam numbers: killer's HP left + distance, and what you two did to each other this life. */
  killcamStats(k: KillcamMsg, maxHp: number) {
    const [, taken, takenHits, takenHeads, given, givenHits, hp, dist] = k;
    const bar = document.querySelector<HTMLElement>('#dc-body .dc-bar i');
    const num = document.querySelector<HTMLElement>('#dc-body .dc-hpn');
    if (bar && num) {
      const f = Math.max(0, Math.min(1, hp / maxHp));
      bar.style.width = f * 100 + '%';
      bar.style.background = hpColor(f);
      num.textContent = `${hp} HP · ${dist} m`;
    }
    const hits = (n: number) => `${n} hit${n === 1 ? '' : 's'}`;
    this.hud.setDeathStats(
      `<div class="tk">Taken <b>${taken}</b> in ${hits(takenHits)}${takenHeads ? ` · ${takenHeads} head` : ''}</div>` +
        `<div class="gv">Given <b>${given}</b> in ${hits(givenHits)}</div>`,
    );
  }

  /** A chat line: `[head] Name: text` in the event log (10 s). `id` 0 = you in practice. */
  chat(id: number, text: string, roster: ReadonlyMap<number, RosterEntry>, myId: number, practiceHead = '') {
    const who = id
      ? this.who(id, roster, myId)
      : `<span class="fp" style="color:var(--accent)">${practiceHead ? `<img class="fh" src="${practiceHead}" alt="">` : ''}You</span>`;
    this.hud.event(`${who}<span class="ev-chat">${esc(text)}</span>`, 10000);
  }

  /** Roster update: joined / left lines (the first roster after joining is taken silently). */
  onRoster(roster: ReadonlyMap<number, RosterEntry>, myId: number) {
    const prev = this.known;
    this.known = new Map([...roster.values()].map((r) => [r.id, { name: r.name, team: r.team, bot: !!r.bot, spec: !!r.spec }]));
    if (!prev) return;
    // Bots come and go as humans join / leave: not worth a line each (docs/design/BOTS.md).
    for (const r of roster.values()) {
      if (r.bot) continue;
      const was = prev.get(r.id);
      if (!was) this.hud.event(`${glyph('join', 'glyph ev-g join')}${this.who(r.id, roster, myId)}<span class="ev-t">${r.spec ? 'is watching' : 'joined'}</span>`);
      else if (was.spec !== !!r.spec) this.hud.event(`${glyph('swap', 'glyph ev-g')}${this.who(r.id, roster, myId)}<span class="ev-t">${r.spec ? 'is watching now' : 'joined the game'}</span>`);
    }
    for (const [id, was] of prev) {
      if (!roster.has(id) && !was.bot) {
        this.hud.event(`${glyph('leave', 'glyph ev-g leave')}<span class="fp" style="color:${colorOf(was.team, roster, myId)}">${esc(was.name)}</span><span class="ev-t">left</span>`);
      }
    }
  }
}
