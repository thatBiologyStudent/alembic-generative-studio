/**
 * Addon connections: the providers come from Mezzanine, not from the app's own
 * connection table. On startup (before the first render) this builds in-memory
 * Alembic Connection objects — one per mz.llm.connections() entry (chat) and
 * one per mz.images.connections() entry (images) — and puts them into the
 * in-memory connections table, so every existing db.connections.* call site
 * keeps working unchanged. The table is never persisted (persistence.ts
 * registers no hooks on it), so the connections live only for the session.
 *
 * ids: `mz-text:<host id>` / `mz-image:<host id>`; extra carries the host
 * connection id (mzId), the backend + capabilities for image connections, and
 * mzDefault for the host's default connection.
 *
 * Model lists come from the host connection entries themselves (the user's
 * saved models, Settings → Models), so startup never blocks on a provider.
 * The host's defaultModel is put first: every slot default in Alembic picks
 * models[0], so that ordering makes the host default win everywhere. A
 * connection whose saved list is empty gets its full provider list fetched in
 * the background — started by prepareAddonStartup via startBackgroundModelFetch
 * AFTER the launch route is resolved, so it never competes with startup.
 */
import { db, type Connection } from '../db/schema';
import { getMz } from './host';

/** Saved model ids with the host's defaultModel first (slot defaults read [0]). */
function orderedModelIds(models: { id: string; label: string }[], defaultModel?: string): string[] {
  const ids = models.map((m) => m.id);
  if (defaultModel) return [defaultModel, ...ids.filter((id) => id !== defaultModel)];
  return ids;
}

export async function loadAddonConnections(): Promise<Connection[]> {
  const mz = getMz();
  if (!mz) return [];
  const [text, image] = await Promise.all([mz.llm.connections(), mz.images.connections()]);
  const now = Date.now();
  const conns: Connection[] = [
    ...text.map(
      (c): Connection => ({
        id: `mz-text:${c.id}`,
        name: c.name,
        preset: 'mezzanine',
        baseUrl: '',
        chatApi: 'mezzanine',
        createdAt: now,
        chatModels: orderedModelIds(c.models, c.defaultModel),
        extra: { mzId: c.id, mzDefault: c.isDefault },
      })
    ),
    ...image.map(
      (c): Connection => ({
        id: `mz-image:${c.id}`,
        name: c.name,
        preset: 'mezzanine',
        baseUrl: '',
        imageApi: 'mezzanine',
        createdAt: now,
        imageModels: orderedModelIds(c.models, c.defaultModel),
        extra: { mzId: c.id, backend: c.backend, capabilities: c.capabilities, mzDefault: c.isDefault },
      })
    ),
  ];

  await db.connections.bulkPut(conns);
  return conns;
}

/**
 * Start the background fill-in of empty model lists (see fetchMissingModelLists).
 * Called from prepareAddonStartup after the launch route is resolved, so the
 * fetches run concurrently with the first render instead of delaying it.
 */
export function startBackgroundModelFetch(conns: Connection[]): void {
  void fetchMissingModelLists(conns);
}

/**
 * Background fill-in for connections whose saved model list is empty: fetch the
 * full provider list, one at a time with a 10 s timeout each, and update the
 * in-memory row when it arrives. Failures are console warnings only — the
 * picker's own refresh button remains the manual way to retry.
 */
async function fetchMissingModelLists(conns: Connection[]): Promise<void> {
  const mz = getMz();
  if (!mz) return;
  for (const c of conns) {
    const mzId = c.extra?.mzId as string | undefined;
    if (!mzId) continue;
    const isText = c.chatApi === 'mezzanine';
    const hasModels = isText ? (c.chatModels?.length ?? 0) > 0 : (c.imageModels?.length ?? 0) > 0;
    if (hasModels) continue;
    try {
      const ids = await withTimeout(
        isText
          ? mz.llm.models(mzId).then((ms) => ms.map((m) => m.id))
          : mz.images.models({ connectionId: mzId }).then((ms) => ms.map((m) => (typeof m === 'string' ? m : m.id))),
        10_000
      );
      await db.connections.update(c.id, isText ? { chatModels: ids } : { imageModels: ids });
    } catch (err) {
      console.warn('Could not list models for', c.name, err);
    }
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms))]);
}

/** The host's default chat connection (isDefault), if any. */
export async function defaultChatConnection(): Promise<Connection | undefined> {
  const all = await db.connections.toArray();
  return all.find((c) => c.chatApi === 'mezzanine' && c.extra?.mzDefault) ?? all.find((c) => c.chatApi === 'mezzanine');
}

/** The host's default image connection (isDefault), if any. */
export async function defaultImageConnection(): Promise<Connection | undefined> {
  const all = await db.connections.toArray();
  return all.find((c) => c.imageApi === 'mezzanine' && c.extra?.mzDefault) ?? all.find((c) => c.imageApi === 'mezzanine');
}
