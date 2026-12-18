/**
 * Bridge between the agent (runAgent.ts, prompts.ts, tools.ts) and the
 * Mezzanine card actions. Web builds stub this module (vite.config.ts
 * stubAddonModulesPlugin), so no card/host code or strings reach dist/; the
 * addon build resolves the real module. No runtime SDK import: the host is
 * reached through actions.ts → host.ts (type-only SDK import).
 */
import { db, type Project } from '../db/schema';
import type { ToolDef } from '../providers/llm/types';
import { assignToCard, mezzanineCardInfo } from './actions';

/** System-prompt lines describing the linked Mezzanine card; undefined when the project is not card-linked. */
export async function cardPromptLines(project: Project): Promise<string[] | undefined> {
  if (!project.mezzanineCardId) return undefined;
  const info = await mezzanineCardInfo(project.mezzanineCardId).catch(() => undefined);
  if (!info) return undefined;
  const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
  if (info.kind === 'world') {
    const targets = (project.mezzanineWorld?.targets ?? []).filter((t) => !t.missing);
    return [
      `MEZZANINE CARD "${info.name}" (world card): this project designs the images of a Mezzanine world card. ` +
        'When a generated image fits a target, call assign_to_card with the image id and the target key.',
      ...(targets.length
        ? targets.map(
            (t) => `- ${t.key} (${t.kind}): ${t.name} — ${clip(t.description, 200) || 'no description'}${t.imageId ? ' [has image]' : ' [no image yet]'}`
          )
        : ['(no targets synced yet)']),
      'Portraits (kind portrait / npc) are upper-body shots in portrait aspect, about 832×1216 — pass aspect_ratio "2:3" (or the closest the backend offers). ' +
        'Backdrops (kind location) are wide establishing shots with no people, landscape, about 1216×832 — pass aspect_ratio "3:2".',
      ...(info.visualTags ? [`Use the world's visual tags as the art style of every image: ${info.visualTags}`] : []),
      'For "make portraits for everyone who has none": generate one image per target without an image (generate_batch), then call assign_to_card for each.',
    ];
  }
  return [
    `MEZZANINE CARD "${info.name}" (character card): this project designs the card's portrait. ` +
      'When a generated image fits, call assign_to_card with the image id and target "portrait" to set it as the card portrait. ' +
      'Portraits are upper-body shots in portrait aspect, about 832×1216 — pass aspect_ratio "2:3" (or the closest the backend offers).',
  ];
}

/** Extra agent tools for card-linked projects (assign_to_card); [] otherwise. */
export function cardTools(project: Project): ToolDef[] {
  if (!project.mezzanineCardId) return [];
  return [
    {
      name: 'assign_to_card',
      description:
        'Set an existing image of this project as the image of a target on the linked Mezzanine card (world picture, NPC portrait or location backdrop; ' +
        'for a character card, the card portrait). Generate the image first, then assign it. Use the target keys listed in the Mezzanine card section of the system prompt.',
      parameters: {
        type: 'object',
        properties: {
          imageId: { type: 'string', description: 'Id of the image to assign ([image:<id>]).' },
          target: { type: 'string', description: 'Target key from the Mezzanine card section (e.g. "portrait", "npc:<id>", "location:<id>").' },
        },
        required: ['imageId', 'target'],
      },
    },
  ];
}

/** Execute a card tool call; undefined when `name` is not a card tool. */
export async function execCardTool(
  project: Project,
  name: string,
  args: any
): Promise<{ content: string; imageIds?: string[]; isError?: boolean } | undefined> {
  if (name !== 'assign_to_card') return undefined;
  if (!project.mezzanineCardId) return { content: 'This project is not linked to a Mezzanine card.', isError: true };
  const rec = await db.images.get(String(args.imageId ?? args.image_id ?? ''));
  if (!rec || rec.projectId !== project.id) {
    return { content: `No image with id ${args.imageId ?? args.image_id} in this project.`, isError: true };
  }
  const msg = await assignToCard(project, rec, String(args.target ?? ''));
  return { content: msg, imageIds: [rec.id] };
}
