/**
 * A club's music through a match (docs/design/MUSIC_AFTERHOURS.md). The server's DJ picks the songs and sends everyone the
 * same plan (`MatchMsg.music`); clients only play it (audio/ClubMusic.ts) and light it (render/ClubShow.ts).
 *
 * All times are server seconds (server tick / TICK_RATE). Every song runs at the same speed and starts on a beat 1, so songs
 * that start a whole number of bars apart stay in step.
 */

export interface ClubSong {
  bars: number;
  /** Evens the songs out (dB). */
  gain: number;
  /** Match songs: how likely it is to come before the others. None: it has a part of its own. */
  weight?: number;
}

export interface ClubSet {
  /** Seconds per bar, the same for every song. */
  bar: number;
  /** Under /audio/club/: `<name>.ogg` / `.mp3` (scripts/club-mono.py) and `<name>.fx.json` / `.bin` (scripts/music-fx.py). */
  songs: Record<string, ClubSong>;
  warmup: string;
  /** Starts on the slam after the blackout. */
  ending: string;
  /** One-shots: [file, seconds, gain in dB]. The countdown ends on the match's first beat, the breath on the slam. */
  countdown: [string, number, number];
  powerCut: [string, number, number];
  breath: [string, number, number];
}

/** Afterhours' set. The match songs go round in any order; the owner's favourites, `song2` and `song5`, tend to come first. */
export const AFTERHOURS_SET: ClubSet = {
  bar: (60 / 125) * 4,
  songs: {
    main: { bars: 64, gain: 0.8, weight: 1 },
    song2: { bars: 72, gain: 0.3, weight: 2 },
    song3: { bars: 80, gain: 0, weight: 1 },
    song4: { bars: 72, gain: 0, weight: 1 },
    song5: { bars: 80, gain: 0.2, weight: 2 },
    // Down a lot: the club's compressor gives half of it back, and the first match song should feel like an arrival (4 dB)
    warmup: { bars: 48, gain: -8 },
    blackout: { bars: 64, gain: 0 },
  },
  warmup: 'warmup',
  ending: 'blackout',
  countdown: ['countdown', 5, 0],
  // (Lifted: they are made for headphones, and have to carry from the speakers to the far rooms.)
  powerCut: ['power_cut', 5, 5],
  breath: ['breath', 0.96, 9],
};

/** One song in the plan. Its first beat is at `at`; it loops until it's faded out. */
export interface ClubPart {
  song: string;
  at: number;
  /** Fades in over this long from `at` (s). None: there at once. */
  in?: number;
  /** Fades out: from when, for how long. */
  out?: [from: number, secs: number];
}

export interface ClubPlan {
  /** What plays, oldest first. */
  parts: ClubPart[];
  /** One-shots: file, when. */
  cues?: [name: string, at: number][];
  /** The blackout: when the power goes, when it slams back (the lights stay in their ending look after that). */
  dark?: [cut: number, slam: number];
  /** Have this song ready to play: nobody knows yet when it starts. */
  ready?: string;
  /** Download this one, it's needed later. */
  fetch?: string;
}

/** The songs overlap for this many bars, one fading out while the other fades in. They all change every 8 bars, too. */
const JOIN_BARS = 8;
/** The next song is announced this long before it starts (s), so it's there in time, and never later than the second. */
const AHEAD = 40, TOO_LATE = 12;
/** The blackout: a team has this many points left, or this share of them in a short match. */
const LAST_POINTS = 10, LAST_SHARE = 0.2;
/** Seconds of silence (owner: 5 to 8). */
const SILENCE = [5, 8] as const;
/** Everyone hears of the cut this long before it happens (s), so it happens to everyone at once. */
const NOTICE = 0.3;
/** The next song is one of this many that have waited the longest. */
const NEXT_UP = 2;

/** The score that sets off the blackout in a team match. */
export const blackoutScore = (limit: number) => limit - Math.max(1, Math.min(LAST_POINTS, Math.round(limit * LAST_SHARE)));

/** How loud a part is at `t`, 0..1. */
export function partLevel(p: ClubPart, t: number): number {
  if (t < p.at) return 0;
  const a = p.in ? Math.min(1, (t - p.at) / p.in) : 1;
  return p.out && t > p.out[0] ? a * Math.max(0, 1 - (t - p.out[0]) / p.out[1]) : a;
}
export const partOver = (p: ClubPart, t: number) => !!p.out && t >= p.out[0] + p.out[1];

/** The power is off (the silence of a blackout). */
export const powerOut = (p: ClubPlan | undefined | null, t: number) => !!p?.dark && t >= p.dark[0] && t < p.dark[1];

export class ClubDj {
  plan: ClubPlan = { parts: [] };
  private opener = '';
  private lastOpener = '';
  /** The match songs heard so far, the latest last. */
  private readonly heard: string[];
  /** The ones heard in this match. */
  private played: string[] = [];
  private began = 0;
  private silence = 6;
  private live = false;

  constructor(
    readonly set: ClubSet,
    private readonly rnd: () => number = Math.random,
    /** Hand the same list to the next DJ, and the next room goes on where the last one stopped. (Rooms at the same time don't mix.) */
    private readonly before: string[] = [],
    /** The score that sets off the blackout. */
    private readonly darkAt: (limit: number) => number = blackoutScore,
  ) {
    this.heard = [...before];
  }

  private len(song: string) {
    return this.set.songs[song]!.bars * this.set.bar;
  }

  /**
   * The next song (owner: "round robin style"): none comes back in a match before they have all played, and it's one of
   * those that have waited the longest, the favourites more likely. `not`: rather another one.
   */
  private pick(not?: string): string {
    const { songs } = this.set, now = this.plan.parts.at(-1)?.song, wait = (s: string) => this.heard.indexOf(s); // (-1: never heard)
    const all = Object.keys(songs).filter((s) => songs[s]!.weight && s !== now).sort((a, b) => wait(a) - wait(b));
    const left = all.filter((s) => !this.played.includes(s)), line = left.length ? left : all;
    const next = line.slice(0, Math.max(NEXT_UP, line.filter((s) => wait(s) < 0).length)), from = next.length > 1 ? next.filter((s) => s !== not) : next;
    let r = this.rnd() * from.reduce((sum, s) => sum + songs[s]!.weight!, 0);
    return from.find((s) => (r -= songs[s]!.weight!) < 0) ?? from.at(-1)!;
  }
  /** Notes the song that's on. */
  private note(now: number) {
    const song = this.plan.parts.filter((p) => p.at <= now).at(-1)?.song;
    if (!song || !this.set.songs[song]!.weight || song === this.played.at(-1)) return;
    this.played.push(song);
    if (this.heard.includes(song)) this.heard.splice(this.heard.indexOf(song), 1);
    this.heard.push(song);
    this.before.splice(0, this.before.length, ...this.heard);
  }

  /** People are loading in. */
  warmup(now: number) {
    this.live = false;
    this.opener = this.pick();
    this.plan = { parts: [{ song: this.set.warmup, at: now, in: 2 }], ready: this.opener };
  }

  /** The match starts at `start`: the warmup's song goes out under the countdown, the first song comes in on the dot. */
  countdown(now: number, start: number) {
    const [cue, secs] = this.set.countdown;
    this.opener ||= this.pick();
    this.plan = {
      parts: [...this.plan.parts.map((p) => ({ ...p, out: [now, Math.max(0.1, start - now)] as [number, number] })), { song: this.opener, at: start }],
      cues: [[cue, start - secs]],
    };
  }

  /** The match proper is on. */
  begin(now: number) {
    this.opener ||= this.pick();
    const first = this.plan.parts.at(-1);
    const announced = first?.song === this.opener && Math.abs(first.at - now) < 1 ? first : { song: this.opener, at: now + NOTICE };
    this.lastOpener = this.opener;
    this.opener = '';
    this.plan = { parts: [announced] };
    this.began = now;
    this.silence = SILENCE[0] + this.rnd() * (SILENCE[1] - SILENCE[0]);
    this.live = true;
  }

  /** The match is over. A blackout still waiting for its slam doesn't get one. */
  results(now: number) {
    if (!this.live) return;
    this.live = false;
    this.note(now);
    this.played = [];
    this.opener = this.pick(this.lastOpener);
    const waiting = !!this.plan.dark && now < this.plan.dark[1];
    this.plan = { parts: this.plan.parts.filter((p) => p.at <= now), ready: this.opener };
    if (waiting) this.plan.parts = [];
  }

  /** Seconds until something ends the song that's on: the blackout, or after it the match. Goes by the pace so far. */
  private timeLeft(now: number, lead: number, limit: number, end: number): number {
    const pace = lead / Math.max(1, now - this.began);
    const target = this.plan.dark ? limit : this.darkAt(limit);
    const byScore = lead > 0 ? (target - lead) / pace : Infinity;
    return Math.min(byScore, end - now - (this.plan.dark ? 0 : this.silence + this.len(this.set.ending)));
  }

  /**
   * Every second or so, and after every kill. `lead`: the leading team's points, `limit`: points to win, `end`: when the
   * clock runs out. True when the plan has changed and everyone needs to hear about it now.
   */
  step(now: number, lead: number, limit: number, end: number): boolean {
    if (!this.live) return false;
    const { plan } = this;
    this.note(now);
    // The clock can set the blackout off too: then the last song ends with the match. (Half way at the earliest: a very short match.)
    const byClock = plan.dark ? 0 : Math.min(NOTICE + this.silence + this.len(this.set.ending), (end - this.began) / 2);
    if (!plan.dark && (lead >= this.darkAt(limit) || end - now <= byClock)) return this.blackout(now), true;
    plan.parts = plan.parts.filter((p) => !partOver(p, now));
    const left = this.timeLeft(now, lead, limit, end);
    let news = false;
    if (!plan.dark && !plan.fetch && (left < 90 || lead >= limit / 2)) {
      plan.fetch = this.set.ending;
      news = true;
    }
    const cur = plan.parts.at(-1);
    if (!cur || cur.at > now || plan.parts.length > 1) return news;
    const over = JOIN_BARS * this.set.bar;
    let join = cur.at + this.len(cur.song) - over;
    while (now > join - TOO_LATE) join += over; // (missed it: at the next 8 bars)
    // Always the next song, never this one again. Only the clock is sure enough to say that it isn't worth it any more.
    if (now < join - AHEAD || join + over > end - byClock) return news;
    const song = this.pick();
    cur.out = [join, over];
    plan.parts.push({ song, at: join, in: over });
    return true;
  }

  /** The power goes: dead silence, a breath in, the slam. */
  private blackout(now: number) {
    const cut = now + NOTICE, slam = cut + this.silence;
    this.plan = {
      parts: [...this.plan.parts.filter((p) => p.at < cut).map((p) => ({ ...p, out: [cut, 0.006] as [number, number] })), { song: this.set.ending, at: slam }],
      cues: [[this.set.powerCut[0], cut], [this.set.breath[0], slam - this.set.breath[1]]],
      dark: [cut, slam],
    };
  }
}
