/**
 * Addon persistence: Dexie (on fake-indexeddb, in-memory) write-through to
 * Mezzanine's addon storage.
 *
 * The addon frame has no IndexedDB, so src/db/schema.ts runs Dexie on
 * fake-indexeddb in addon mode and this module mirrors every change to the
 * host:
 * - projects / messages / settings / image metadata  → mz.storage keys
 *   `p:<id>`, `m:<id>`, `s:<key>`, `i:<id>` (image metadata without blob/thumb,
 *   so no value nears the 5 MB cap);
 * - image blobs and thumbnails                        → mz.blobs keys
 *   `img/<id>` and `thumb/<id>` (50 MB per blob, 2 GB per addon).
 *
 * Writes are debounced per key (~400 ms) and read the row back from Dexie when
 * they run, so they always persist the post-transaction state; streaming
 * message updates coalesce into one write per key. Deletes remove the keys and
 * blobs. The connections table is never persisted (see connections.ts).
 *
 * Loading (initAddonPersistence) runs before the first render: all rows come
 * from mz.storage, image blobs from mz.blobs. flushAddonPersistence() fires
 * every pending write and waits for in-flight ones (capped at 3 s) — call it
 * before mz.done() and on pagehide/visibilitychange.
 */
import { db } from '../db/schema';
import { getMz } from './host';
import { blobToDataUrl, dataUrlToBlob } from './blobUrl';
import { flushLocalStorage } from './storageBridge';

const DEBOUNCE_MS = 400;
/** mz.storage holds 50 MB per addon; warn once past this (blobs don't count). */
const STORAGE_WARN_BYTES = 45 * 1024 * 1024;

const keyOf = {
  project: (id: string) => `p:${id}`,
  message: (id: string) => `m:${id}`,
  setting: (key: string) => `s:${key}`,
  image: (id: string) => `i:${id}`,
};
const blobKeyOf = {
  image: (id: string) => `img/${id}`,
  thumb: (id: string) => `thumb/${id}`,
};

interface Scheduled {
  handle: ReturnType<typeof setTimeout>;
  run: () => Promise<void>;
}
const timers = new Map<string, Scheduled>();
/** In-flight host writes (never reject: failures are logged). */
const pending = new Set<Promise<void>>();

function track(p: Promise<void>): void {
  const safe = p.catch((err: unknown) => {
    console.warn('Addon persistence write failed', err);
  });
  pending.add(safe);
  void safe.finally(() => {
    pending.delete(safe);
  });
}

function schedule(key: string, run: () => Promise<void>): void {
  const existing = timers.get(key);
  if (existing) clearTimeout(existing.handle);
  timers.set(key, {
    handle: setTimeout(() => {
      timers.delete(key);
      track(run());
    }, DEBOUNCE_MS),
    run,
  });
}

// ---- estimated mz.storage usage (for the near-cap toast) ----

const keySizes = new Map<string, number>();
let estimatedBytes = 0;
let warnedFull = false;

function sizeOf(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

function noteSize(key: string, value: unknown): void {
  const size = sizeOf(value);
  estimatedBytes += size - (keySizes.get(key) ?? 0);
  if (value === undefined || value === null) keySizes.delete(key);
  else keySizes.set(key, size);
  if (!warnedFull && estimatedBytes > STORAGE_WARN_BYTES) {
    warnedFull = true;
    const mz = getMz();
    void mz?.ui.toast({
      type: 'warning',
      title: 'Addon storage is nearly full',
      description: 'Project and chat data is approaching Mezzanine’s 50 MB addon storage limit. Image files are stored separately and are not affected.',
    }).catch(() => undefined);
  }
}

// ---- per-table persist functions (read current state, write or remove) ----

async function persistProject(id: string): Promise<void> {
  const mz = getMz();
  if (!mz) return;
  const key = keyOf.project(id);
  const row = await db.projects.get(id);
  if (row) {
    noteSize(key, row);
    await mz.storage.set(key, row);
  } else {
    noteSize(key, null);
    await mz.storage.remove(key);
  }
}

async function persistMessage(id: string): Promise<void> {
  const mz = getMz();
  if (!mz) return;
  const key = keyOf.message(id);
  const row = await db.messages.get(id);
  if (row) {
    noteSize(key, row);
    await mz.storage.set(key, row);
  } else {
    noteSize(key, null);
    await mz.storage.remove(key);
  }
}

async function persistSetting(key: string): Promise<void> {
  const mz = getMz();
  if (!mz) return;
  const storageKey = keyOf.setting(key);
  const row = await db.settings.get(key);
  if (row) {
    noteSize(storageKey, row);
    await mz.storage.set(storageKey, row);
  } else {
    noteSize(storageKey, null);
    await mz.storage.remove(storageKey);
  }
}

/** Image ids whose blob/thumb changed since the last persist (re-uploaded on the next write). */
const imageBlobsDirty = new Set<string>();

async function persistImage(id: string): Promise<void> {
  const mz = getMz();
  if (!mz) return;
  const key = keyOf.image(id);
  const row = await db.images.get(id);
  if (!row) {
    noteSize(key, null);
    imageBlobsDirty.delete(id);
    await mz.storage.remove(key);
    await mz.blobs.remove(blobKeyOf.image(id)).catch(() => undefined);
    await mz.blobs.remove(blobKeyOf.thumb(id)).catch(() => undefined);
    return;
  }
  const { blob, thumb, ...meta } = row;
  noteSize(key, meta);
  await mz.storage.set(key, meta);
  // Only re-upload the blobs when they actually changed (a favourite toggle
  // must not push megabytes back through the bridge).
  if (imageBlobsDirty.has(id)) {
    imageBlobsDirty.delete(id);
    await mz.blobs.put(blobKeyOf.image(id), await blobToDataUrl(blob));
    await mz.blobs.put(blobKeyOf.thumb(id), await blobToDataUrl(thumb));
  }
}

/** Register the Dexie hooks. Call AFTER the preload (which must not echo back). */
export function registerAddonPersistence(): void {
  db.projects.hook('creating', (key) => schedule(keyOf.project(String(key)), () => persistProject(String(key))));
  db.projects.hook('updating', (_mods, key) => schedule(keyOf.project(String(key)), () => persistProject(String(key))));
  db.projects.hook('deleting', (key) => schedule(keyOf.project(String(key)), () => persistProject(String(key))));

  db.messages.hook('creating', (key) => schedule(keyOf.message(String(key)), () => persistMessage(String(key))));
  db.messages.hook('updating', (_mods, key) => schedule(keyOf.message(String(key)), () => persistMessage(String(key))));
  db.messages.hook('deleting', (key) => schedule(keyOf.message(String(key)), () => persistMessage(String(key))));

  db.settings.hook('creating', (key) => schedule(keyOf.setting(String(key)), () => persistSetting(String(key))));
  db.settings.hook('updating', (_mods, key) => schedule(keyOf.setting(String(key)), () => persistSetting(String(key))));
  db.settings.hook('deleting', (key) => schedule(keyOf.setting(String(key)), () => persistSetting(String(key))));

  db.images.hook('creating', (key) => {
    imageBlobsDirty.add(String(key));
    schedule(keyOf.image(String(key)), () => persistImage(String(key)));
  });
  db.images.hook('updating', (mods, key) => {
    if ('blob' in mods || 'thumb' in mods) imageBlobsDirty.add(String(key));
    schedule(keyOf.image(String(key)), () => persistImage(String(key)));
  });
  db.images.hook('deleting', (key) => schedule(keyOf.image(String(key)), () => persistImage(String(key))));
}

// ---- loading ----

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

/**
 * Load everything from the host into the in-memory Dexie before the first
 * render: rows from mz.storage, image blobs from mz.blobs. Blob loads are
 * concurrency-limited; one unreadable blob skips its image (logged) rather
 * than blocking the whole app. onProgress(loaded, total) fires as each image's
 * blobs finish (failures count too) — the startup uses it for the loading text.
 */
export async function preloadAddonPersistence(onProgress?: (loaded: number, total: number) => void): Promise<void> {
  const mz = getMz();
  if (!mz) return;
  const keys = await mz.storage.keys();
  const wanted = keys.filter((k) => /^(p|m|s|i):/.test(k));
  const values = await mapLimit(wanted, 8, async (key) => {
    try {
      return { key, value: await mz.storage.get(key) };
    } catch (err) {
      console.warn('Could not read addon storage key', key, err);
      return { key, value: null };
    }
  });

  const projects: unknown[] = [];
  const messages: unknown[] = [];
  const settings: unknown[] = [];
  const imageMetas: { id: string; meta: Record<string, unknown> }[] = [];
  for (const { key, value } of values) {
    if (value === null || value === undefined) continue;
    noteSize(key, value);
    if (key.startsWith('p:')) projects.push(value);
    else if (key.startsWith('m:')) messages.push(value);
    else if (key.startsWith('s:')) settings.push(value);
    else if (key.startsWith('i:')) imageMetas.push({ id: key.slice(2), meta: value as Record<string, unknown> });
  }

  if (projects.length) await db.projects.bulkPut(projects as never[]);
  if (messages.length) await db.messages.bulkPut(messages as never[]);
  if (settings.length) await db.settings.bulkPut(settings as never[]);

  // Image blobs: metadata first, then img/<id> + thumb/<id> from mz.blobs.
  if (imageMetas.length) {
    const total = imageMetas.length;
    let done = 0;
    const records = await mapLimit(imageMetas, 6, async ({ id, meta }) => {
      try {
        const [img, thumb] = await Promise.all([mz.blobs.get(blobKeyOf.image(id)), mz.blobs.get(blobKeyOf.thumb(id))]);
        if (!img || !thumb) throw new Error('blob missing');
        return {
          ...meta,
          id,
          blob: dataUrlToBlob(img.dataUrl),
          thumb: dataUrlToBlob(thumb.dataUrl),
        };
      } catch (err) {
        console.warn('Could not load image blobs for', id, err);
        return null;
      } finally {
        done += 1;
        onProgress?.(done, total);
      }
    });
    const loaded = records.filter((r): r is NonNullable<typeof r> => r !== null);
    if (loaded.length) await db.images.bulkPut(loaded as never[]);
  }
}

/**
 * Fire every pending debounced write now and wait for in-flight host writes
 * (capped at ~3 s), plus the local-storage bridge. Call before mz.done() and
 * on pagehide/visibilitychange — the host unmounts the frame immediately.
 */
export async function flushAddonPersistence(): Promise<void> {
  const due = [...timers.values()];
  timers.clear();
  for (const entry of due) {
    clearTimeout(entry.handle);
    track(entry.run());
  }
  const cap = new Promise<void>((resolve) => setTimeout(resolve, 3000));
  const drain = (async () => {
    while (pending.size > 0) {
      await Promise.allSettled([...pending]);
    }
  })();
  await Promise.race([drain, cap]);
  await flushLocalStorage();
}
