import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'fs';
import path from 'path';
import { VitePWA } from 'vite-plugin-pwa';
import { handleProxy } from './server/proxyCore';
import { handleAcp } from './server/acpBridge';

/** Serves /api/proxy from the local dev/preview server (start.bat). Local targets are allowed here. */
function studioProxy(): Plugin {
  const mw: Connect.NextHandleFunction = async (req, res, next) => {
    if (!req.url?.startsWith('/api/proxy')) return next();
    try {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = Buffer.concat(chunks);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v)) headers.set(k, v.join(', '));
      }
      const method = req.method ?? 'GET';
      const request = new Request(`http://localhost${req.url}`, {
        method,
        headers,
        body: body.length && !['GET', 'HEAD'].includes(method) ? body : undefined,
      });
      const r = await handleProxy(request, { allowPrivate: true });
      res.statusCode = r.status;
      r.headers.forEach((v, k) => res.setHeader(k, v));
      if (r.body) {
        const reader = r.body.getReader();
        req.on('close', () => reader.cancel().catch(() => {}));
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
      }
      res.end();
    } catch (e) {
      if (!res.headersSent) res.statusCode = 502;
      res.end(`Proxy error: ${(e as Error).message}`);
    }
  };
  return {
    name: 'studio-proxy',
    configureServer: (s) => void s.middlewares.use(mw),
    configurePreviewServer: (s) => void s.middlewares.use(mw),
  };
}

/** Serves /api/acp/* from the local server (start.bat): runs ACP agents (Gemini CLI, Mistral Vibe, …) for chat. */
function studioAcp(): Plugin {
  const mw: Connect.NextHandleFunction = (req, res, next) => {
    if (!req.url?.includes('/api/acp/')) return next();
    handleAcp(req, res)
      .then((handled) => {
        if (!handled) next();
      })
      .catch((e) => {
        if (!res.headersSent) res.statusCode = 500;
        res.end(`ACP bridge error: ${(e as Error).message}`);
      });
  };
  return {
    name: 'studio-acp',
    configureServer: (s) => void s.middlewares.use(mw),
    configurePreviewServer: (s) => void s.middlewares.use(mw),
  };
}

/**
 * Addon builds only (npm run build:addon / dev:addon, mode "addon"): serves
 * addon/manifest.json at /manifest.json on the dev server and emits it (plus
 * the icon) into the build, so Mezzanine's Developer mode can fetch
 * <url>/manifest.json and the packed addon carries it. Also strips the Google
 * Fonts links from index.html: the addon CSP allows no remote styles, so the
 * fonts are bundled locally instead (src/addon/fonts.ts).
 */
/**
 * Static loading state injected into #root for addon builds only (the web
 * index.html keeps its watchdog). React's first render replaces it;
 * src/addon/loadingState.ts updates the text during the blob preload and
 * renders startup errors into the same root. Markup + inline styles only:
 * the addon CSP allows style attributes (style-src 'unsafe-inline') but no
 * inline scripts (script-src 'self').
 */
const ADDON_LOADING_HTML =
  '<div id="alembic-addon-loading" style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0B0B0D;font:14px system-ui,sans-serif">' +
  '<div style="display:flex;flex-direction:column;align-items:center;gap:12px">' +
  '<div style="width:26px;height:26px;border-radius:50%;border:3px solid #23232B;border-top-color:#D99B3E"></div>' +
  '<div id="alembic-addon-loading-text" style="color:#9C988D">Loading Alembic…</div>' +
  '</div></div>';

function addonManifestPlugin(): Plugin {
  const manifestPath = path.resolve(__dirname, 'addon/manifest.json');
  const read = () => fs.readFileSync(manifestPath);
  return {
    name: 'alembic-addon-manifest',
    configureServer(server) {
      server.middlewares.use('/manifest.json', (_req, res) => {
        res.setHeader('content-type', 'application/json');
        res.end(read());
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.json', source: read() });
      this.emitFile({
        type: 'asset',
        fileName: 'icon.png',
        source: fs.readFileSync(path.resolve(__dirname, 'addon/icon.png')),
      });
    },
    transformIndexHtml(html) {
      // Attributes can come in any order (Alembic's stylesheet link has rel=
      // before href=), so match the href anywhere in the tag.
      return (
        html
          .replace(/\s*<link[^>]*rel="preconnect"[^>]*>/g, '')
          .replace(/\s*<link[^>]*href="https:\/\/fonts\.(googleapis|gstatic)\.com[^>]*>/g, '')
          // The web build's 8 s startup watchdog talks about the browser cache
          // and service workers, which mean nothing inside Mezzanine, and the
          // addon preload (all image blobs) can legitimately take longer than
          // 8 s on a healthy start. Drop it and show the static loading state
          // instead; startup errors are rendered by src/addon/loadingState.ts.
          .replace(/\s*<script>\s*\/\/ Startup watchdog[\s\S]*?<\/script>/, '')
          .replace('<div id="root"></div>', `<div id="root">${ADDON_LOADING_HTML}</div>`)
      );
    },
  };
}

/**
 * Virtual-module ids are served to the browser as /@id/__x00__… URLs, and the browser
 * normalises any / and . segments in that URL — an id built from the raw source (e.g.
 * '\0stub-addon:../../addon/CardImageButton') collapsed to /addon/CardImageButton and the
 * dev server could no longer load it. So every stub gets a key derived from its source with
 * only [A-Za-z0-9_-] kept, plus a map from that key back to the stub code.
 */
function safeStubKey(source: string): string {
  return source.replace(/[^A-Za-z0-9_-]/g, '_');
}

/**
 * Web builds only: resolve addon-only modules to empty stubs. main.tsx imports
 * the addon startup dynamically behind IS_ADDON and schema.ts imports
 * fake-indexeddb statically, but Rollup keeps imports even in statically dead
 * branches — without these stubs the web build would emit the SDK, the mock
 * host and fake-indexeddb. runAgent.ts and Viewer.tsx likewise import the
 * addon card bridge / card button, which carry host code and card strings.
 * Addon builds resolve the real modules. Keys are the import specifiers exactly
 * as written in the importing file.
 */
function stubAddonModulesPlugin(): Plugin {
  const stubs: Record<string, string> = {
    'fake-indexeddb': 'export const indexedDB = undefined; export const IDBKeyRange = undefined;',
    './addon/startup': "export async function prepareAddonStartup() { return '/'; } export function renderAddonStartupError() {}",
    './addon/fonts': 'export function installAddonFonts() {}',
    // imported by src/agent/runAgent.ts
    '../addon/agentBridge':
      'export async function cardPromptLines() { return undefined; } export function cardTools() { return []; } export async function execCardTool() { return undefined; }',
    // imported by src/features/viewer/Viewer.tsx
    '../../addon/CardImageButton': 'export function CardImageButton() { return null; }',
  };
  const stubCodeByKey: Record<string, string> = {};
  for (const [source, code] of Object.entries(stubs)) {
    const key = safeStubKey(source);
    if (key in stubCodeByKey) throw new Error(`stub-addon: key collision on "${key}"`);
    stubCodeByKey[key] = code;
  }
  const stubId = (source: string) => `\0stub-addon:${safeStubKey(source)}`;
  return {
    name: 'stub-addon-modules',
    enforce: 'pre',
    resolveId(source) {
      if (source in stubs) return stubId(source);
      return null;
    },
    load(id) {
      if (id.startsWith('\0stub-addon:')) {
        return stubCodeByKey[id.slice('\0stub-addon:'.length)] ?? null;
      }
      return null;
    },
  };
}

/**
 * Addon builds only: stub the web-only modules that main.tsx still imports
 * statically (they are never rendered in addon mode). Without this the addon
 * build would fail on virtual:pwa-register (the PWA plugin is off) and would
 * emit the Vercel analytics code.
 */
function stubWebOnlyModulesPlugin(): Plugin {
  const stubs: Record<string, string> = {
    'virtual:pwa-register/react':
      'export function useRegisterSW() { return { needRefresh: [false, () => {}], offlineReady: [false, () => {}], updateServiceWorker: () => Promise.resolve() }; }',
    'virtual:pwa-register': 'export function registerSW() { return () => Promise.resolve(); }',
    '@vercel/analytics/react': 'export function Analytics() { return null; }',
    '@vercel/analytics': 'export function track() {}',
  };
  // Same URL-safety rule as stubAddonModulesPlugin: the sources contain '/' (and ':',
  // '@'), which must not end up in the virtual id the browser requests.
  const stubCodeByKey: Record<string, string> = {};
  for (const [source, code] of Object.entries(stubs)) {
    const key = safeStubKey(source);
    if (key in stubCodeByKey) throw new Error(`stub-web-only: key collision on "${key}"`);
    stubCodeByKey[key] = code;
  }
  const stubId = (source: string) => `\0stub-web-only:${safeStubKey(source)}`;
  return {
    name: 'stub-web-only-modules',
    enforce: 'pre',
    resolveId(source) {
      if (source in stubs) return stubId(source);
      return null;
    },
    load(id) {
      if (id.startsWith('\0stub-web-only:')) {
        return stubCodeByKey[id.slice('\0stub-web-only:'.length)] ?? null;
      }
      return null;
    },
  };
}

export default defineConfig(({ mode }) => {
  // Addon build: npm run build:addon / dev:addon (mode "addon", see .env.addon).
  // The web build keeps every setting it had before.
  const isAddon = mode === 'addon' || process.env.VITE_MEZZANINE_ADDON === '1';
  return {
    // Serve from a sub-path when hosted inside another site, e.g. APP_BASE=/tools/alembic/ (default: site root).
    // Addon builds use relative paths: Mezzanine serves the files from a sub-path.
    base: isAddon ? './' : process.env.APP_BASE || '/',
    build: {
      outDir: isAddon ? 'dist-addon' : 'dist',
    },
    plugins: [
      react(),
      tailwindcss(),
      ...(isAddon
        ? [stubWebOnlyModulesPlugin(), addonManifestPlugin()]
        : [
            stubAddonModulesPlugin(),
            studioProxy(),
            studioAcp(),
            // Installable app + offline app shell. Only the app's own files are cached: provider calls and
            // /api/proxy always go to the network. Paths follow `base`, so sub-path hosting works too.
            VitePWA({
              registerType: 'prompt',
              injectRegister: false, // registered from React (src/components/Pwa.tsx) to show an update notice
              manifest: {
                id: 'alembic-generative-studio',
                name: 'Alembic Generative Studio',
                short_name: 'Alembic',
                description: 'Bring-your-own-key studio for AI image generation. Everything stays in your browser.',
                lang: 'en',
                display: 'standalone',
                theme_color: '#0B0B0D',
                background_color: '#0B0B0D',
                categories: ['graphics', 'productivity'],
                icons: [
                  { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
                  { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
                  { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
                ],
              },
              workbox: {
                globPatterns: ['**/*.{js,css,html,png,webp,svg,ico,woff2}'],
                navigateFallback: 'index.html',
                navigateFallbackDenylist: [/\/api\//],
                cleanupOutdatedCaches: true,
                maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
              },
              devOptions: { enabled: false },
            }),
          ]),
    ],
    server: isAddon
      ? {
          // Addon dev server (npm run dev:addon): plain Vite on 5192, CORS open —
          // Mezzanine's addon frames have origin "null", which only passes with
          // Access-Control-Allow-Origin: *.
          port: 5192,
          strictPort: true,
          cors: { origin: '*' },
        }
      : { port: 5178, host: 'localhost' },
    preview: isAddon ? { port: 5192, host: 'localhost' } : { port: 5178, host: 'localhost' },
  };
});
