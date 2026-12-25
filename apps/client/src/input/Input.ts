import { ACTIONS, defaultBinds, isShortcut, type Action, type Binds } from './keybinds.ts';

/**
 * Keyboard + mouse input with pointer lock.
 * Uses `KeyboardEvent.code` so bindings are layout independent (WASD stays WASD on AZERTY).
 * The game asks by action (`held`, `tapped`; keybinds.ts); `down` and `consumePressed` are for the fixed keys.
 * Mouse deltas are accumulated between frames and consumed by the camera every render frame.
 */
export class Input {
  /** What's held: key codes and `Mouse0`..`Mouse4`. */
  readonly keys = new Set<string>();
  /** Keys pressed since last `consumePressed()` — for edge-triggered actions. */
  private pressed = new Set<string>();
  /** Accumulated wheel steps (+1 = scrolled down) since last consumeWheel(). */
  private wheel = 0;
  mouseDX = 0;
  mouseDY = 0;
  /** The fire and aim (hold) actions, kept up to date with `keys`. */
  fire = false;
  ads = false;
  private binds: Binds = defaultBinds();
  /** Every key in `binds`. */
  private bound = new Set<string>();
  locked = false;
  onLockChange: (locked: boolean) => void = () => {};

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.setBinds(this.binds);
    window.addEventListener('keydown', (e) => {
      if (this.typing) return;
      if (!this.locked && (!this.keysOnly() || isShortcut(e, false))) return; // (a spectator's browser shortcuts are the browser's)
      if (['Space', 'Tab', 'KeyR', 'F3', 'ArrowLeft', 'ArrowRight'].includes(e.code) || e.ctrlKey || (this.bound.has(e.code) && !e.metaKey)) e.preventDefault();
      if (e.key === '/' || e.key === "'") e.preventDefault(); // (Firefox's quick find)
      // AltGr on Windows is a left Ctrl nobody pressed, then the right Alt; held down, the pair repeats.
      if (e.code === 'ControlLeft' && e.repeat && this.keys.has('AltRight')) return;
      if (e.code === 'AltRight' && e.key === 'AltGraph') {
        this.pressed.delete('ControlLeft');
        this.keys.delete('ControlLeft');
      }
      this.press(e.code);
    });
    window.addEventListener('keyup', (e) => this.release(e.code));
    window.addEventListener('blur', () => this.reset());

    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    document.addEventListener('mousedown', (e) => {
      this.keepPage(e);
      if (!this.locked && !this.keysOnly()) return;
      if (!this.typing) this.press(`Mouse${e.button}`);
    });
    document.addEventListener('mouseup', (e) => {
      this.keepPage(e);
      this.release(`Mouse${e.button}`);
    });
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener(
      'wheel',
      (e) => {
        if (this.locked && e.deltaY !== 0) this.wheel += Math.sign(e.deltaY);
      },
      { passive: true },
    );

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) this.reset();
      // Going fullscreen can drop the pointer lock for a moment; it is taken back once the switch is done
      // (see goFullscreen), so don't flash the pause menu for it.
      if (!this.locked && this.fsSwitching) return;
      this.onLockChange(this.locked);
    });
  }

  /** Keys count without the mouse being taken: a spectator's (main.ts sets it). */
  keysOnly: () => boolean = () => false;

  /** Chat box open: game keys are ignored (and let go) until it closes. */
  typing = false;
  setTyping(v: boolean) {
    this.typing = v;
    this.keys.clear();
    this.pressed.clear();
    this.syncButtons();
  }

  /** True while a fullscreen switch we started is in flight. */
  private fsSwitching = false;

  /**
   * Request pointer lock with raw (unaccelerated) mouse input where supported (Chrome/Edge), then go fullscreen and
   * take the keyboard (see goFullscreen).
   *
   * Order matters: Chrome only grants pointer lock straight after a click, and requestFullscreen() uses that click up.
   * So the pointer lock is requested first, synchronously, and fullscreen follows without being awaited.
   */
  async lock(): Promise<void> {
    const locking = this.requestLock();
    if (!this.skipFullscreen()) this.goFullscreen();
    await locking;
  }

  /**
   * True while fullscreen isn't needed (owner, 2026-12-19: watchers aren't forced into it). Fullscreen is only there
   * for Keyboard Lock (Ctrl+W while crouch-walking); someone watching never crouches, so a click just takes the mouse.
   * They can still go fullscreen themselves (F11). main.ts sets it.
   */
  skipFullscreen: () => boolean = () => false;

  private async requestLock(): Promise<void> {
    try {
      // `unadjustedMovement` disables OS mouse acceleration — important for consistent aim.
      await (this.canvas.requestPointerLock as (o?: object) => Promise<void>)({ unadjustedMovement: true });
    } catch {
      try {
        await this.canvas.requestPointerLock();
      } catch {
        /* user dismissed or browser refused */
      }
    }
  }

  /**
   * Fullscreen + Keyboard Lock (Chrome/Edge). Browsers keep Ctrl+W / Ctrl+T / Ctrl+N for themselves and ignore
   * preventDefault, so crouch-walking (Ctrl+W) closed the tab; Keyboard Lock is the only way a page receives those,
   * and it only works in element fullscreen. Escape is NOT locked: it still frees the mouse (and leaves fullscreen).
   * Firefox / Safari have no Keyboard Lock: they stay windowed, and the leave-page prompt (main.ts) is the fallback.
   */
  /**
   * Fullscreen is worth asking for (Keyboard Lock exists: Chrome / Edge) and we aren't in it. The pause menu's first
   * button is then FULLSCREEN, not RESUME (owner, 2026-12-18): going fullscreen drops the pointer lock, so one button
   * doing both often needed a second click to actually resume.
   */
  get wantsFullscreen(): boolean {
    const kb = (navigator as Navigator & { keyboard?: { lock?: unknown } }).keyboard;
    return !!kb?.lock && !document.fullscreenElement && !this.skipFullscreen();
  }

  /** Fullscreen only (the pause menu's FULLSCREEN button): the mouse stays free; RESUME takes it after. */
  fullscreen(): void {
    this.goFullscreen(false);
  }

  private goFullscreen(relock = true) {
    const kb = (navigator as Navigator & { keyboard?: { lock?: (codes?: string[]) => Promise<void> } }).keyboard;
    if (!kb?.lock) return;
    const keys = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'KeyT', 'KeyN', 'KeyF', 'KeyG', 'KeyB', 'KeyC',
      'KeyZ', 'KeyX', 'KeyV', 'Space', 'Tab', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9',
      ...[...this.bound].filter((c) => !c.startsWith('Mouse'))];
    if (document.fullscreenElement) {
      kb.lock(keys).catch(() => {});
      return;
    }
    this.fsSwitching = true;
    document.documentElement
      .requestFullscreen({ navigationUI: 'hide' })
      .then(() => kb.lock!(keys))
      .catch(() => {}) // refused: play windowed, nothing else changes
      .finally(() => {
        this.fsSwitching = false;
        if (this.locked || !relock) return;
        // The switch dropped the lock: take it back (allowed without a click once fullscreen). If the browser
        // says no, fall back to the normal unlocked state, i.e. the pause menu, where one click resumes.
        void this.requestLock().then(() => {
          if (!this.locked) this.onLockChange(false);
        });
      });
  }

  /** The player's keys. Lets go of everything held. */
  setBinds(b: Binds): void {
    this.binds = b;
    this.bound = new Set(ACTIONS.flatMap((a) => b[a.id]).filter((c) => c !== ''));
    this.reset();
  }

  /** Is this action's key down? */
  held(a: Action): boolean {
    const k = this.binds[a];
    return this.keys.has(k[0]) || this.keys.has(k[1]);
  }

  /** Was this action's key pressed since the last time you asked? */
  tapped(a: Action): boolean {
    const k = this.binds[a], one = this.pressed.delete(k[0]), two = this.pressed.delete(k[1]);
    return one || two;
  }

  /** The side buttons are the browser's back and forward: not in a game, and not when one is your key (it may just have freed the mouse). */
  private keepPage(e: MouseEvent) {
    if (e.button > 2 && (this.locked || this.bound.has(`Mouse${e.button}`))) e.preventDefault();
  }

  private press(code: string) {
    if (!code) return; // (a key the browser has no name for; '' is an empty slot)
    if (!this.keys.has(code)) this.pressed.add(code);
    this.keys.add(code);
    this.syncButtons();
  }

  private release(code: string) {
    this.keys.delete(code);
    this.syncButtons();
  }

  private syncButtons() {
    this.fire = this.held('fire');
    this.ads = this.held('aim');
  }

  down(code: string): boolean {
    return this.keys.has(code);
  }

  consumePressed(code: string): boolean {
    return this.pressed.delete(code);
  }

  clearPressed(): void {
    this.pressed.clear();
  }

  consumeWheel(): number {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }

  consumeMouse(): [number, number] {
    const d: [number, number] = [this.mouseDX, this.mouseDY];
    this.mouseDX = 0;
    this.mouseDY = 0;
    return d;
  }

  private reset() {
    this.keys.clear();
    this.pressed.clear();
    this.fire = false;
    this.ads = false;
    this.mouseDX = 0;
    this.mouseDY = 0;
  }
}
