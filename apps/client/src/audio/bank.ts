import { takeBytes } from '../assets/Cache.ts';

/** Many short sounds in one file. `shift`: how much later everything is in this browser's copy than the list says (mp3 decoders differ). */
export interface Bank { buf: AudioBuffer; shift: number }

/** Every bank has a click at 0.1 s: where it ended up gives the shift. Null if it can't be had. */
export async function loadBank(ctx: AudioContext, url: string): Promise<Bank | null> {
  try {
    const bytes = await takeBytes(url);
    if (!bytes) return null;
    const buf = await ctx.decodeAudioData(bytes), d = buf.getChannelData(0), n = Math.floor(0.2 * buf.sampleRate);
    let at = 0;
    for (let i = 1; i < n; i++) if (Math.abs(d[i]!) > Math.abs(d[at]!)) at = i;
    return { buf, shift: at / buf.sampleRate - 0.1 };
  } catch {
    return null;
  }
}
