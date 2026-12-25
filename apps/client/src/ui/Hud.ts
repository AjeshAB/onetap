import { reticleSvg, type ReticleChoice } from '../render/Reticles.ts';
import { CHAT_MAX, type WeaponDef } from '@blockops/shared';
import { glyph, hpColor } from './HudIcons.ts';
import { kbd } from './keyHints.ts';
import { weaponSilhouette } from './WeaponIcons.ts';
import { Minimap } from './Minimap.ts';
import { PerfPanel } from './PerfPanel.ts';
import { ResultsTablet, type ResultsData } from './ResultsTablet.ts';
import { ScoreTablet } from './Scoreboard.ts';

/** The weapon slots' keys, top to bottom. */
const SLOT_KEYS = ['primary', 'secondary', 'melee'] as const;

/** The minimap is off (owner 2026-12-14); its code stays. */
const MINIMAP_ON = false;

/** 754 → "12:34" */
const clock = (sec: number) => {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** DOM HUD. Only touches the DOM when a value actually changes (cheap per frame). */
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
/** Health: the white "damage chip" holds this long, then drains at CHIP_DRAIN of max HP per second. */
const CHIP_HOLD = 0.4;
const CHIP_DRAIN = 0.6;
/** Health dims after this long at full HP without being hit (s). */
const HP_DIM_AFTER = 5;

/** A line in the chat box's command list: what it shows, and what Tab puts in the box. */
/** Warmup card (under the match bar). countdown > 0: the match starts in that many seconds. */
export interface WarmupCard {
  countdown: number;
  left: number;
  ready: number;
  players: number;
  /** I'm ready. */
  me: boolean;
  /** I'm the host (hold F to start). */
  host: boolean;
  /** Host's hold progress, 0..1. */
  hold: number;
}

export interface ChatSuggest {
  html: string;
  insert: string;
}

/** Notices on screen at once at most (Hud.notice): two people down together both show, it never piles up. */
const NOTICE_MAX = 3;

export class Hud {
  private root = $('hud');
  private crosshair = $('crosshair');
  private hitmarker = $('hitmarker');
  private toast = $('toast');
  private ammo!: HTMLElement;
  private score = $('score-val');
  /** The F3 panel. */
  readonly perf = new PerfPanel($('perf'));
  private topRight = $('top-right');
  private roomBadge = $('room-badge');
  private roomBadgeName = $('room-badge-name');
  private roomBadgeCode = $('room-badge-code');
  private roomBadgePing = $('room-badge-ping');
  /** Hold Tab: the scoreboard tablet (ui/Scoreboard.ts). */
  readonly board = new ScoreTablet($('hud'));
  private toastTimer = 0;
  private notices = $('notices');
  private lastGap = -1;
  private glowTimer = 0;
  private last = new Map<string, string>();

  // Health (bottom-left, docs/design/HUD.md → Health).
  private hpBox!: HTMLElement;
  private hpHead!: HTMLImageElement;
  private hpFill!: HTMLElement;
  private hpChip!: HTMLElement;
  private hpNum!: HTMLElement;
  private hpMaxEl!: HTMLElement;
  private hp = 100;
  private maxHp = 100;
  private chipHp = 100;
  private chipHold = 0;
  private sinceHit = 99;
  private regenFor = 0;
  private hitFlash = 0;
  private shownFill = -1;
  private shownChip = -1;
  private shownColor = -1;
  // Weapon HUD, Valorant layout (owner): weapons as a vertical icon list on the right edge.
  private wpList!: HTMLElement;
  private loadout: readonly WeaponDef[] | null = null;
  /** Per slot: its weapon row or grenade tile; grenade tiles' charge pips. */
  private rows: HTMLElement[] = [];
  private slot = -1;

  /**
   * Top-right minimap (docs/design/HUD.md → Minimap). Off (owner 2026-12-14: nobody used it): the code stays, nothing
   * builds or draws it. Flip MINIMAP_ON to bring it back.
   */
  readonly minimap: Minimap | null = MINIMAP_ON ? new Minimap($('hud')) : null;

  constructor() {
    const bl = $('bottom-left');
    // Health in the tablet's style: your head, HEALTH + the number, a segmented bar (owner: no continuous bars).
    bl.innerHTML = `<div id="hp" class="hud-panel"><img id="hp-head" alt=""><div class="hp-main"><div class="hp-top"><small>HEALTH</small><span><b id="hp-num">100</b><small id="hp-max"></small></span></div><div id="hp-bar"><i id="hp-chip"></i><i id="hp-fill"></i></div></div></div>`;
    this.hpBox = $('hp');
    this.hpHead = $<HTMLImageElement>('hp-head');
    this.hpFill = $('hp-fill');
    this.hpChip = $('hp-chip');
    this.hpNum = $('hp-num');
    this.hpMaxEl = $('hp-max');
    const br = $('bottom-right');
    br.innerHTML = `<div id="wp-list"></div>`;
    // Ammo in the bottom-right corner on its own; the weapon column (1-3) sits above it.
    const bc = document.createElement('div');
    bc.id = 'bottom-ammo';
    bc.innerHTML = `<div id="ammo-box" class="hud-panel"><div id="ammo"><span id="ammo-mag">∞</span></div><div id="wp-info"><span id="fire-mode"></span></div></div>`;
    br.parentElement!.append(bc);
    this.wpList = $('wp-list');
    this.ammo = $('ammo');
  }

  show(v: boolean) {
    this.root.hidden = !v;
  }

  /** Per-frame HUD animation (health chip / regen / dim, slot list timer). Touches the DOM only on change. */
  tick(dt: number) {
    this.sinceHit += dt;
    if (this.chipHold > 0) this.chipHold -= dt;
    else if (this.chipHp > this.hp) this.chipHp = Math.max(this.hp, this.chipHp - CHIP_DRAIN * this.maxHp * dt);
    if (this.chipHp < this.hp) this.chipHp = this.hp;
    if (this.regenFor > 0) this.regenFor -= dt;
    if (this.hitFlash > 0) this.hitFlash -= dt;
    const max = Math.max(1, this.maxHp);
    const fill = Math.round((Math.max(0, this.hp) / max) * 1000) / 10;
    if (fill !== this.shownFill) {
      this.shownFill = fill;
      this.hpFill.style.width = fill + '%';
    }
    const chip = Math.round((this.chipHp / max) * 1000) / 10;
    if (chip !== this.shownChip) {
      this.shownChip = chip;
      this.hpChip.style.width = chip + '%';
    }
    const col = Math.round(fill);
    if (col !== this.shownColor) {
      this.shownColor = col;
      const c = hpColor(col / 100);
      this.hpFill.style.background = c;
      this.hpNum.style.color = col < 30 ? c : '';
    }
    this.toggle(this.hpFill, 'regen', this.regenFor > 0 && this.hp < this.maxHp);
    this.toggle(this.hpBox, 'hit', this.hitFlash > 0);
    this.toggle(this.hpBox, 'low', this.hp > 0 && this.hp < this.maxHp * 0.2);
    this.toggle(this.hpBox, 'dim', this.hp >= this.maxHp && this.sinceHit > HP_DIM_AFTER);
  }

  private toggle(el: HTMLElement, cls: string, on: boolean) {
    if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on);
  }

  // Team heads beside the score (Valorant-style): your team left, enemies right.
  private teamKey = '';
  private teamEls = new Map<number, { el: HTMLElement; t: HTMLElement; dead: boolean; secs: number }>();

  /**
   * Who's in the match, as heads beside the score: `left` = your team (you included), `right` = enemies.
   * Rebuilt only when the line-up or a skin changes (`key`).
   */
  setTeamHeads(key: string, left: { id: number; url: string; me: boolean }[], right: { id: number; url: string }[]) {
    if (key === this.teamKey) return;
    this.teamKey = key;
    const bar = $('match-bar');
    const side = (id: string) => {
      let el = document.getElementById(id);
      if (!el) {
        el = document.createElement('div');
        el.id = id;
        el.className = 'tb-side';
        bar.append(el);
      }
      return el;
    };
    this.teamEls.clear();
    const build = (list: { id: number; url: string; me?: boolean }[], host: HTMLElement) =>
      host.replaceChildren(
        ...list.map((p) => {
          const el = document.createElement('div');
          el.className = 'tb-p' + (p.me ? ' me' : '');
          el.innerHTML = `<img src="${p.url}" alt=""><i></i>`;
          this.teamEls.set(p.id, { el, t: el.lastElementChild as HTMLElement, dead: false, secs: -1 });
          return el;
        }),
      );
    build(left, side('tb-left'));
    build(right, side('tb-right'));
  }

  /** A head's state: dead (greyed) and, for your team, seconds until they respawn (−1 = don't show). */
  setHeadState(id: number, dead: boolean, secs: number) {
    const e = this.teamEls.get(id);
    if (!e) return;
    if (e.dead !== dead) {
      e.dead = dead;
      e.el.classList.toggle('dead', dead);
    }
    const s = dead && secs > 0 ? Math.ceil(secs) : -1;
    if (s !== e.secs) {
      e.secs = s;
      e.t.textContent = s > 0 ? String(s) : '';
    }
  }

  /** Your head at the corner of the health bar (data URL from HudIcons.headUrl). */
  setHead(url: string) {
    if (this.hpHead.getAttribute('src') !== url) this.hpHead.src = url;
  }

  private set(el: HTMLElement, key: string, text: string) {
    if (this.last.get(key) === text) return;
    this.last.set(key, text);
    el.textContent = text;
  }

  /** Ammo under the weapon: it never runs out. Nothing there with a knife in hand. */
  setAmmo(hasGun: boolean) {
    this.toggle(this.ammo, 'none', !hasGun);
  }

  /** The weapon slots, rebuilt when the loadout changes (Valorant layout): rows on the right edge (icon · key). */
  setLoadout(defs: readonly WeaponDef[]) {
    if (defs === this.loadout) return;
    this.loadout = defs;
    this.rows = defs.map((d, i) => {
      const el = document.createElement('div');
      el.className = 'wp-row';
      // Keycaps like the tablet's; the weapon in hand gets its name under the icon.
      el.innerHTML = `<span class="wp-main"><span class="ic"><img alt=""></span><span class="nm">${d.name.toUpperCase()}</span></span>${kbd(SLOT_KEYS[i]!, 'i', 'key-glyph cap k')}`;
      const img = el.querySelector('img')!;
      void weaponSilhouette(d.id).then((u) => (img.src = u));
      return el;
    });
    this.wpList.replaceChildren(...this.rows);
    const cur = this.slot;
    this.slot = -1;
    if (cur >= 0) this.setSlot(cur, false);
  }

  /** The weapon in hand lights up (row or tile). */
  setSlot(slot: number, _announce: boolean) {
    if (slot === this.slot) return;
    const prev = this.rows[this.slot];
    if (prev) prev.classList.remove('on');
    this.slot = slot;
    this.rows[slot]?.classList.add('on');
  }

  setScore(n: number) {
    this.set(this.score, 'score', String(n));
  }

  /** Spread (radians) → crosshair gap in px for the current FOV. */
  setSpread(spread: number, fovDeg: number, ads: boolean, optic = false) {
    const px = (Math.tan(spread) / Math.tan((fovDeg * Math.PI) / 360)) * (window.innerHeight / 2);
    const gap = Math.round(4 + Math.min(px, 60));
    if (gap !== this.lastGap) {
      this.lastGap = gap;
      this.crosshair.style.setProperty('--gap', `${gap}px`);
    }
    this.crosshair.classList.toggle('ads', ads);
    this.crosshair.classList.toggle('optic', ads && optic); // (its reticle replaces the dot)
  }
  /** The reticle of the sight you're looking through (null: none). */
  setReticle(r: ReticleChoice | null) {
    if (r === this.reticle) return;
    this.reticle = r;
    const el = $('reticle');
    el.innerHTML = r ? reticleSvg(r.shape, r.color, 64) : '';
    el.hidden = !r;
  }
  private reticle: ReticleChoice | null = null;

  /** You hit somebody; `kill`: and that was it for them (bigger, red, a moment longer). */
  hit(head: boolean, kill = false) {
    this.hitmarker.classList.remove('show', 'head', 'kill');
    void this.hitmarker.offsetWidth; // restart animation
    this.hitmarker.classList.add('show');
    this.hitmarker.classList.toggle('head', head);
    this.hitmarker.classList.toggle('kill', kill);
  }

  /**
   * A notice (owner, 2026-12-20): a line in its own stack under the kill toast, up for `ms`, then fading out. At most
   * NOTICE_MAX at once (a new one pushes out the oldest); the same text again just stays up longer. `minor`: smaller and
   * greyer (your own little bits of feedback).
   */
  notice(text: string, ms: number, minor = false) {
    const box = this.notices;
    for (const el of Array.from(box.children) as HTMLElement[]) {
      if (el.textContent !== text || el.classList.contains('out')) continue;
      clearTimeout(Number(el.dataset.t));
      el.dataset.t = String(window.setTimeout(() => this.dropNotice(el), ms));
      return;
    }
    const el = document.createElement('div');
    el.textContent = text;
    if (minor) el.className = 'minor';
    el.dataset.t = String(window.setTimeout(() => this.dropNotice(el), ms));
    box.append(el);
    const live = (Array.from(box.children) as HTMLElement[]).filter((e) => !e.classList.contains('out'));
    for (let k = 0; k < live.length - NOTICE_MAX; k++) { clearTimeout(Number(live[k]!.dataset.t)); live[k]!.remove(); }
  }
  private dropNotice(el: HTMLElement) {
    el.classList.add('out');
    window.setTimeout(() => el.remove(), 500);
  }
  /** Every notice gone (a new game, back to the menu). */
  clearNotices() {
    this.notices.replaceChildren();
  }

  flashToast(text: string, head = false, ms = 700) {
    this.toast.textContent = text;
    this.toast.classList.toggle('head', head);
    this.toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.remove('show'), ms);
  }

  setMode(mode: 'menu' | 'practice' | 'online') {
    this.clearNotices();
    this.hideDeathCard(); // a new session / the menu never inherits the last one's killcam
    this.topRight.hidden = mode !== 'practice';
    this.roomBadge.hidden = mode !== 'online';
    $('match-bar').hidden = mode !== 'online';
    if (mode !== 'online') {
      this.setWarmup(null);
      this.board.show(false);
      this.hideResults();
    }
  }

  /** Top-centre bar: your kills · 14:32 · the best of the others'. */
  setMatch(duel: [number, number], remaining: number, results: boolean, warmup = 0) {
    this.set($('mb-score-0'), 'mb0', String(duel[0]));
    this.set($('mb-score-1'), 'mb1', String(duel[1]));
    this.set($('mb-time'), 'mbt', results ? 'END' : warmup ? 'WARMUP' : clock(remaining));
    const low = !results && !warmup && remaining <= 30;
    if (this.last.get('mblow') !== String(low)) {
      this.last.set('mblow', String(low));
      $('mb-time').parentElement!.classList.toggle('low', low);
    }
  }

  /** Warmup card under the match bar: time left, ready count and F; then the countdown to the match. */
  setWarmup(c: WarmupCard | null) {
    const el = $('warmup');
    if (!c) {
      if (!el.hidden) el.hidden = true;
      return;
    }
    el.hidden = false;
    let html: string;
    if (c.countdown > 0) {
      html = `<b class="wu-title">MATCH STARTS IN <em>${c.countdown}</em></b>`;
    } else {
      const ready = `<span><span class="wu-ready${c.me ? ' on' : ''}">${kbd('inspect')}${c.me ? 'READY' : 'READY UP'} · </span>${c.ready} / ${c.players}</span>`;
      const host = c.host ? `<span class="wu-host">Hold ${kbd('inspect')} to start now<i style="width:${Math.round(c.hold * 100)}%"></i></span>` : '';
      html = `<b class="wu-title">WARMUP <em>${clock(c.left)}</em></b><small>Kills don't count yet</small>${ready}${host}`;
    }
    if (this.last.get('warmup') !== html) {
      this.last.set('warmup', html);
      el.innerHTML = html;
    }
  }

  /** End-of-match results tablet (ui/ResultsTablet.ts): over everything else on screen. */
  readonly results = new ResultsTablet();
  showResults(d: ResultsData) {
    this.results.show(d);
  }

  setResultsTimer(seconds: number) {
    this.results.setTimer(seconds);
  }

  hideResults() {
    this.results.hide();
  }

  setRoom(name: string, code: string) {
    this.roomBadgeName.textContent = name;
    this.roomBadgeCode.textContent = code;
  }

  setPing(ms: number, players: number) {
    this.set(this.roomBadgePing, 'ping', `${Math.round(ms)} ms · ${players} player${players === 1 ? '' : 's'}`);
  }

  /** Health bar + low-health vignette (relative to the room's max health). */
  setHealth(hp: number, maxHp = 100) {
    if (hp < this.hp - 0.01) {
      // Took damage: the chip shows what this hit took, then drains.
      if (this.chipHold <= 0 && this.chipHp <= this.hp) this.chipHp = this.hp;
      this.chipHold = CHIP_HOLD;
      this.sinceHit = 0;
      if (hp > 0) this.hitFlash = 0.15;
    } else if (hp > this.hp + 0.01 && hp - this.hp < maxHp * 0.5) this.regenFor = 0.3; // regenerating (not a respawn)
    if (hp > this.hp + maxHp * 0.5 || maxHp !== this.maxHp) this.chipHp = hp; // respawn / new max: no chip
    this.hp = hp;
    this.maxHp = maxHp;
    this.set(this.hpNum, 'hp', String(Math.max(0, Math.round(hp))));
    this.set(this.hpMaxEl, 'hpmax', maxHp !== 100 ? `/${maxHp}` : '');
    const lowAt = maxHp * 0.45;
    const low = Math.max(0, Math.min(1, (lowAt - hp) / lowAt));
    $('lowhp').style.opacity = low.toFixed(2);
  }

  setFireMode(mode: string) {
    this.set($('fire-mode'), 'mode', mode.toUpperCase());
  }

  /** Subtle red glow on the screen edge toward the attacker (`angle` 0 = straight ahead, + = to the right). */
  damageFrom(angle: number) {
    const el = $('dmg-glow');
    const x = 50 + Math.sin(angle) * 50, y = 50 - Math.cos(angle) * 50;
    el.style.background = `radial-gradient(circle at ${x.toFixed(1)}% ${y.toFixed(1)}%, rgba(255,45,30,0.38) 0%, rgba(255,45,30,0.12) 22%, transparent 42%)`;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(this.glowTimer);
    this.glowTimer = window.setTimeout(() => el.classList.remove('show'), 60);
  }

  /** Nothing from before (the warmup's kills, when the match starts). */
  clearFeed() {
    $('killfeed').replaceChildren();
  }

  /** Kill feed row (top-right; newest on top, 5 max, 6 s). `html` is built by Announcer (names escaped). */
  feed(html: string, cls = ''): HTMLElement {
    const feed = $('killfeed');
    const row = document.createElement('div');
    row.className = 'kf' + (cls ? ' ' + cls : '');
    row.innerHTML = html;
    feed.prepend(row);
    while (feed.children.length > 5) feed.lastElementChild!.remove();
    window.setTimeout(() => row.remove(), 6000);
    return row;
  }

  /** Event log row (bottom-left above health: chat, joined / left / team switches; 6 max, `ms` on screen). */
  event(html: string, ms = 8000) {
    let log = document.getElementById('events');
    if (!log) {
      log = document.createElement('div');
      log.id = 'events';
      $('bottom-left').prepend(log);
    }
    const row = document.createElement('div');
    row.className = 'ev';
    row.innerHTML = html;
    log.append(row);
    while (log.children.length > 6) log.firstElementChild!.remove();
    window.setTimeout(() => row.remove(), ms);
  }

  private chatBox: HTMLInputElement | null = null;
  private chatSug: HTMLDivElement | null = null;
  /** Lines you sent (newest last): Up / Down bring them back, like Minecraft. */
  private chatHistory: string[] = [];
  /**
   * Chat box (opened with /): sits under the event log, above health. Enter sends (empty = cancel), Esc cancels.
   * `onClose` runs however it closes. With `suggest`, a line starting with "/" lists matching commands above the box:
   * Tab fills in the highlighted one, Up / Down pick (with no list they bring back what you sent before).
   */
  openChat(onSend: (text: string) => void, onClose: () => void, opts: { placeholder?: string; suggest?: (value: string) => ChatSuggest[] } = {}) {
    if (!this.chatBox) {
      const el = document.createElement('input');
      el.id = 'chat';
      el.maxLength = CHAT_MAX;
      el.autocomplete = 'off';
      el.spellcheck = false;
      const sug = document.createElement('div');
      sug.id = 'chat-sug';
      sug.hidden = true;
      $('bottom-left').insertBefore(sug, $('hp'));
      $('bottom-left').insertBefore(el, $('hp'));
      this.chatBox = el;
      this.chatSug = sug;
    }
    const el = this.chatBox;
    const sugEl = this.chatSug!;
    el.placeholder = opts.placeholder ?? 'Say something · Enter to send';
    el.value = '';
    el.hidden = false;
    let done = false;
    let items: ChatSuggest[] = [];
    let pick = 0;
    let hist = this.chatHistory.length;
    const draw = () => {
      items = opts.suggest && el.value.startsWith('/') ? opts.suggest(el.value) : [];
      pick = Math.min(pick, Math.max(0, items.length - 1));
      sugEl.hidden = !items.length;
      sugEl.innerHTML = items.map((it, i) => `<div class="cs${i === pick ? ' on' : ''}">${it.html}</div>`).join('') +
        (items.length ? '<div class="cs-help"><i class="key-glyph cap">TAB</i> fill in<i class="key-glyph cap">&uarr;&darr;</i> pick</div>' : '');
    };
    const close = () => {
      if (done) return;
      done = true;
      el.hidden = true;
      sugEl.hidden = true;
      el.onkeydown = null;
      el.oninput = null;
      el.onblur = null;
      el.blur();
      onClose();
    };
    el.oninput = () => {
      pick = 0;
      draw();
    };
    el.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const text = el.value.trim();
        if (text) {
          if (this.chatHistory[this.chatHistory.length - 1] !== text) this.chatHistory.push(text);
          if (this.chatHistory.length > 30) this.chatHistory.shift();
          onSend(text);
        }
        close();
      } else if (e.key === 'Escape') close();
      else if (e.key === 'Tab') {
        e.preventDefault();
        const it = items[pick];
        if (it) {
          el.value = it.insert;
          pick = 0;
          draw();
        }
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const d = e.key === 'ArrowUp' ? -1 : 1;
        if (items.length > 1) {
          pick = (pick + d + items.length) % items.length;
          draw();
        } else if (!items.length || hist < this.chatHistory.length) {
          hist = Math.max(0, Math.min(this.chatHistory.length, hist + d));
          el.value = this.chatHistory[hist] ?? '';
          draw();
        }
      }
    };
    el.onblur = close;
    el.focus();
    draw();
  }

  /** Your cheats that are on (ALLOW CHEATS games), quietly above your health: "FLY · GOD · 2x SPEED". */
  setCheats(tags: string[]) {
    let el = document.getElementById('cheat-tags');
    if (!el) {
      el = document.createElement('div');
      el.id = 'cheat-tags';
      $('bottom-left').insertBefore(el, $('hp'));
    }
    el.hidden = !tags.length;
    el.textContent = tags.join(' · ');
  }

  private bannerTimer = 0;
  /** Centre banner (multi-kills, streaks): big for your own, small for someone else's; held 1.5 s. */
  banner(title: string, sub: string, big: boolean) {
    let el = document.getElementById('banner');
    if (!el) {
      el = document.createElement('div');
      el.id = 'banner';
      this.root.append(el);
    }
    el.className = big ? 'big' : 'small';
    el.innerHTML = `<b>${big ? glyph('bolt') : ''}${title}</b>${sub ? `<small>${sub}</small>` : ''}`;
    el.classList.remove('show');
    void el.offsetWidth; // restart the punch-in
    el.classList.add('show');
    clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => el.classList.remove('show'), 1500);
  }

  /**
   * Killcam card (docs/design/HUD.md → Killcam): `body` is built by Announcer (killer, gun, how, their HP);
   * the respawn ring and key hints are always at the bottom. Returns the body element for later fills.
   */
  showDeathCard(body: string): HTMLElement {
    const card = $('death-card');
    if (!card.dataset.built) {
      card.dataset.built = '1';
      card.innerHTML = `<div id="dc-body"></div><div id="dc-stats"></div><div class="dc-foot"><span id="dc-ring"><i id="death-timer"></i></span><span id="dc-foot-t">RESPAWNING</span><span class="dc-keys">${kbd('loadout')} loadout ${kbd('scoreboard')} scores</span></div>`;
    }
    const el = $('dc-body');
    el.innerHTML = body;
    $('dc-stats').innerHTML = '';
    card.hidden = false;
    return el;
  }

  /** Killcam damage summary (taken / given), filled when the server's numbers are in. */
  setDeathStats(html: string) {
    $('dc-stats').innerHTML = html;
  }

  /** Respawn countdown: seconds left and the share of the wait still to go (ring). */
  setDeathTimer(seconds: number, left = 0) {
    this.set($('death-timer'), 'deathT', seconds > 0 ? String(Math.ceil(seconds)) : '');
    const p = Math.round(Math.max(0, Math.min(1, left)) * 60) / 60;
    if (this.last.get('deathP') !== String(p)) {
      this.last.set('deathP', String(p));
      $('dc-ring').style.setProperty('--p', String(p));
    }
  }

  hideDeathCard() {
    const card = $('death-card');
    if (!card.hidden) card.hidden = true;
  }

  private specEl: HTMLElement | null = null;
  private specKey = '';
  /**
   * Spectating (docs/design/SPECTATOR.md): the "WATCHING name" bar at the bottom, with the keys and a line under it
   * (`foot`). null hides it, and the HUD that's about you (health, ammo, crosshair) comes back.
   */
  setSpectate(name: string | null, foot = '', watcher = false, firstPerson = false) {
    const key = name === null ? '' : `${name}|${foot}|${watcher}|${firstPerson}`;
    if (key === this.specKey) return;
    this.specKey = key;
    // First person: their health, ammo and crosshair are the HUD; the bodycam hides it (none of it is yours).
    $('hud').classList.toggle('spectating', name !== null && !firstPerson);
    $('hud').classList.toggle('spec-fp', name !== null && firstPerson);
    $('hud').classList.toggle('watcher', name !== null && watcher); // a spectator, not a dead player: no points of their own
    if (name === null) {
      if (this.specEl) this.specEl.hidden = true;
      return;
    }
    if (!this.specEl) {
      this.specEl = document.createElement('div');
      this.specEl.id = 'spec-bar';
      this.specEl.innerHTML = '<small>WATCHING</small><b></b><span class="spec-keys"><kbd>←</kbd><kbd>→</kbd> switch player <kbd>SPACE</kbd> view</span><em></em>';
      $('hud').append(this.specEl);
    }
    this.specEl.querySelector('b')!.textContent = name || 'NOBODY TO WATCH';
    const em = this.specEl.querySelector('em')!;
    em.textContent = foot;
    em.hidden = !foot;
    this.specEl.hidden = false;
  }

  showScoreboard(v: boolean) {
    this.board.show(v);
  }

  setScoped(scoped: boolean) {
    const el = $('scope');
    if (el.hidden === !scoped) return;
    el.hidden = !scoped;
    this.crosshair.style.visibility = scoped ? 'hidden' : '';
  }
}
