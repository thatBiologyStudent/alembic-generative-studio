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
 * mzDefault for the host's default connection. Model lists are fetched
 * best-effort so pickers and slot defaults have something to show.
 */
import { db, type Connection } from '../db/schema';
import { getMz } from './host';

export async function loadAddonConnections(): Promise<void> {
  const mz = getMz();
  if (!mz) return;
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
        extra: { mzId: c.id, backend: c.backend, capabilities: c.capabilities, mzDefault: c.isDefault },
      })
    ),
  ];

  // Best-effort model lists: pickers and slot defaults read chatModels/imageModels.
  await Promise.all(
    conns.map(async (c) => {
      const mzId = c.extra?.mzId as string | undefined;
      if (!mzId) return;
      try {
        if (c.chatApi === 'mezzanine') {
          const models = await mz.llm.models(mzId);
          c.chatModels = models.map((m) => m.id);
        } else if (c.imageApi === 'mezzanine') {
          const models = await mz.images.models({ connectionId: mzId });
          c.imageModels = models.map((m) => (typeof m === 'string' ? m : m.id));
        }
      } catch (err) {
        console.warn('Could not list models for', c.name, err);
      }
    })
  );

  await db.connections.bulkPut(conns);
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
