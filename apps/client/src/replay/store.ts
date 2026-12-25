import { mapById, sanitizeName, timesOf, type TimeOfDay } from '@blockops/shared';
import type { Sink } from './Recorder.ts';
import { REPLAY_FORMAT, pack, unpack, type Mark, type ReplayMeta, type SkinList } from './format.ts';

/**
 * Where replays are kept: this browser's IndexedDB, compressed, the newest `KEEP` of them. They never go to a server. A
 * browser keeps such things per address and may throw them away when the disk is full, so a replay worth keeping can be
 * saved as a file, which opens on any computer. Nothing in here is specific to where the game is hosted; what a real
 * deployment adds (one address for good, share links) is in docs/design/REPLAYS.md.
 */
const DB = 'blockops.replays', META = 'meta', PARTS = 'parts';
/** Matches kept; the oldest goes when there's one more. (A long one of 16 players is about 2 MB.) */
export const KEEP = 20;
/** A recording nobody has added to for this long was left behind by a tab that closed: what there is of it can be watched. */
const LEFT_BEHIND = 60_000;
/** Which part the skins are: before chunk 0. */
const SKINS = -1;
const MAGIC = new TextEncoder().encode('BLOCKOPS REPLAY\n');
const MAX_FILE = 200e6, MAX_PART = 16e6;

type Row = ReplayMeta & { touched?: number };

let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore(META, { keyPath: 'id' });
      r.result.createObjectStore(PARTS); // [replay id, chunk number] → compressed bytes
    };
    r.onsuccess = () => {
      r.result.onclose = () => (opening = null);
      resolve(r.result);
    };
    r.onerror = () => reject(r.error);
  }).catch((e) => {
    opening = null; // (a private window, or storage switched off: asked again next time)
    throw e;
  }));
}

const done = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const finished = (t: IDBTransaction) => new Promise<void>((resolve, reject) => { t.oncomplete = () => resolve(); t.onerror = t.onabort = () => reject(t.error ?? new Error('storage')); });
const parts = (id: string) => IDBKeyRange.bound([id, -Infinity], [id, Infinity]);

async function squeeze(b: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([b as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function unsqueeze(b: Uint8Array): Promise<Uint8Array> {
  const r = new Blob([b as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const got: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done: end, value } = await r.read();
    if (end) break;
    n += value.length;
    if (n > MAX_PART) throw new Error('This replay file is broken.'); // (a file may come from anywhere)
    got.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const g of got) { out.set(g, at); at += g.length; }
  return out;
}

export interface Loaded {
  meta: ReplayMeta;
  /** Unpacked, in order: `readChunk` them. */
  chunks: Uint8Array[];
  skins: SkinList;
}

class ReplayStore implements Sink {
  /** Something in the list changed. */
  onChange: () => void = () => {};
  /** Writes wait for each other: a chunk is never stored before the one it follows. */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly bytes = new Map<string, number>();
  private asked = false;

  private then(job: () => Promise<void>) {
    this.queue = this.queue.then(job).catch((e) => console.warn('[replay] could not be stored', e));
  }

  // ---------------------------------------------------------------- while recording

  chunk(meta: ReplayMeta, i: number, bytes: Uint8Array, skins: SkinList) {
    const now = { ...meta, marks: [...meta.marks] };
    this.then(async () => {
      if (!this.asked) {
        this.asked = true;
        void navigator.storage?.persist?.().catch(() => {}); // please don't clear these when the disk fills up
      }
      const b = await squeeze(bytes), s = i === 0 || !now.live ? await squeeze(pack(skins)) : null;
      const total = (this.bytes.get(now.id) ?? 0) + b.length;
      this.bytes.set(now.id, total);
      const t = (await open()).transaction([META, PARTS], 'readwrite');
      t.objectStore(PARTS).put(b, [now.id, i]);
      if (s) t.objectStore(PARTS).put(s, [now.id, SKINS]);
      t.objectStore(META).put({ ...now, bytes: total, touched: Date.now() } satisfies Row);
      await finished(t);
    });
  }

  close(meta: ReplayMeta, keep: boolean) {
    const now = { ...meta, marks: [...meta.marks], live: false };
    this.then(async () => {
      const bytes = this.bytes.get(now.id) ?? 0;
      this.bytes.delete(now.id);
      if (!keep) return this.drop(now.id);
      const t = (await open()).transaction(META, 'readwrite');
      t.objectStore(META).put({ ...now, bytes, touched: Date.now() } satisfies Row);
      await finished(t);
      const old = (await this.all()).slice(KEEP);
      for (const m of old) await this.drop(m.id);
      this.onChange();
    });
  }

  // ---------------------------------------------------------------- the list

  private async all(): Promise<ReplayMeta[]> {
    const rows = (await done((await open()).transaction(META).objectStore(META).getAll())) as Row[];
    return rows
      .filter((m) => m.format === REPLAY_FORMAT) // (older ones: other modes and maps, which are gone)
      .map(({ touched = 0, ...m }) => ({ ...m, live: m.live && Date.now() - touched < LEFT_BEHIND }))
      .sort((a, b) => b.at - a.at);
  }

  /** The newest first. Empty where the browser has no storage for us. */
  async list(): Promise<ReplayMeta[]> {
    await this.queue;
    return this.all().catch(() => []);
  }

  private async drop(id: string) {
    const t = (await open()).transaction([META, PARTS], 'readwrite');
    t.objectStore(META).delete(id);
    t.objectStore(PARTS).delete(parts(id));
    await finished(t);
  }

  async remove(id: string) {
    await this.drop(id);
    this.onChange();
  }

  private async raw(id: string): Promise<{ meta: ReplayMeta; chunks: Uint8Array[]; skins: Uint8Array | null }> {
    const t = (await open()).transaction([META, PARTS]), store = t.objectStore(PARTS);
    const [row, all, keys] = await Promise.all([done(t.objectStore(META).get(id)) as Promise<Row | undefined>, done(store.getAll(parts(id))) as Promise<Uint8Array[]>, done(store.getAllKeys(parts(id))) as Promise<[string, number][]>]);
    if (!row) throw new Error('This replay is gone.');
    const { touched: _, ...meta } = row;
    const at = keys.findIndex((k) => k[1] === SKINS), skins = at < 0 ? null : all.splice(at, 1)[0]!;
    return { meta, chunks: all, skins };
  }

  async load(id: string, progress?: (f: number) => void): Promise<Loaded> {
    const { meta, chunks, skins } = await this.raw(id);
    const out: Uint8Array[] = [];
    for (const [i, c] of chunks.entries()) {
      out.push(await unsqueeze(c));
      progress?.((i + 1) / chunks.length);
    }
    if (!out.length) throw new Error('There is nothing in this replay.');
    return { meta, chunks: out, skins: skins ? (unpack(await unsqueeze(skins)) as SkinList) : [] };
  }

  // ---------------------------------------------------------------- files

  async toFile(id: string): Promise<{ name: string; blob: Blob }> {
    const { meta, chunks, skins } = await this.raw(id);
    const day = new Date(meta.at), two = (n: number) => String(n).padStart(2, '0');
    const name = `One Tap ${mapById(meta.map).def.name} ${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())} ${two(day.getHours())}.${two(day.getMinutes())}.replay`;
    return { name, blob: new Blob([MAGIC, pack({ v: 1, meta, skins, chunks }) as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }) };
  }

  /** Puts a replay file in the list. Back: its id. */
  async fromFile(file: Blob): Promise<string> {
    if (file.size > MAX_FILE) throw new Error("This file is too big to be a replay.");
    const b = new Uint8Array(await file.arrayBuffer());
    if (b.length < MAGIC.length || MAGIC.some((v, i) => b[i] !== v)) throw new Error("This isn't a One Tap replay.");
    let f: { meta?: unknown; skins?: unknown; chunks?: unknown };
    try {
      f = unpack(b.subarray(MAGIC.length)) as typeof f;
    } catch {
      throw new Error('This replay file is broken.');
    }
    const chunks = Array.isArray(f.chunks) ? f.chunks.filter((c): c is Uint8Array => c instanceof Uint8Array) : [];
    const meta = cleanMeta(f.meta, chunks);
    if (!meta) throw new Error('This replay file is broken.');
    if (meta.format < REPLAY_FORMAT) throw new Error('This replay was made with an older version of the game.');
    if (meta.format > REPLAY_FORMAT) throw new Error('This replay was made with a newer version of the game.');
    const t = (await open()).transaction([META, PARTS], 'readwrite');
    t.objectStore(PARTS).delete(parts(meta.id));
    chunks.forEach((c, i) => t.objectStore(PARTS).put(new Uint8Array(c), [meta.id, i]));
    if (f.skins instanceof Uint8Array) t.objectStore(PARTS).put(new Uint8Array(f.skins), [meta.id, SKINS]);
    t.objectStore(META).put(meta);
    await finished(t);
    this.onChange();
    return meta.id;
  }
}

/** The description in a file, taken apart and put together again: numbers are numbers, names are what the server would have let through. */
function cleanMeta(raw: unknown, chunks: Uint8Array[]): ReplayMeta | null {
  const m = raw as ReplayMeta;
  if (!m || typeof m !== 'object' || !chunks.length) return null;
  const num = (v: unknown, or = 0) => (Number.isFinite(v) ? (v as number) : or), int = (v: unknown) => Math.max(0, Math.floor(num(v)));
  const entry = mapById(m.map);
  if (entry.id !== m.map) return null; // (a map this version of the game doesn't have)
  const marks = (Array.isArray(m.marks) ? m.marks : []).slice(0, 2000).filter((k) => k && ['kill', 'death', 'assist'].includes(k.kind)).map((k): Mark => ({
    t: int(k.t), kind: k.kind, weapon: String(k.weapon ?? '').replace(/[^\w-]/g, '').slice(0, 24), who: k.who ? sanitizeName(k.who) : '',
    ...(k.head ? { head: true } : {}), ...(k.multi ? { multi: int(k.multi) } : {}), ...(k.streak ? { streak: int(k.streak) } : {}),
  }));
  const time = String(m.time) as TimeOfDay;
  return {
    id: /^[\w-]{6,40}$/.test(m.id) ? m.id : crypto.randomUUID(),
    format: int(m.format), mapVersion: String(m.mapVersion ?? '').slice(0, 60), game: String(m.game ?? '').replace(/[^\w.-]/g, '').slice(0, 20), at: num(m.at, Date.now()),
    map: m.map, time: timesOf(entry.def).includes(time) ? time : timesOf(entry.def)[0]!,
    name: sanitizeName(m.name), myId: int(m.myId), roomName: sanitizeName(m.roomName, 'Match'),
    ticks: int(m.ticks), chunks: chunks.length, bytes: chunks.reduce((n, c) => n + c.length, 0), marks, kills: int(m.kills), deaths: int(m.deaths), assists: int(m.assists),
    result: m.result ? { won: !!m.result.won, draw: !!m.result.draw } : null,
    opens: Math.min(num(m.opens), Date.now() + 3600_000),
  };
}

export const replayStore = new ReplayStore();
