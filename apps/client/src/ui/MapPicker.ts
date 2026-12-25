import { MAPS, timesOf, type TimeOfDay } from '@blockops/shared';

/**
 * A map at a time of day. Each one is its own card in the picker (Saffron by day and Saffron at night are
 * two maps).
 */
export interface MapPick {
  map: string;
  time: TimeOfDay;
}

/** Sun / moon marks for a time of day (inline SVG, inherits `currentColor`). */
export const TIME_ICON: Record<TimeOfDay, string> = {
  day: '<svg class="time-icon" viewBox="0 0 24 24" aria-label="Day"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/></svg>',
  night: '<svg class="time-icon" viewBox="0 0 24 24" aria-label="Night"><path d="M20 14.5A8.2 8.2 0 0 1 9.5 4a8.2 8.2 0 1 0 10.5 10.5z"/></svg>',
};

/** The icon for a pick: sun or moon. */
export const pickIcons = (p: { time: TimeOfDay }) => TIME_ICON[p.time];

/** One line under each map's name. */
const BLURB: Record<string, Partial<Record<string, string>>> = {
  saffron: { day: 'Market town · three lanes', night: 'Market town by lamplight' },
  afterhours: { night: 'Nightclub · lasers and loud music' },
};

export interface MapVariant extends MapPick {
  id: string;
  name: string;
  blurb: string;
  /** Card image under /maps/thumbs/ (640 × 400). */
  thumb: string;
  /** Wide picture for big panels and the loading tablet, under /maps/art/ (1600 × 700, rendered in the game). */
  art: string;
  /** Playable area, metres. */
  size: [number, number];
}

/** Every map × every time of day it has, in MAPS order. */
export function mapVariants(): MapVariant[] {
  return MAPS.flatMap(({ id, def }) =>
    timesOf(def).map((time) => ({
      id: `${id}-${time}`,
      map: id,
      time,
      name: def.name,
      blurb: BLURB[id]?.[time] ?? '',
      thumb: `/maps/thumbs/${id}-${time}.jpg`,
      art: `/maps/art/${id}-${time}.webp`,
      size: def.size,
    })),
  );
}

const STORE_KEY = 'blockops.mapPick';

/**
 * The card grid in the create-room / practice window. Remembers the last pick in this browser.
 * `onPick` fires on every change; a double-click also fires `onConfirm` (start right away).
 */
export class MapPicker {
  readonly variants = mapVariants();
  private current: MapVariant;
  private cards = new Map<string, HTMLButtonElement>();

  constructor(
    grid: HTMLElement,
    private readonly onPick: (v: MapVariant) => void = () => {},
    onConfirm: (v: MapVariant) => void = () => {},
  ) {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(STORE_KEY);
    } catch {
      /* storage blocked: start on the first map */
    }
    this.current = this.variants.find((v) => v.id === saved) ?? this.variants[0]!;
    for (const v of this.variants) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `map-card t-${v.time}`;
      card.setAttribute('role', 'option');
      card.innerHTML = `<span class="mc-img"><img alt="" /></span><span class="mc-info"><b></b><small></small></span><span class="mc-time" title="${v.time === 'day' ? 'Day' : 'Night'}">${pickIcons(v)}</span>`;
      const img = card.querySelector('img')!;
      img.src = v.thumb;
      img.addEventListener('error', () => card.classList.add('no-img'), { once: true });
      card.querySelector('b')!.textContent = v.name;
      card.querySelector('small')!.textContent = v.blurb;
      card.addEventListener('click', () => this.set(v));
      card.addEventListener('dblclick', () => onConfirm(v));
      grid.append(card);
      this.cards.set(v.id, card);
    }
    this.set(this.current);
  }

  get pick(): MapVariant {
    return this.current;
  }

  private set(v: MapVariant) {
    this.current = v;
    for (const [id, card] of this.cards) {
      card.classList.toggle('on', id === v.id);
      card.setAttribute('aria-selected', String(id === v.id));
    }
    try {
      localStorage.setItem(STORE_KEY, v.id);
    } catch {
      /* not remembered: fine */
    }
    this.onPick(v);
  }
}
