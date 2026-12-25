/**
 * One download per file for the whole page (docs/design/LOADING.md). Preloading (the loading tablet, the menu's idle
 * warm-up) and the code that uses a file share these promises, so a file fetched early is never fetched again, and a
 * file asked for while it's still on its way just waits for that same download.
 */

const bytes = new Map<string, Promise<ArrayBuffer | null>>();
const json = new Map<string, Promise<unknown>>();
const images = new Map<string, Promise<HTMLImageElement | null>>();

/** The file's bytes, or null if it's missing. Gzipped files (magic 1f 8b) come back unpacked. */
export function fetchBytes(url: string): Promise<ArrayBuffer | null> {
  let p = bytes.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => (b ? gunzipIfPacked(b) : null))
      .catch(() => {
        bytes.delete(url); // a network blip: let the next caller try again
        return null;
      });
    bytes.set(url, p);
  }
  return p;
}

/**
 * Bytes for a one-time consumer that takes them over (decodeAudioData detaches its buffer): the cached copy is
 * dropped once handed out, so decoded sounds don't also sit in memory as mp3s.
 */
export async function takeBytes(url: string): Promise<ArrayBuffer | null> {
  const b = await fetchBytes(url);
  bytes.delete(url);
  return b;
}

/** Parsed JSON, or null if it's missing. */
export function fetchJson<T>(url: string): Promise<T | null> {
  let p = json.get(url) as Promise<T | null> | undefined;
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
      .catch(() => {
        json.delete(url);
        return null;
      });
    json.set(url, p);
  }
  return p;
}

/**
 * A decoded image kept alive for the page's lifetime, so an <img> with the same URL paints at once (thumbnails,
 * mode art). Resolves null if it fails; never rejects.
 */
export function preloadImage(url: string): Promise<HTMLImageElement | null> {
  let p = images.get(url);
  if (!p) {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    p = img
      .decode()
      .then(() => img)
      .catch(() => null);
    images.set(url, p);
  }
  return p;
}

async function gunzipIfPacked(b: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(b, 0, Math.min(2, b.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b || typeof DecompressionStream === 'undefined') return b;
  return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
