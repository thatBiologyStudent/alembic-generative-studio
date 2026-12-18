/**
 * Addon-build viewer button for card-linked projects. Web builds stub this
 * module (vite.config.ts stubAddonModulesPlugin), so no card/host code or
 * strings reach dist/; the addon build resolves the real module. World-linked
 * projects get the "Use for…" target menu, character-linked projects the
 * "Use as portrait" button. No runtime SDK import: the host is reached
 * through actions.ts → host.ts (type-only SDK import).
 */
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ImagePlus, UserRound } from 'lucide-react';
import { db, type ImageRecord, type Project, type WorldTarget } from '../db/schema';
import { useBlobUrl } from '../components/common';
import { assignToCard, useImageAsPortrait } from './actions';
import { useUI } from '../store/ui';
import { errMsg } from '../lib/http';

/** Small thumbnail of a target's current image, or an empty dot when it has none. */
function TargetThumb({ imageId }: { imageId?: string }) {
  const rec = useLiveQuery(async () => (imageId ? await db.images.get(imageId) : undefined), [imageId]);
  const url = useBlobUrl(rec?.thumb);
  return url ? (
    <img src={url} alt="" className="h-7 w-7 shrink-0 rounded border border-line object-cover" />
  ) : (
    <span className="h-7 w-7 shrink-0 rounded-full border border-dashed border-line" aria-hidden="true" />
  );
}

function TargetRow({ target, onPick }: { target: WorldTarget; onPick: (t: WorldTarget) => void }) {
  return (
    <button className="btn-ghost w-full items-center justify-start gap-2 px-2 py-1 text-left" role="menuitem" onClick={() => onPick(target)}>
      <TargetThumb imageId={target.imageId} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs">{target.name}</span>
        {target.chatTitle && <span className="block truncate text-[10px] text-muted">{target.chatTitle}</span>}
      </span>
    </button>
  );
}

/** "Use for…": assign the viewed image to a target of the linked world card. */
function UseForMenu({ project, img, buttonClassName }: { project: Project; img: ImageRecord; buttonClassName: string }) {
  const [open, setOpen] = useState(false);
  const { toast } = useUI.getState();
  const targets = (project.mezzanineWorld?.targets ?? []).filter((t) => !t.missing);
  const portrait = targets.find((t) => t.kind === 'portrait');
  const npcs = targets.filter((t) => t.kind === 'npc');
  const locations = targets.filter((t) => t.kind === 'location');

  const pick = async (t: WorldTarget) => {
    setOpen(false);
    try {
      await assignToCard(project, img, t.key);
    } catch (e) {
      toast(errMsg(e));
    }
  };

  return (
    <div className="relative">
      <button
        className={`btn-primary shrink-0 whitespace-nowrap text-xs ${buttonClassName}`}
        title="Use this image for a target on the Mezzanine world card"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <ImagePlus size={13} /> Use for…
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div
            className="absolute top-full right-0 z-20 mt-1 max-h-80 w-64 overflow-y-auto rounded-lg border border-line bg-panel2 p-1 shadow-xl"
            role="menu"
          >
            {targets.length === 0 && <div className="px-2 py-1 text-xs text-muted">No world targets yet</div>}
            {portrait && <TargetRow target={portrait} onPick={(t) => void pick(t)} />}
            {npcs.length > 0 && (
              <>
                <div className="px-2 pt-2 pb-1 text-[10px] font-semibold tracking-wide text-muted uppercase">People</div>
                {npcs.map((t) => (
                  <TargetRow key={t.key} target={t} onPick={(x) => void pick(x)} />
                ))}
              </>
            )}
            {locations.length > 0 && (
              <>
                <div className="px-2 pt-2 pb-1 text-[10px] font-semibold tracking-wide text-muted uppercase">Places</div>
                {locations.map((t) => (
                  <TargetRow key={t.key} target={t} onPick={(x) => void pick(x)} />
                ))}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The card-linked project's viewer button: the "Use for…" menu for world-linked
 * projects, "Use as portrait" for character-linked ones. Viewer.tsx renders it
 * only when the project is card-linked; the web build stubs this module.
 */
export function CardImageButton({ project, img, buttonClassName = '' }: { project: Project; img: ImageRecord; buttonClassName?: string }) {
  const { toast } = useUI.getState();
  const useAsPortrait = async () => {
    try {
      await useImageAsPortrait(project, img);
      toast('Portrait updated', 'success');
    } catch (e) {
      toast(errMsg(e));
    }
  };

  if (project.mezzanineWorld) return <UseForMenu project={project} img={img} buttonClassName={buttonClassName} />;

  return (
    <button
      className={`btn-primary shrink-0 whitespace-nowrap text-xs ${buttonClassName}`}
      title="Set this image as the Mezzanine card's portrait"
      onClick={() => void useAsPortrait()}
    >
      <UserRound size={13} /> Use as portrait
    </button>
  );
}
