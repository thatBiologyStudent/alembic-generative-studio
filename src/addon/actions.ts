/**
 * Addon-build actions that go through the Mezzanine host: the card-action
 * launch flow (character and world cards), "Use as portrait" / "Use for…",
 * world sync and Done. All inert on the web build (no host connected) —
 * callers gate on IS_ADDON anyway. No runtime SDK import: the host comes from
 * addon/host.ts, so web files can import this module.
 */
import { db, type Character, type ImageRecord, type Project, type WorldTarget } from '../db/schema';
import { createProject, saveImage, updateProject } from '../db/repo';
import { uid } from '../lib/id';
import { useUI } from '../store/ui';
import { getMz } from './host';
import { dataUrlToBlob, hostImageDataUrl } from './blobUrl';
import { flushAddonPersistence } from './persistence';
import type { CardGetResult, CardImageEntry, CardKind } from './sdk/mezzanine';

/** What Alembic knows about the linked Mezzanine card (cached per card id for the session). */
export interface MezzanineCardInfo {
  kind: CardKind;
  name: string;
  /** The card's description, clipped to 600 chars. */
  description: string;
  /** The world's visual tags (style guidance), when the card has them. */
  visualTags?: string;
}

const cardInfoCache = new Map<string, MezzanineCardInfo>();

function cardInfoFromGet(got: CardGetResult): MezzanineCardInfo {
  const data = got.card?.data ?? {};
  const ext = (data.extensions ?? {}) as Record<string, unknown>;
  const foliorp = (ext.foliorp ?? {}) as Record<string, unknown>;
  const visualTags = [foliorp.visual_tags, data.visual_tags, ext.visual_tags].find(
    (v): v is string => typeof v === 'string' && v.trim().length > 0
  );
  return {
    kind: got.kind,
    name: (typeof data.name === 'string' && data.name.trim()) || 'Card project',
    description: typeof data.description === 'string' ? data.description.slice(0, 600) : '',
    visualTags,
  };
}

/** Card kind/name/visual tags, fetched once per card id and cached for the session. */
export async function mezzanineCardInfo(cardId: string): Promise<MezzanineCardInfo> {
  const cached = cardInfoCache.get(cardId);
  if (cached) return cached;
  const mz = getMz();
  if (!mz) throw new Error('The Mezzanine connection is not ready yet.');
  const info = cardInfoFromGet(await mz.cards.get(cardId));
  cardInfoCache.set(cardId, info);
  return info;
}

/**
 * The route the addon should open on, from the launch context:
 * - card action ("Design portrait/world images in Alembic"): find or create
 *   the project linked to that card (Project.mezzanineCardId) and open it;
 * - anything else (page entry): the normal project list.
 * Called once during the addon startup, before the first render.
 */
export async function resolveLaunchEntry(): Promise<string> {
  const mz = getMz();
  if (!mz) return '/';
  let ctx: Awaited<ReturnType<typeof mz.context>> = null;
  try {
    ctx = await mz.context();
  } catch {
    return '/';
  }
  if (ctx?.action !== 'cardAction') return '/';
  try {
    const project = await openProjectForCard(ctx.cardId, ctx.contributionId);
    return project ? `/p/${project.id}` : '/';
  } catch (err) {
    console.warn('Could not open the card project', err);
    return '/';
  }
}

/** Stable target key: `portrait`, `npc:<id>`, `npc:<chatId>:<id>`, `location:<id>`, `location:<chatId>:<id>`. */
function targetKey(kind: 'npc' | 'location', entry: CardImageEntry): string {
  const prefix = kind === 'npc' ? 'npc' : 'location';
  return entry.source === 'chat' && entry.chatId ? `${prefix}:${entry.chatId}:${entry.id}` : `${prefix}:${entry.id}`;
}

/** Import a host image as an Alembic image; returns the new image id, or undefined on failure. */
async function importHostImage(project: Project, name: string, dataUrl: string): Promise<string | undefined> {
  try {
    const rec = await saveImage(project.id, dataUrlToBlob(dataUrl), {
      op: 'upload',
      prompt: `${name} — from Mezzanine`,
    });
    return rec.id;
  } catch (err) {
    console.warn('Could not import the image for', name, err);
    return undefined;
  }
}

/**
 * Sync a world-linked project with its Mezzanine card: mz.cards.images →
 * merge targets by key (name/description/visualTags updated, host images
 * imported only when a target has no imageId yet, disappeared targets kept
 * and marked missing). Every NPC target also becomes a project Character,
 * merged by mzKey so the user's own edits are kept — only empty fields fill.
 * Mutates the passed project as well as the stored row.
 */
export async function syncWorld(project: Project): Promise<void> {
  const mz = getMz();
  if (!mz) throw new Error('The Mezzanine connection is not ready yet.');
  const cardId = project.mezzanineCardId;
  if (!cardId) throw new Error('This project is not linked to a Mezzanine card.');

  const [got, info] = await Promise.all([mz.cards.images(cardId), mezzanineCardInfo(cardId)]);
  const prev = new Map((project.mezzanineWorld?.targets ?? []).map((t) => [t.key, t]));
  const seen = new Set<string>();
  const targets: WorldTarget[] = [];

  const push = async (t: WorldTarget, hostImage?: string) => {
    seen.add(t.key);
    const old = prev.get(t.key);
    if (old?.imageId) t.imageId = old.imageId;
    else if (hostImage) {
      const id = await importHostImage(project, t.name, hostImage);
      if (id) t.imageId = id;
    }
    targets.push(t);
  };

  await push(
    { key: 'portrait', kind: 'portrait', name: info.name, description: info.description, visualTags: info.visualTags },
    got.portrait
  );
  for (const e of got.npcs) {
    await push(
      {
        key: targetKey('npc', e),
        kind: 'npc',
        targetId: e.id,
        chatId: e.chatId,
        chatTitle: e.chatTitle,
        name: e.name,
        description: e.description,
        visualTags: e.visualTags,
      },
      e.image
    );
  }
  for (const e of got.locations) {
    await push(
      {
        key: targetKey('location', e),
        kind: 'location',
        targetId: e.id,
        chatId: e.chatId,
        chatTitle: e.chatTitle,
        name: e.name,
        description: e.description,
        visualTags: e.visualTags,
      },
      e.image
    );
  }
  // Targets that disappeared from the host are kept (hidden in the UI), not deleted.
  for (const [key, old] of prev) {
    if (!seen.has(key)) targets.push({ ...old, missing: true });
  }

  // NPC targets become Characters, merged by mzKey: only empty fields are filled.
  const characters = [...project.characters];
  for (const t of targets) {
    if (t.kind !== 'npc') continue;
    const prompt = [t.description, t.visualTags]
      .filter((v): v is string => !!v && v.trim().length > 0)
      .join('\n')
      .slice(0, 600);
    const idx = characters.findIndex((c) => c.mzKey === t.key);
    if (idx >= 0) {
      const c = characters[idx];
      characters[idx] = { ...c, name: c.name || t.name, prompt: c.prompt || prompt, imageId: c.imageId ?? t.imageId };
    } else {
      characters.push({ id: uid(), mzKey: t.key, name: t.name, prompt, imageId: t.imageId });
    }
  }

  const mezzanineWorld = { targets, syncedAt: Date.now() };
  await updateProject(project.id, { mezzanineWorld, characters });
  project.mezzanineWorld = mezzanineWorld;
  project.characters = characters;
}

/** Find the project linked to this Mezzanine card, or create one from the card. */
async function openProjectForCard(cardId: string, contributionId?: string): Promise<Project | undefined> {
  const mz = getMz();
  if (!mz) return undefined;
  const existing = await db.projects.filter((p) => p.mezzanineCardId === cardId).first();
  if (existing) {
    // Relaunch of a world project: re-sync in the BACKGROUND so the first
    // render never waits on transferring every world image as data URLs.
    // The project row is read through Dexie live queries (Workspace), so the
    // updated targets appear in the viewer menu when the sync lands. A
    // failure keeps the project as it is.
    if (existing.mezzanineWorld) {
      void syncWorld(existing).catch((err) => console.warn('Could not sync the world card', err));
    }
    return existing;
  }

  const got = await mz.cards.get(cardId);
  const info = cardInfoFromGet(got);
  cardInfoCache.set(cardId, info);
  const isWorld = got.kind === 'world' || contributionId === 'world';

  const project = await createProject(info.name);
  await updateProject(project.id, { mezzanineCardId: cardId });

  if (isWorld) {
    const fresh: Project = { ...project, mezzanineCardId: cardId, mezzanineWorld: { targets: [], syncedAt: 0 } };
    try {
      await syncWorld(fresh);
    } catch (err) {
      console.warn('Could not sync the world card', err);
    }
    return fresh;
  }

  // Character card: a character named after the card, with a short appearance
  // prompt taken from the card's description/personality (clipped to ~600 chars).
  const data = got.card?.data ?? {};
  const appearance = [data.description, data.personality]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join('\n')
    .slice(0, 600);
  const character: Character = { id: uid(), name: info.name, prompt: appearance };

  // The card's portrait becomes the character's reference image, when the
  // host exposes one.
  if (got.portrait) {
    try {
      const rec = await saveImage(project.id, dataUrlToBlob(got.portrait), {
        op: 'upload',
        prompt: `${info.name} — portrait from the Mezzanine card`,
      });
      character.imageId = rec.id;
    } catch (err) {
      console.warn('Could not import the card portrait', err);
    }
  }
  await updateProject(project.id, { characters: [character] });
  return { ...project, mezzanineCardId: cardId, characters: [character] };
}

/** "Use as portrait": set this image as the linked Mezzanine card's portrait. */
export async function useImageAsPortrait(project: Project, img: ImageRecord): Promise<void> {
  const mz = getMz();
  if (!mz) throw new Error('The Mezzanine connection is not ready yet.');
  if (!project.mezzanineCardId) throw new Error('This project is not linked to a Mezzanine card.');
  await mz.cards.setPortrait(project.mezzanineCardId, await hostImageDataUrl(img.blob));
}

/**
 * Assign an image to a target of the linked card (world picture, NPC portrait
 * or location backdrop) through mz.cards.setImage, remember the assignment on
 * the project and toast. Returns the toast text (also the agent tool result).
 * Character-card projects only have the `portrait` target.
 */
export async function assignToCard(project: Project, img: ImageRecord, key: string): Promise<string> {
  const mz = getMz();
  if (!mz) throw new Error('The Mezzanine connection is not ready yet.');
  const cardId = project.mezzanineCardId;
  if (!cardId) throw new Error('This project is not linked to a Mezzanine card.');

  let target: WorldTarget | undefined;
  if (project.mezzanineWorld) {
    target = project.mezzanineWorld.targets.find((t) => t.key === key && !t.missing);
  } else if (key === 'portrait') {
    target = { key: 'portrait', kind: 'portrait', name: project.name, description: '' };
  }
  if (!target) throw new Error(`Unknown target "${key}".`);
  const t = target;

  const image = await hostImageDataUrl(img.blob);
  if (t.kind === 'portrait') {
    await mz.cards.setImage({ id: cardId, target: 'portrait', image });
  } else {
    if (!t.targetId) throw new Error(`Target "${t.key}" has no entry id.`);
    await mz.cards.setImage({
      id: cardId,
      target: t.kind,
      targetId: t.targetId,
      chatId: t.chatId,
      image,
    });
  }

  if (project.mezzanineWorld) {
    const mezzanineWorld = {
      ...project.mezzanineWorld,
      targets: project.mezzanineWorld.targets.map((x) => (x.key === t.key ? { ...x, imageId: img.id } : x)),
    };
    await updateProject(project.id, { mezzanineWorld });
    project.mezzanineWorld = mezzanineWorld;
  }

  const message =
    t.kind === 'portrait'
      ? project.mezzanineWorld
        ? 'Set as the world picture'
        : `Set as ${t.name}'s portrait`
      : t.kind === 'npc'
        ? `Set as ${t.name}'s portrait`
        : `Set as the backdrop of ${t.name}`;
  useUI.getState().toast(message, 'success');
  return message;
}

/**
 * Done: flush every pending persistence write (the host unmounts the frame
 * immediately), then close the view. When the project is linked to a card,
 * pass its id so Mezzanine selects that card afterwards.
 */
export async function finishAddon(cardId?: string): Promise<void> {
  const mz = getMz();
  if (!mz) return;
  await flushAddonPersistence();
  await mz.done(cardId ? { cardId } : undefined);
}
