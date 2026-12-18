/**
 * Addon bridge for lib/storage.ts (safeGet/safeSet).
 *
 * The addon frame is sandboxed with an opaque origin, so localStorage throws
 * there. safeGet is synchronous, so every key is preloaded into an in-memory
 * map at startup (before the first render); writes update the map immediately
 * and persist asynchronously through mz.storage under a `local:` prefix (the
 * persistence layer's own keys use p:/m:/s:/i:, so the two never collide).
 *
 * Limits (Mezzanine addon storage): 5 MB per value, 50 MB total per addon —
 * these keys are tiny UI preferences, far from the cap.
 */
import { getMz } from './host';

const PREFIX = 'local:';
const cache = new Map<string, string>();
/** In-flight host writes, so Done can wait for them before the frame unmounts. */
const pendingWrites = new Set<Promise<void>>();

function trackWrite(p: Promise<void>): void {
  pendingWrites.add(p);
  void p.finally(() => {
    pendingWrites.delete(p);
  });
}

/** Preload every `local:` key into the map. Call once, before the app renders. */
export async function preloadLocalStorage(): Promise<void> {
  const mz = getMz();
  if (!mz) return;
  try {
    const keys = await mz.storage.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith(PREFIX))
        .map(async (key) => {
          try {
            const value = await mz.storage.get(key);
            if (value !== null && value !== undefined) {
              cache.set(key.slice(PREFIX.length), typeof value === 'string' ? value : JSON.stringify(value));
            }
          } catch {
            // one unreadable key must not block the rest
          }
        })
    );
  } catch (err) {
    console.warn('Could not preload addon local storage', err);
  }
}

/** Sync read, localStorage shape. */
export function addonLocalGet(key: string): string | null {
  return cache.get(key) ?? null;
}

/** Write-through: the map updates now, the host persists in the background. */
export function addonLocalSet(key: string, value: string): void {
  cache.set(key, value);
  const mz = getMz();
  if (!mz) return;
  trackWrite(
    mz.storage.set(PREFIX + key, value).catch((err: unknown) => {
      console.warn('Addon local storage write failed for', key, err);
    })
  );
}

/**
 * Wait for all in-flight local-storage writes (capped at ~3 s). Called by
 * flushAddonPersistence before mz.done().
 */
export async function flushLocalStorage(): Promise<void> {
  const cap = new Promise<void>((resolve) => setTimeout(resolve, 3000));
  const drain = (async () => {
    while (pendingWrites.size > 0) {
      await Promise.allSettled([...pendingWrites]);
    }
  })();
  await Promise.race([drain, cap]);
}
