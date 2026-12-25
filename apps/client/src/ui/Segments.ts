/**
 * Segmented bars (owner, 2026-12-14): no continuous bars anywhere, the classic row of blocks instead. A value lights
 * whole segments only.
 */

/** HTML for a bar of `n` blocks with `frac` (0..1) of them lit. `cls` styles the lit blocks. */
export function segBar(frac: number, n = 10, cls = ''): string {
  const lit = Math.round(Math.max(0, Math.min(1, frac)) * n);
  let h = `<span class="seg-bar${cls ? ' ' + cls : ''}" style="--n:${n}">`;
  for (let i = 0; i < n; i++) h += i < lit ? '<i class="on"></i>' : '<i></i>';
  return h + '</span>';
}

/** Ping as signal bars (4, rising) + the number. Bots: just "BOT". `ms` < 0: not known yet. */
export function pingCell(ms: number, bot = false): string {
  if (bot) return '<span class="ping bot">BOT</span>';
  if (ms < 0) return '<span class="ping">–</span>';
  const q = ms < 60 ? 4 : ms < 100 ? 3 : ms < 160 ? 2 : 1;
  let bars = '';
  for (let i = 1; i <= 4; i++) bars += `<i${i <= q ? ' class="on"' : ''}></i>`;
  return `<span class="ping q${q}"><span class="sig">${bars}</span><b>${Math.round(ms)}</b></span>`;
}

/**
 * Turns a native range input into a segmented slider: the input stays (events, keyboard, value) but is laid invisibly
 * over a row of blocks that light up to its value. Dragging / clicking anywhere on the row works as before.
 */
export function segSlider(input: HTMLInputElement, n = 20): () => void {
  const wrap = document.createElement('span');
  wrap.className = 'seg-slider';
  wrap.style.setProperty('--n', String(n));
  const blocks: HTMLElement[] = [];
  for (let i = 0; i < n; i++) {
    const b = document.createElement('i');
    blocks.push(b);
    wrap.append(b);
  }
  input.replaceWith(wrap);
  wrap.append(input);
  const sync = () => {
    const min = Number(input.min || 0), max = Number(input.max || 100);
    const f = (Number(input.value) - min) / (max - min || 1);
    // At least one block lit unless the value is at its very bottom (0 % volume shows empty).
    const lit = f <= 0 ? 0 : Math.max(1, Math.round(f * n));
    for (let i = 0; i < n; i++) {
      blocks[i]!.className = i < lit ? (i === lit - 1 ? 'on head' : 'on') : '';
    }
  };
  input.addEventListener('input', sync);
  sync();
  return sync;
}
