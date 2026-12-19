import { readFileSync } from 'node:fs';
// Android web build (docs/android-port.md B7): its own entry in mobile/, output in dist-mobile/ for Capacitor.
// The desktop's vite.config.ts (Electron renderer, chrome128 target) is untouched.
import { defineConfig, type Connect, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { PLACEHOLDER_ART } from '../shared/skinArt';

// Same host allow-lists as main/protocol.ts and the Android shell's SvMedia.kt.
const imgHostOk = (h: string) => h === 'valorant-api.com' || h.endsWith('.valorant-api.com') || h === 'blitz-cdn.blitz.gg';
const videoHostOk = (h: string) => h === 'valorant.dyn.riotcdn.net' || h === 'valorant-api.com' || h.endsWith('.valorant-api.com') || h === 'blitz-cdn-videos.blitz.gg';

function remoteOf(id: string, ok: (host: string) => boolean): URL | null {
  try {
    const u = new URL(Buffer.from(id, 'base64url').toString('utf8'));
    return u.protocol === 'https:' && ok(u.hostname) ? u : null;
  } catch {
    return null;
  }
}

/**
 * Dev and preview only: serves /_sv/img and /_sv/video like the Android shell does, so the phone UI also runs in
 * a desktop browser (vite --config config/vite.mobile.config.ts). Not part of the app: the APK has the native version.
 */
function svMediaDev(): Plugin {
  const handle: Connect.NextHandleFunction = async (req, res, next) => {
    const m = /^\/_sv\/(img|video)\/([A-Za-z0-9_-]+)/.exec(req.url ?? '');
    if (!m) return next();
    const remote = remoteOf(m[2], m[1] === 'img' ? imgHostOk : videoHostOk);
    if (!remote) {
      res.statusCode = 403;
      return res.end('forbidden host');
    }
    try {
      if (m[1] === 'img') {
        const r = await fetch(remote);
        const bytes = Buffer.from(await r.arrayBuffer());
        const sha = createHash('sha256').update(bytes).digest('hex');
        // Riot's grey X placeholder answers 404 so <Img> moves on to the next picture (CLAUDE.md rule 10).
        if (r.status !== 200 || PLACEHOLDER_ART.some((p) => p.bytes === bytes.length && p.sha256 === sha)) {
          res.statusCode = 404;
          return res.end();
        }
        res.setHeader('Content-Type', r.headers.get('content-type') ?? 'image/png');
        res.setHeader('Cache-Control', 'max-age=31536000');
        return res.end(bytes);
      }
      const range = req.headers.range;
      const r = await fetch(remote, { headers: range ? { Range: range } : {} });
      res.statusCode = r.status;
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const v = r.headers.get(h);
        if (v) res.setHeader(h, v);
      }
      if (!r.body) return res.end();
      const body = Readable.fromWeb(r.body as never);
      req.on('close', () => body.destroy());
      body.pipe(res);
    } catch {
      res.statusCode = 502;
      res.end();
    }
  };
  return {
    name: 'sv-media-dev',
    configureServer: (server) => void server.middlewares.use(handle),
    configurePreviewServer: (server) => void server.middlewares.use(handle),
  };
}

// The browser build against the PC's mock server (`?mock=http://127.0.0.1:5199`, mobile/plugins/*.web.ts):
// same origin, so no CORS. A redirect comes back as 200 + x-sv-location, which the page can read (the
// sign-in and the cookie re-auth need the Location the native plugin would hand over).
const mockProxy: Record<string, ProxyOptions> = {
  '/mock': {
    target: `http://127.0.0.1:${process.env.SV_MOCK_PORT ?? '5199'}`,
    rewrite: (p) => p.replace(/^\/mock/, ''),
    configure: (proxy) => {
      proxy.on('proxyRes', (res) => {
        const loc = res.headers.location;
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && loc) {
          res.headers['x-sv-location'] = loc;
          res.headers['x-sv-status'] = String(res.statusCode);
          delete res.headers.location;
          res.statusCode = 200;
        }
      });
    },
  },
};

/** The APK's own versionName (android/version.properties), so the app reports the version Android shows. */
function apkVersion(): string {
  const props = readFileSync(resolve(__dirname, '../android/version.properties'), 'utf8');
  return /^versionName=(\d+\.\d+\.\d+)\s*$/m.exec(props)?.[1] ?? '0.0.0';
}

/**
 * The backend's Web Worker (mobile/worker.ts) has no Capacitor bridge: its '@capacitor/core' is a stand-in that
 * forwards plugin calls to the UI thread (mobile/worker/capacitor.ts). Only the worker bundle gets it.
 */
function workerCapacitor(): Plugin {
  return {
    name: 'sv-worker-capacitor',
    enforce: 'pre',
    resolveId: (id) => (id === '@capacitor/core' ? resolve(__dirname, '../mobile/worker/capacitor.ts') : null),
  };
}

export default defineConfig({
  worker: { format: 'es', plugins: () => [workerCapacitor()] },
  root: resolve(__dirname, '../mobile'),
  define: { __APP_VERSION__: JSON.stringify(apkVersion()) },
  base: './',
  plugins: [react(), svMediaDev()],
  // The folder to find postcss.config.cjs in: same Tailwind config as desktop.
  css: { postcss: __dirname },
  server: { fs: { allow: [resolve(__dirname, '..')] }, proxy: mockProxy },
  // The production build in a desktop browser (the page's CSP blocks dev-mode style tags), same mock proxy.
  preview: { proxy: mockProxy },
  build: {
    outDir: resolve(__dirname, '../dist-mobile'),
    emptyOutDir: true,
    // Android System WebView updates through the Play Store; 111 has View Transitions (the tile -> sheet morph).
    // The baseline gets settled in P2 from the devices in use (B7).
    target: 'chrome111',
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
});
