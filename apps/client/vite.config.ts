import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { defineConfig, type Plugin, type ProxyOptions } from 'vite';

// Two side-by-side setups (ports also in packages/shared/src/protocol.ts):
//  - playtest (`npm run playtest`, vite preview): page :5173 → game server :2567. Tunneled for friends.
//  - dev      (`npm run dev`):                    page :5174 → game server :2568.
// `/gs/*` → the game server, so a single public URL (one tunnel) serves both the page and the game
// server. The client uses this path when the page is opened on a default port (see serverUrl() in Net.ts).
const gsProxy = (port: number): Record<string, ProxyOptions> => ({
  '/gs': {
    target: `http://127.0.0.1:${port}`,
    ws: true,
    changeOrigin: true,
    rewrite: (p) => p.replace(/^\/gs/, '') || '/',
  },
});

// Hostnames friends reach us through (public tunnels). Extra ones: BLOCKOPS_HOSTS=a.com,b.com
const allowedHosts = [
  '.trycloudflare.com',
  '.ngrok-free.app',
  '.ngrok.app',
  '.ts.net',
  ...(process.env.BLOCKOPS_HOSTS?.split(',').map((h) => h.trim()).filter(Boolean) ?? []),
];

/**
 * The playtest server (`vite preview`), docs/design/LOADING.md:
 *  - Caching: built files under /assets/ have a content hash in their name, so browsers may keep them forever (a new
 *    build has new names). Everything else (index.html, /public files) is checked each visit (ETag).
 *  - Models: the preview server only compresses text, and .glb files shrink to about a quarter with gzip, so they're
 *    gzipped here (once per file, kept in memory).
 */
const previewServing: Plugin = {
  name: 'blockops-preview-serving',
  configurePreviewServer(server) {
    const outDir = resolve(server.config.root, server.config.build.outDir);
    const gz = new Map<string, { mtime: number; body: Buffer; etag: string }>();
    server.middlewares.use((req, res, next) => {
      const path = decodeURIComponent((req.url ?? '').split('?')[0]!);
      if (path.startsWith('/assets/')) {
        // The static handler sets its own no-cache after this: keep ours.
        const set = res.setHeader.bind(res);
        res.setHeader = (name: string, value: number | string | readonly string[]) =>
          name.toLowerCase() === 'cache-control' ? res : set(name, value);
        set('Cache-Control', 'public, max-age=31536000, immutable');
        return next();
      }
      if (!path.endsWith('.glb') || !/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) return next();
      const file = resolve(outDir, '.' + path);
      if (!file.startsWith(outDir) || !existsSync(file)) return next();
      const mtime = statSync(file).mtimeMs;
      let hit = gz.get(file);
      if (!hit || hit.mtime !== mtime) {
        const body = gzipSync(readFileSync(file), { level: 9 });
        hit = { mtime, body, etag: `W/"${body.length.toString(16)}-${Math.floor(mtime).toString(16)}"` };
        gz.set(file, hit);
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('ETag', hit.etag);
      res.setHeader('Vary', 'Accept-Encoding');
      if (req.headers['if-none-match'] === hit.etag) {
        res.statusCode = 304;
        return res.end();
      }
      res.setHeader('Content-Type', 'model/gltf-binary');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Length', hit.body.length);
      res.end(hit.body);
    });
  },
};

/**
 * Libraries in their own files: they rarely change, so after a game update returning players only download the
 * game's own code (~0.2 MB) instead of everything again (the physics engine alone is ~1.1 MB).
 */
function vendorChunk(id: string): string | undefined {
  if (!id.includes('node_modules')) return undefined;
  if (id.includes('@dimforge')) return 'rapier';
  if (id.includes('/three/')) return 'three'; // (module ids use forward slashes on Windows too)
  if (id.includes('colyseus') || id.includes('msgpackr')) return 'net';
  if (id.includes('mediabunny')) return 'video'; // (only fetched when somebody makes a clip of a replay)
  return 'vendor';
}

export default defineConfig({
  plugins: [previewServing],
  // Fixed ports on all interfaces so other machines on the LAN can join at http://<this-pc-ip>:<port>.
  server: { port: 5174, strictPort: true, host: true, proxy: gsProxy(2568), allowedHosts },
  preview: { port: 5173, strictPort: true, host: true, proxy: gsProxy(2567), allowedHosts },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 6000, rollupOptions: { output: { manualChunks: vendorChunk } } },
});
