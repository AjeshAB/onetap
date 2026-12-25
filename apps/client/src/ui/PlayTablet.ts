import { MATCH, MAX_WATCHERS, ONETAP, roomPlayers } from '@blockops/shared';
import type { RoomInfo } from '../net/Net.ts';
import { mapVariants, pickIcons, type MapPick, type MapVariant } from './MapPicker.ts';
import { enhanceSelects } from './Dropdown.ts';

/**
 * The PLAY tab of the menu tablet (owner, 2026-12-14: "like Bodycam's locked and loaded tablet"; everything lives on
 * the one tablet).
 *   home     pick a map (or any), FIND MATCH (matchmaking: no room picking); PRACTICE
 *   practice a map, straw dummies
 * The HOST tab (owner, 2026-12-17: matchmaking and hosting on separate tabs) is a second one of these, `flavor` 'host':
 *   home     every hosted game with JOIN / WATCH, JOIN BY CODE; HOST A GAME
 *   host     every rule for your own game, shared by code
 * It's a page inside the tablet (LoadoutPanel's PLAY / HOST tab): its own small back / title row, no shell of its own.
 */
export interface HostOptions {
  pick: MapPick;
  roomName: string;
  maxPlayers: number;
  timeLimit: number;
  killLimit: number;
  maxHp: number;
  bots?: 'easy' | 'normal' | 'hard';
  /** Chat commands allowed (/fly, /give ...): shared/commands.ts. */
  cheats?: 'host' | 'all';
  /** People may watch (docs/design/SPECTATOR.md). On by default. */
  spectators?: boolean;
}

export interface PlayHost {
  rooms(): RoomInfo[];
  connected(): boolean;
  playerName(): string;
  /** Matchmaking: `pick` null = any map. */
  findMatch(pick: MapPick | null): void;
  host(opts: HostOptions): void;
  /** `watch`: as a spectator. */
  join(roomId: string, watch?: boolean): void;
  practice(pick: MapPick): void;
  /** Join a game by its code (from a friend). */
  joinCode(code: string): void;
}

const ICON = {
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  people: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3 19c.6-3.4 3-5.2 6-5.2s5.4 1.8 6 5.2"/><circle cx="17" cy="9" r="2.4"/><path d="M16.5 13.9c2.4.2 4 1.7 4.5 4.6"/></svg>',
  find: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M15.5 15.5L20 20"/></svg>',
  host: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M9 20h6M12 16v4"/></svg>',
  target: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="0.8"/></svg>',
  any: '<svg viewBox="0 0 24 24"><path d="M4 7h3l10 10h3M4 17h3l3-3M14 10l3-3h3M17 4l3 3-3 3M17 14l3 3-3 3"/></svg>',
};

type Screen = 'home' | 'host' | 'practice';
/** Which map choice: a real match's, or practice's. */
type For = 'onetap' | 'practice';
const STORE = 'blockops.play';
/** The picture behind HOST A GAME and "Any map". */
export const ONETAP_ART = '/modes/onetap.jpg';

export class PlayTablet {
  readonly root: HTMLDivElement;
  private title!: HTMLElement;
  private backBtn!: HTMLButtonElement;
  private errorEl!: HTMLElement;
  private body!: HTMLDivElement;
  private view: Screen = 'home';
  private readonly variants = mapVariants();
  /** Map choice ('any' or a variant id) for matches and for practice, remembered in this browser. */
  private chosen: Record<string, string> = {};

  /** @param code an invite code to pre-fill the join box with (from ?room=CODE). */
  constructor(private host: PlayHost, private code = '', readonly flavor: 'play' | 'host' = 'play') {
    try {
      this.chosen = JSON.parse(localStorage.getItem(STORE) ?? '{}') ?? {};
    } catch {
      this.chosen = {};
    }
    this.root = document.createElement('div');
    this.root.className = 'pt';
    const bar = document.createElement('div');
    bar.className = 'pt-bar';
    bar.innerHTML = `<button class="tab-back" title="Back">${ICON.back}</button><b class="pt-title"></b>`;
    this.backBtn = bar.querySelector('.tab-back')!;
    this.backBtn.addEventListener('click', () => this.back());
    this.title = bar.querySelector('.pt-title')!;
    this.errorEl = document.createElement('p');
    this.errorEl.className = 'pt-error';
    this.errorEl.hidden = true;
    this.body = document.createElement('div');
    this.body.className = 'pt-body';
    this.root.append(bar, this.errorEl, this.body);
    this.show('home');
    // Space starts it (owner: "pressing space on a map starts it"): on a map card it picks that map and goes; anywhere
    // else on the page that isn't another control, it presses the big button.
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' || e.repeat || this.root.offsetParent === null || (this.view === 'home' && this.flavor === 'host')) return;
      const t = e.target as HTMLElement;
      const map = t.closest<HTMLElement>('.pt-map');
      const free = t === document.body || !t.closest('button, input, select, textarea, [tabindex], label');
      if (!map && !free && !t.closest('.pt-go')) return;
      if (this.view === 'host' && !free && !t.closest('.pt-go')) return; // the rules form: a map card only picks the map
      e.preventDefault();
      e.stopPropagation();
      if (map && !map.classList.contains('on')) map.click();
      const go = this.body.querySelector<HTMLButtonElement>('.pt-go');
      if (go && !go.disabled) go.click();
    }, true);
  }

  /** Open on a screen. */
  go(screen: Screen = 'home') {
    this.show(screen);
  }

  get atHome() {
    return this.view === 'home';
  }

  /** Something went wrong joining / hosting: shown over the page until the next try. */
  setError(msg: string) {

    this.errorEl.textContent = msg;
    this.errorEl.hidden = !msg;
  }

  /** The lobby changed (rooms, player counts, server up / down): redraw what's showing. */
  refresh() {
    this.show(this.view, false);
  }

  /** Esc / the back arrow: one screen back. */
  back() {
    if (this.view !== 'home') this.show('home');
  }

  /** Hosted games up right now (the HOST tab's count). */
  hostedCount(): number {
    return this.host.rooms().filter((r) => r.metadata?.hosted).length;
  }

  private show(view: Screen, fresh = true) {
    if (fresh && view !== this.view) this.setError('');
    this.view = view;
    this.backBtn.hidden = view === 'home';
    if (view === 'home' && this.flavor === 'host') { this.title.textContent = 'CUSTOM GAMES'; this.renderBrowse(); }
    else if (view === 'home') { this.title.textContent = 'FIND A MATCH'; this.renderPlay(); }
    else if (view === 'host') { this.title.textContent = 'HOST A GAME'; this.renderHost(); }
    else { this.title.textContent = 'PRACTICE'; this.renderPractice(); }
  }

  private variantOf(r: RoomInfo): MapVariant | undefined {
    const m = r.metadata;
    if (!m) return undefined;
    return this.variants.find((v) => (v.map === m.mapId || v.name === m.map) && v.time === (m.time ?? 'day'));
  }

  private playing(mapId?: string): number {
    return this.host.rooms().filter((r) => !mapId || this.variantOf(r)?.id === mapId).reduce((n, r) => n + roomPlayers(r).n, 0);
  }

  private choice(what: For, allowAny: boolean): MapVariant | null {
    return this.variants.find((v) => v.id === this.chosen[what]) ?? (allowAny ? null : this.variants[0]!);
  }

  private choose(what: For, id: string) {
    this.chosen[what] = id;
    try {
      localStorage.setItem(STORE, JSON.stringify(this.chosen));
    } catch {
      /* not remembered: fine */
    }
  }

  /** The map cards (right side); "Any map" on top with `allowAny`. */
  private mapList(what: For, allowAny: boolean, onPick: () => void): HTMLElement {
    const list = document.createElement('div');
    list.className = 'pt-maps';
    const cur = this.choice(what, allowAny);
    const card = (id: string, on: boolean) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pt-map' + (on ? ' on' : '');
      b.addEventListener('click', () => {
        this.choose(what, id);
        onPick();
      });
      list.append(b);
      return b;
    };
    if (allowAny) {
      const n = this.playing();
      card('any', cur === null).innerHTML = `<span class="pt-map-img any">${ICON.any}</span><span class="pt-map-info"><b>Any map</b><small>Fastest way into a game</small></span><span class="pt-map-n">${n ? `${n} on` : ''}</span>`;
    }
    for (const v of this.variants) {
      const n = what === 'onetap' ? this.playing(v.id) : 0;
      const b = card(v.id, cur?.id === v.id);
      b.innerHTML = `<span class="pt-map-img"><img alt="" src="${v.thumb}"></span><span class="pt-map-info"><b></b><small></small></span><span class="pt-map-t">${pickIcons(v)}</span><span class="pt-map-n">${n ? `${n} on` : ''}</span>`;
      b.querySelector('b')!.textContent = v.name;
      b.querySelector('small')!.textContent = v.blurb || `${v.size[0]} × ${v.size[1]} m`;
    }
    return list;
  }

  /** The big preview (left): the chosen map (or the game's own art for "any map"), its name and a line about it. */
  private hero(img: string, name: string, line: string, meta: string, icons = ''): HTMLElement {
    const h = document.createElement('div');
    h.className = 'pt-hero';
    h.innerHTML = `<img alt="" src="${img}"><div class="pt-hero-info"><span class="pt-hero-t">${icons}</span><h3></h3><p></p><small></small></div>`;
    h.querySelector('h3')!.textContent = name;
    h.querySelector('p')!.textContent = line;
    h.querySelector('small')!.textContent = meta;
    return h;
  }

  /**
   * Page frame: left (hero or form, full height), right column (label + map cards + extras, then every action stacked
   * at the bottom: secondary above the primary). Owner: all actionables on the right.
   */
  private page(left: HTMLElement, right: HTMLElement[], secondary: HTMLElement | null, primary: HTMLElement) {
    const page = document.createElement('div');
    page.className = 'pt-page';
    const side = document.createElement('div');
    side.className = 'pt-side';
    side.innerHTML = '<div class="pt-label">MAP</div>';
    side.append(...right);
    const acts = document.createElement('div');
    acts.className = 'pt-acts';
    if (secondary) acts.append(secondary);
    acts.append(primary);
    side.append(acts);
    page.append(left, side);
    this.body.replaceChildren(page);
  }

  /** The big yellow button: icon, its label on one line, centred (owner, 2026-12-17: no line under it), the SPACE key. */
  private primary(icon: string, label: string, onClick: () => void, disabled = false): HTMLButtonElement {
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'pt-go';
    go.disabled = disabled;
    go.innerHTML = `<i class="pt-go-ic">${icon}</i><span><b></b></span><i class="key-glyph cap pt-go-key">SPACE</i>`;
    go.querySelector('b')!.textContent = label;
    go.addEventListener('click', onClick);
    return go;
  }

  /** PLAY's front page: a map (or any), FIND MATCH, and practice. */
  private renderPlay() {
    const pick = this.choice('onetap', true);
    const hero = pick
      ? this.hero(pick.art, pick.name, pick.blurb, `one tap · ${pick.size[0]} × ${pick.size[1]} m`, pickIcons(pick))
      : this.hero(ONETAP_ART, 'Any map', 'Snipers, sidearms and knives. One good shot and they are down. No reloading, big jumps.', 'everyone for themselves');
    const practice = document.createElement('button');
    practice.type = 'button';
    practice.className = 'pt-second';
    practice.innerHTML = `${ICON.target}<span><b>PRACTICE</b><small>Try the guns on straw dummies, on your own</small></span>`;
    practice.addEventListener('click', () => this.show('practice'));
    const find = this.primary(ICON.find, 'FIND MATCH', () => this.host.findMatch(pick), !this.host.connected());
    this.page(hero, [this.mapList('onetap', true, () => this.show('home', false))], practice, find);
  }

  /**
   * The HOST tab's front page: hosted games down the left, full height, with JOIN BY CODE under them; HOST A GAME on
   * the right (then the rules: renderHost).
   */
  private renderBrowse() {
    const page = document.createElement('div');
    page.className = 'pt-page pt-browse';
    const left = document.createElement('div');
    left.className = 'pt-side';
    const hosted = this.host.rooms().filter((r) => r.metadata?.hosted);
    left.innerHTML = `<div class="pt-label">HOSTED GAMES${hosted.length ? ` <span class="pt-label-n">${hosted.length}</span>` : ''}</div>`;
    left.append(this.hostedList(hosted), this.joinBox());
    const right = document.createElement('div');
    right.className = 'pt-side';
    right.innerHTML = '<div class="pt-label">HOST A GAME</div>';
    const tiles = document.createElement('div');
    tiles.className = 'pt-host-modes';
    const t = document.createElement('button');
    t.type = 'button';
    t.className = 'pt-host-mode';
    t.disabled = !this.host.connected();
    t.innerHTML = `<img alt="" src="${ONETAP_ART}"><span class="pt-mode-shade"></span><span class="pt-host-mode-info"><b>NEW GAME</b><small>Pick the map and the rules</small></span>`;
    t.addEventListener('click', () => this.show('host'));
    tiles.append(t);
    const note = document.createElement('p');
    note.className = 'pt-host-note';
    note.textContent = 'Your own game with your rules. You get a code to send your friends, and matchmaking never puts strangers in it.';
    right.append(tiles, note);
    page.append(left, right);
    this.body.replaceChildren(page);
  }

  /** Hosted games, full height: name and players, map and code, the rules, JOIN and WATCH. */
  private hostedList(hosted: RoomInfo[]): HTMLElement {
    const list = document.createElement('div');
    list.className = 'pt-hosted';
    if (!hosted.length) {
      list.innerHTML = `<div class="pt-hosted-empty">${ICON.host}<b>No hosted games right now</b><span>Host one and send your friends the code</span></div>`;
      return list;
    }
    for (const r of hosted) {
      const rp = roomPlayers(r);
      const full = rp.n >= rp.max;
      const v = this.variantOf(r);
      const md = r.metadata;
      const card = document.createElement('div');
      card.className = 'pt-hroom' + (full ? ' full' : '');
      card.innerHTML = `<span class="pt-hroom-img">${v ? `<img alt="" src="${v.thumb}">` : ''}</span><span class="pt-hroom-info"><span class="pt-hroom-top"><b></b></span><small class="pt-hroom-map"></small><small class="pt-hroom-rules"></small></span><span class="pt-hroom-side"><span class="pt-room-n">${rp.n}/${rp.max}</span><span class="pt-hroom-acts"></span></span>`;
      card.querySelector('b')!.textContent = md?.roomName ?? 'Game';
      const mapLine = card.querySelector<HTMLElement>('.pt-hroom-map')!;
      mapLine.innerHTML = (v ? pickIcons(v) : '') + ' ';
      mapLine.append(`${v?.name ?? md?.map ?? ''} · ${r.roomId}${rp.watchers ? ` · ${rp.watchers} watching` : ''}`);
      const rules: string[] = [];
      if (md) {
        if (md.timeLimit) rules.push(`${md.timeLimit} min`);
        if (md.killLimit) rules.push(`first to ${md.killLimit}`);
        if (md.bots) rules.push(`${md.bots} bots`);
      }
      if (md?.maxHp && md.maxHp !== MATCH.defaultHp) rules.push(`${md.maxHp} HP`);
      const rulesEl = card.querySelector<HTMLElement>('.pt-hroom-rules')!;
      rulesEl.textContent = rules.join(' · ');
      if (md?.cheats) rulesEl.insertAdjacentHTML('beforeend', `${rules.length ? ' ' : ''}<i class="pt-cheats">${md.cheatsHost ? 'HOST CHEATS' : 'CHEATS'}</i>`);
      const acts = card.querySelector<HTMLElement>('.pt-hroom-acts')!;
      const join = document.createElement('button');
      join.type = 'button';
      join.className = 'pt-hroom-join';
      join.textContent = full ? 'FULL' : 'JOIN';
      join.disabled = full;
      join.addEventListener('click', () => this.host.join(r.roomId));
      acts.append(join);
      // Watch (docs/design/SPECTATOR.md), unless the host turned it off.
      if (!md?.noWatch) {
        const watch = document.createElement('button');
        watch.type = 'button';
        watch.className = 'pt-room-watch';
        watch.textContent = 'WATCH';
        watch.disabled = rp.watchers >= MAX_WATCHERS;
        watch.title = watch.disabled ? `${MAX_WATCHERS} people are watching already` : 'Watch the game without playing';
        watch.addEventListener('click', () => this.host.join(r.roomId, true));
        acts.append(watch);
      }
      list.append(card);
    }
    return list;
  }

  /** GOT A CODE? A friend's game by its code (a hosted game, or one the matchmaker made). */
  private joinBox(): HTMLElement {
    const join = document.createElement('div');
    join.className = 'pt-join';
    join.innerHTML = `<span><b>GOT A CODE?</b><small>Join a friend's game</small></span><input maxlength="5" placeholder="CODE" autocomplete="off" spellcheck="false"><button type="button">JOIN</button>`;
    const codeIn = join.querySelector('input')!;
    codeIn.value = this.code;
    codeIn.addEventListener('input', () => (this.code = codeIn.value));
    const doJoin = () => {
      const code = codeIn.value.trim().toUpperCase();
      if (code.length < 5) return this.setError('Codes are 5 letters and numbers.');
      this.host.joinCode(code);
    };
    join.querySelector('button')!.addEventListener('click', doJoin);
    codeIn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doJoin();
    });
    return join;
  }

  private renderHost() {
    const pick = this.choice('onetap', false)!;
    // The rules sit over a dimmed preview of the chosen map.
    const left = document.createElement('div');
    left.className = 'pt-hero pt-hero-form';
    left.innerHTML = `<img alt="" src="${pick.art}">`;
    const opt = (vals: [string, string][], sel: string) => vals.map(([v, t]) => `<option value="${v}"${v === sel ? ' selected' : ''}>${t}</option>`).join('');
    const form = document.createElement('div');
    form.className = 'pt-form';
    form.innerHTML = `<div class="pt-label wide">RULES</div>
      <label class="wide">Game name<input name="name" maxlength="16" autocomplete="off" spellcheck="false"></label>
      <label>Players<select name="max">${opt([['4', '4'], ['8', '8'], ['12', '12'], ['16', '16']], '8')}</select></label>
      <label>Health<select name="hp">${opt(MATCH.hpOptions.map((h): [string, string] => [String(h), `${h} HP`]), String(MATCH.defaultHp))}</select></label>
      <label>Time limit<select name="time">${opt(MATCH.timeLimits.map((t) => [String(t), `${t} min`]), String(ONETAP.timeLimit))}</select></label>
      <label>First to<select name="kills">${opt(ONETAP.killLimits.map((k) => [String(k), `${k} kills`]), String(ONETAP.killLimit))}</select></label>
      <label class="wide" title="Bots fill the empty slots up to the player count; each person who joins takes a bot's place">Bots<select name="bots">${opt([['', 'Off'], ['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']], '')}</select></label>
      <label class="wide" title="Chat commands: /fly, /god, /give and more (type /help in chat). Everyone sees when one is used. No awards.">Cheats<select name="cheats">${opt([['', 'Off'], ['host', 'Host only'], ['all', 'Everyone']], '')}</select></label>
      <label class="wide" title="People can watch the game without playing (up to ${MAX_WATCHERS} at a time), and players can switch to watching from the menu">Spectators<select name="watch">${opt([['on', 'Allowed'], ['off', 'Off']], 'on')}</select></label>`;
    left.append(form);
    const nameIn = form.querySelector<HTMLInputElement>('input[name=name]')!;
    nameIn.placeholder = `${this.host.playerName()}'s game`;
    enhanceSelects(form.querySelectorAll('select'));
    const go = this.primary(ICON.host, 'START HOSTING', () => {
      const val = (n: string) => form.querySelector<HTMLSelectElement>(`select[name=${n}]`)?.value ?? '';
      const bots = (['easy', 'normal', 'hard'] as const).find((b) => b === val('bots'));
      this.host.host({
        pick,
        roomName: nameIn.value.trim() || nameIn.placeholder,
        maxPlayers: Number(val('max')) || 8,
        timeLimit: Number(val('time')) || ONETAP.timeLimit,
        killLimit: Number(val('kills')) || ONETAP.killLimit,
        maxHp: Number(val('hp')) || MATCH.defaultHp,
        bots,
        cheats: val('cheats') === 'host' ? 'host' : val('cheats') === 'all' ? 'all' : undefined,
        spectators: val('watch') !== 'off',
      });
    }, !this.host.connected());
    this.page(left, [this.mapList('onetap', false, () => this.show('host', false))], null, go);
  }

  private renderPractice() {
    const pick = this.choice('practice', false)!;
    const hero = this.hero(pick.art, pick.name, pick.blurb, `practice · ${pick.size[0]} × ${pick.size[1]} m`, pickIcons(pick));
    const go = this.primary(ICON.target, 'START PRACTICE', () => this.host.practice(pick));
    this.page(hero, [this.mapList('practice', false, () => this.show('practice', false))], null, go);
  }
}
