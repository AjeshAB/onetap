/**
 * Paints the HUD into a video frame. The HUD is part of the page, not of the game's canvas; but a page can be put inside an SVG
 * picture (`foreignObject`), and a picture can be drawn. So per frame: a copy of the HUD as it is, with everything it needs
 * inside it (a picture may load nothing), turned into an image. About 15 ms, sharp at any size.
 *
 * The HUD's transitions and animations run on the page's clock, and frames of an export take longer or shorter than a 60th of
 * a second. So they're held still and moved on by one frame at a time (`tick`).
 */
const NO_HUD = '#hud > :not(#scope):not(#reticle) { display: none !important; }';

export class HudPainter {
  private css = '';
  private readonly pictures = new Map<string, Promise<string>>();
  private born = new WeakMap<Animation, number>();
  private frame = 0;

  /** `hud` false: only what is part of looking: the scope, the sight's dot, a flashbang's white. */
  constructor(private readonly hud: boolean) {}

  async ready() {
    let css = '';
    for (const s of document.styleSheets) {
      try {
        for (const r of s.cssRules) if (!(r instanceof CSSFontFaceRule)) css += r.cssText + '\n';
      } catch { /* another site's (the fonts: below) */ }
    }
    this.css = `${await fonts()}\n${css}\nhtml, body { background: none !important; }\n*, *::before, *::after { animation: none !important; transition: none !important; }\n${this.hud ? '' : NO_HUD}`;
  }

  /** Can this browser do it at all? (Safari won't let a picture with a page in it be read back.) */
  static async works(): Promise<boolean> {
    try {
      const img = await picture('<b>x</b>', '', 8, 8), c = new OffscreenCanvas(8, 8).getContext('2d')!;
      c.drawImage(img, 0, 0);
      c.getImageData(0, 0, 1, 1);
      return true;
    } catch {
      return false;
    }
  }

  async paint(): Promise<HTMLImageElement> {
    const moving = this.tick();
    let html = '';
    for (const el of [document.getElementById('hud'), document.getElementById('flashwhite')]) if (el) html += this.copy(el, moving);
    // Pictures the page made itself (guns, heads): their bytes, instead of an address only this page knows
    const own = new Set(html.match(/blob:[^"'()&\s]+/g) ?? []);
    for (const url of own) html = html.replaceAll(url, await this.bytes(url));
    return picture(html, this.css, window.innerWidth, window.innerHeight);
  }

  /** Move every transition and animation of the HUD one frame on. Back: what they touch, element by element. */
  private tick(): Map<Element, Set<string>> {
    const out = new Map<Element, Set<string>>(), n = this.frame++, root = document.getElementById('hud');
    for (const a of document.getAnimations()) {
      const e = a.effect;
      if (!(e instanceof KeyframeEffect) || !e.target || !root?.contains(e.target)) continue;
      let from = this.born.get(a);
      if (from === undefined) {
        a.pause();
        this.born.set(a, (from = n));
      }
      const t = ((n - from) * 1000) / 60, end = Number(e.getComputedTiming().endTime);
      if (t >= end) a.finish();
      else a.currentTime = t;
      if (e.pseudoElement) continue;
      const props = out.get(e.target) ?? new Set<string>();
      for (const k of e.getKeyframes()) for (const p of Object.keys(k)) if (!['offset', 'computedOffset', 'easing', 'composite'].includes(p)) props.add(p.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()));
      out.set(e.target, props);
    }
    return out;
  }
  /** Let go: the HUD's animations are the page's again. */
  done() {
    for (const a of document.getAnimations()) if (this.born.has(a)) a.finish();
    this.born = new WeakMap();
  }

  private copy(el: HTMLElement, moving: Map<Element, Set<string>>): string {
    const c = el.cloneNode(true) as HTMLElement, was = [el, ...el.querySelectorAll('*')], now = [c, ...c.querySelectorAll('*')];
    was.forEach((e, i) => {
      const props = moving.get(e), to = now[i] as HTMLElement;
      if (props) {
        const s = getComputedStyle(e);
        for (const p of props) to.style.setProperty(p, s.getPropertyValue(p), 'important');
      }
      if (e instanceof HTMLCanvasElement && e.width && !e.closest('[hidden]')) {
        // (the minimap)
        const img = document.createElement('img');
        for (const { name, value } of to.attributes) img.setAttribute(name, value);
        const s = getComputedStyle(e);
        img.style.width = s.width;
        img.style.height = s.height;
        img.src = e.toDataURL();
        to.replaceWith(img);
      }
    });
    for (const h of c.querySelectorAll('[hidden]')) h.remove();
    return new XMLSerializer().serializeToString(c);
  }

  private bytes(url: string): Promise<string> {
    let p = this.pictures.get(url);
    if (!p) this.pictures.set(url, (p = fetch(url).then((r) => r.blob()).then(dataUrl).catch(() => 'data:,')));
    return p;
  }
}

async function picture(html: string, css: string, w: number, h: number): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject width="100%" height="100%"><html xmlns="http://www.w3.org/1999/xhtml"><head><style><![CDATA[${css.replaceAll(']]>', '')}]]></style></head><body class="${document.body.className}">${html}</body></html></foreignObject></svg>`);
  await img.decode();
  return img;
}

const dataUrl = (b: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result as string);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(b);
});

/** The page's web fonts (the Latin part) with their bytes in them. Without a network: none, and the text is in the system's font. */
let fontCss: Promise<string> | null = null;
function fonts(): Promise<string> {
  return (fontCss ??= (async () => {
    let out = '';
    for (const l of document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet][href*="fonts.googleapis.com"]')) {
      const css = await (await fetch(l.href)).text();
      for (const [, name, face] of css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*(@font-face\s*\{[^}]*\})/g)) {
        const url = /url\((https:[^)]+)\)/.exec(face!)?.[1];
        if (name === 'latin' && url) out += face!.replace(url, await fetch(url).then((r) => r.blob()).then(dataUrl)) + '\n';
      }
    }
    return out;
  })().catch(() => {
    fontCss = null;
    return '';
  }));
}
