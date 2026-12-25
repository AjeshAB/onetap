import { teamCss } from './teamColors.ts';

/** Beyond this distance a tag collapses to its team-coloured arrow (aim at the player to see the name). */
export const TAG_FAR_DIST = 35;

interface Tag {
  el: HTMLDivElement;
  nm: HTMLSpanElement;
  alpha: number;
  // last written values (DOM is only touched on change)
  x: number;
  y: number;
  shown: boolean;
  far: boolean;
  enemy: boolean;
  team: number;
  name: string;
  opacity: string;
}

/**
 * Screen-space name tags (DOM, Valorant/CoD style): crisp at any distance, same size on screen.
 * Name + team-coloured underline + arrow; far players show only the arrow unless you aim at them.
 * Per frame: one transform + (rarely) a class/opacity write per visible tag; no layout reads.
 */
export class NameTags {
  /** Your team (set by RemotePlayers before identities): tag colours are relative to it. */
  myTeam = 0;
  private root = document.getElementById('nametags')!;
  private tags = new Map<number, Tag>();

  private get(id: number): Tag {
    let t = this.tags.get(id);
    if (!t) {
      const el = document.createElement('div');
      el.className = 'ntag';
      const nm = document.createElement('span');
      nm.className = 'nm';
      const chev = document.createElement('i');
      chev.className = 'chev';
      el.append(nm, chev);
      el.style.opacity = '0';
      this.root.append(el);
      t = { el, nm, alpha: 0, x: -1, y: -1, shown: true, far: false, enemy: false, team: -1, name: '', opacity: '0' };
      this.tags.set(id, t);
    }
    return t;
  }

  /** Name / team changed (roster). */
  setIdentity(id: number, name: string, team: number) {
    const t = this.get(id);
    if (t.name !== name) {
      t.name = name;
      t.nm.textContent = name;
    }
    const key = team * 2 + this.myTeam;
    if (t.team !== key) {
      t.team = key;
      t.el.style.setProperty('--tc', teamCss(team, this.myTeam)); // relative: mates off-white, enemies red
    }
  }

  /**
   * Place a tag for this frame. `x`/`y` in CSS px (anchor = bottom centre, above the head);
   * `onScreen` false hides it immediately; `target` 0/1 fades it (enemy lost from view).
   */
  update(id: number, dt: number, onScreen: boolean, x: number, y: number, target: number, far: boolean, enemy: boolean) {
    const t = this.get(id);
    t.alpha += (target - t.alpha) * Math.min(1, dt * 14);
    const shown = onScreen && t.alpha > 0.03;
    if (shown !== t.shown) {
      t.shown = shown;
      t.el.style.display = shown ? '' : 'none';
    }
    if (!shown) return;
    const op = t.alpha > 0.97 ? '1' : t.alpha.toFixed(2);
    if (op !== t.opacity) {
      t.opacity = op;
      t.el.style.opacity = op;
    }
    if (far !== t.far) {
      t.far = far;
      t.el.classList.toggle('far', far);
    }
    if (enemy !== t.enemy) {
      t.enemy = enemy;
      t.el.classList.toggle('enemy', enemy);
    }
    const rx = Math.round(x), ry = Math.round(y);
    if (rx !== t.x || ry !== t.y) {
      t.x = rx;
      t.y = ry;
      t.el.style.transform = `translate3d(${rx}px, ${ry}px, 0) translate(-50%, -100%)`;
    }
  }

  remove(id: number) {
    const t = this.tags.get(id);
    if (!t) return;
    t.el.remove();
    this.tags.delete(id);
  }

  clear() {
    for (const id of [...this.tags.keys()]) this.remove(id);
  }
}
