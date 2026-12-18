/**
 * The addon build's static loading state and startup-error screen.
 *
 * vite.config.ts (addonManifestPlugin) injects a centred "Loading Alembic…"
 * mark into #root and removes the web build's startup watchdog; this module
 * updates that text while image blobs preload and renders a short error box
 * if prepareAddonStartup() throws — the frame must never stay blank. React's
 * first render replaces all of it. Inline styles are used because the addon
 * CSP allows style attributes (style-src 'unsafe-inline') but no inline
 * scripts (script-src 'self').
 */
import { getMz } from './host';

/** Update the loading text injected into #root (no-op once React has rendered). */
export function setAddonLoadingText(text: string): void {
  const el = document.getElementById('alembic-addon-loading-text');
  if (el) el.textContent = text;
}

/**
 * Replace #root with a short error box: the message plus a Close button that
 * calls mz.done() when the host connected (no host → no button; the message
 * still shows). Built with DOM APIs and textContent so the message cannot
 * inject markup.
 */
export function renderAddonStartupError(err: unknown): void {
  const root = document.getElementById('root');
  if (!root) return;
  const message = err instanceof Error ? err.message : String(err);
  root.textContent = '';

  const wrap = document.createElement('div');
  wrap.setAttribute(
    'style',
    'min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0B0B0D;padding:16px;font:14px system-ui,sans-serif',
  );

  const box = document.createElement('div');
  box.setAttribute(
    'style',
    'max-width:520px;width:100%;border:1px solid #23232B;border-radius:12px;padding:20px;background:#101014;color:#ECEAE4',
  );

  const title = document.createElement('h1');
  title.textContent = 'Alembic could not start';
  title.setAttribute('style', 'font-size:16px;margin:0 0 8px');

  const msg = document.createElement('pre');
  msg.textContent = message;
  msg.setAttribute(
    'style',
    'white-space:pre-wrap;color:#fca5a5;font-size:12px;background:#0B0B0D;padding:8px;border-radius:6px;max-height:160px;overflow:auto;margin:0 0 12px',
  );

  box.appendChild(title);
  box.appendChild(msg);

  const mz = getMz();
  if (mz) {
    const close = document.createElement('button');
    close.textContent = 'Close';
    close.setAttribute(
      'style',
      'background:#D99B3E;color:#1A1208;border:0;border-radius:8px;padding:6px 12px;cursor:pointer;font:inherit',
    );
    close.onclick = () => {
      void mz.done();
    };
    box.appendChild(close);
  }

  wrap.appendChild(box);
  root.appendChild(wrap);
}
