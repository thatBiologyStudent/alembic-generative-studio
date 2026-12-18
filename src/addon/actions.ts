/**
 * Addon-build actions that go through the Mezzanine host: the card-action
 * launch flow, "Use as portrait", and Done. All inert on the web build (no
 * host connected) — callers gate on IS_ADDON anyway. No runtime SDK import:
 * the host comes from addon/host.ts, so web files can import this module.
 */
import { db, type Character, type ImageRecord, type Project } from '../db/schema';
import { createProject, saveImage, updateProject } from '../db/repo';
import { uid } from '../lib/id';
import { getMz } from './host';
import { blobToDataUrl, dataUrlToBlob } from './blobUrl';
import { flushAddonPersistence } from './persistence';

/**
 * The route the addon should open on, from the launch context:
 * - card action ("Design portrait in Alembic"): find or create the project
 *   linked to that card (Project.mezzanineCardId) and open it;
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
    const project = await openProjectForCard(ctx.cardId);
    return project ? `/p/${project.id}` : '/';
  } catch (err) {
    console.warn('Could not open the card project', err);
    return '/';
  }
}

/** Find the project linked to this Mezzanine card, or create one from the card. */
async function openProjectForCard(cardId: string): Promise<Project | undefined> {
  const mz = getMz();
  if (!mz) return undefined;
  const existing = await db.projects.filter((p) => p.mezzanineCardId === cardId).first();
  if (existing) return existing;

  const got = await mz.cards.get(cardId);
  const data = got.card?.data ?? {};
  const name = (typeof data.name === 'string' && data.name.trim()) || 'Card project';
  const project = await createProject(name);
  await updateProject(project.id, { mezzanineCardId: cardId });

  // A character named after the card, with a short appearance prompt taken
  // from the card's description/personality (clipped to ~600 chars).
  const appearance = [data.description, data.personality]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join('\n')
    .slice(0, 600);
  const character: Character = { id: uid(), name, prompt: appearance };

  // The card's portrait becomes the character's reference image, when the
  // host exposes one.
  if (got.portrait) {
    try {
      const rec = await saveImage(project.id, dataUrlToBlob(got.portrait), {
        op: 'upload',
        prompt: `${name} — portrait from the Mezzanine card`,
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
  await mz.cards.setPortrait(project.mezzanineCardId, await blobToDataUrl(img.blob));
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
