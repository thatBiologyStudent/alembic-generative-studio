/**
 * Addon startup (addon build only). Runs before the first render:
 * 1. connect to the Mezzanine host (or the mock, in a plain browser tab);
 * 2. install the locally bundled fonts (the CSP blocks Google Fonts);
 * 3. preload localStorage-shaped prefs, then all persisted rows and image
 *    blobs into the in-memory Dexie;
 * 4. register the write-through persistence hooks;
 * 5. build the in-memory connections from the host's text/image connections;
 * 6. resolve the launch route (card action → the card's project);
 * 7. start the background model-list fill-in for connections with no saved
 *    models (after the route, so it never delays the first render).
 *
 * Returns the initial route for the MemoryRouter. main.tsx imports this
 * module dynamically behind IS_ADDON; the web build stubs it out (see
 * vite.config.ts), so none of this chain — SDK included — reaches dist/.
 */
import { connect } from './sdk/mezzanine';
import { setHost } from './host';
import { installAddonFonts } from './fonts';
import { preloadLocalStorage } from './storageBridge';
import { flushAddonPersistence, preloadAddonPersistence, registerAddonPersistence } from './persistence';
import { loadAddonConnections, startBackgroundModelFetch } from './connections';
import { resolveLaunchEntry } from './actions';
import { setAddonLoadingText } from './loadingState';

// main.tsx imports this next to prepareAddonStartup to render startup errors
// into #root (the addon build has no watchdog; see loadingState.ts).
export { renderAddonStartupError } from './loadingState';

export async function prepareAddonStartup(): Promise<string> {
  const mz = await connect();
  setHost(mz);
  installAddonFonts();
  await preloadLocalStorage();
  // Blob preload progress → the static loading text in #root (throttled to
  // ~5 updates/s; the final update always lands).
  let lastProgressAt = 0;
  await preloadAddonPersistence((loaded, total) => {
    const now = Date.now();
    if (loaded < total && now - lastProgressAt < 200) return;
    lastProgressAt = now;
    setAddonLoadingText(`Loading images… ${loaded} / ${total}`);
  });
  registerAddonPersistence();
  const conns = await loadAddonConnections();

  // Persist on hide/unload too: the frame can be closed without Done.
  window.addEventListener('pagehide', () => void flushAddonPersistence());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushAddonPersistence();
  });

  const route = await resolveLaunchEntry();
  // Only now: the background model-list fetches must not compete with startup.
  startBackgroundModelFetch(conns);
  return route;
}
