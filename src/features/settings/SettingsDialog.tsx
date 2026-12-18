import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Archive, Check, Folder, HardDrive, Info, Plug, Sparkles, Trash2, X, type LucideIcon } from 'lucide-react';
import { APP_VERSION } from '../../changelog';
import { db } from '../../db/schema';
import { checkProxy } from '../../lib/http';
import { BASE } from '../../lib/base';
import { askConfirm } from '../../components/ConfirmDialog';
import { BackLink } from '../../components/BackLink';
import { CommunityLinks } from '../../components/CommunityLinks';
import { Button, Chip, Dialog, cx } from '../../ui';
import { useIsMobile } from '../../lib/useMobile';
import { ProvidersSection } from './ProvidersSection';
import { AgentPresetsSection } from './AgentPresetsSection';
import { BackupSection, OutputSection } from './OutputAndBackup';
import { WhatsNewDialog } from '../shell/WhatsNew';
import { IS_ADDON } from '../../config';

interface SectionDef {
  id: string;
  label: string;
  icon: LucideIcon;
  group: string;
  title: string;
  /** One-line muted hint under the title — only for sections without their own intro paragraph. */
  hint?: string;
}

/**
 * Settings sections. The Tauri client build can add "Sync over Wi-Fi" under "Your data"
 * by adding an entry here (id 'sync') and a case in SectionContent below — nothing else
 * needs to change for the merge.
 */
const SECTIONS: SectionDef[] = [
  { id: 'providers', label: IS_ADDON ? 'Connections' : 'Providers', icon: Plug, group: 'Models', title: IS_ADDON ? 'Connections' : 'Providers', hint: IS_ADDON ? 'These come from Mezzanine; add or remove them in Mezzanine’s Settings → Providers.' : 'Add as many as you like; pick the chat and image model per project under the chat box.' },
  { id: 'presets', label: 'Assistant presets', icon: Sparkles, group: 'Models', title: 'Assistant presets', hint: 'Saved personas that replace the assistant’s built-in behaviour; activate one per project in the generation settings.' },
  // Client builds: add { id: 'sync', label: 'Sync over Wi-Fi', icon: Wifi, group: 'Your data', ... } here.
  // output / backup / data start with their own descriptive paragraph, so they get no header hint (no duplicate text)
  { id: 'output', label: 'Output folder', icon: Folder, group: 'Your data', title: 'Image output' },
  { id: 'backup', label: 'Backup & restore', icon: Archive, group: 'Your data', title: 'Backup & restore' },
  { id: 'data', label: 'Local data', icon: HardDrive, group: 'Your data', title: 'Local data' },
  { id: 'about', label: 'About', icon: Info, group: 'App', title: 'About', hint: 'Where your keys live and how this app talks to providers.' },
];

// Addon build: connections come from Mezzanine (read-only list), and there is no
// output folder, backup/restore or local-data section — keep Providers + Presets.
const VISIBLE_SECTIONS = IS_ADDON ? SECTIONS.filter((s) => s.id === 'providers' || s.id === 'presets') : SECTIONS;

const GROUPS = [...new Set(VISIBLE_SECTIONS.map((s) => s.group))];

/**
 * Settings as a dialog over the current view (react-router background-location pattern).
 * Rendered by main.tsx when the path is /settings or /settings/:section.
 * Desktop: two-column panel. Phones: fullscreen with a horizontal chip nav.
 */
export function SettingsDialog() {
  const location = useLocation();
  const navigate = useNavigate();
  const { section } = useParams();
  const mobile = useIsMobile();
  const background = (location.state as { background?: unknown } | null)?.background;

  const [usage, setUsage] = useState<string>();
  const [proxyOk, setProxyOk] = useState<boolean>();
  useEffect(() => {
    checkProxy().then(setProxyOk);
    navigator.storage?.estimate?.().then((e) => {
      if (e.usage !== undefined) setUsage(`${(e.usage / 1024 / 1024).toFixed(1)} MB used${e.quota ? ` of ~${(e.quota / 1024 / 1024 / 1024).toFixed(0)} GB available` : ''}`);
    });
  }, []);

  const active = VISIBLE_SECTIONS.find((s) => s.id === section) ?? VISIBLE_SECTIONS[0];
  const close = () => (background ? navigate(-1) : navigate('/'));
  const goSection = (id: string) => navigate(`/settings/${id}`, { replace: true, state: location.state });

  // phone chip nav: keep the active chip visible and hide the row's scrollbar
  const activeChipRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    activeChipRef.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [active.id]);

  const content = <SectionContent id={active.id} usage={usage} proxyOk={proxyOk} />;

  return (
    <Dialog
      open
      onClose={close}
      title="Settings"
      flush
      fullscreen={mobile}
      width={880}
      className={mobile ? undefined : 'flex h-[min(680px,88vh)] overflow-hidden'}
    >
      {mobile ? (
        <div className="flex h-full min-h-0 flex-col">
          <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-2">
            <h2 className="font-display text-xl text-[#ECEAE4]">Settings</h2>
            <Button variant="ghost" size="sm" iconOnly muteIcon icon={<X size={15} />} onClick={close} aria-label="Close" />
          </div>
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto px-4 pb-3">
            {VISIBLE_SECTIONS.map((s) => (
              <span key={s.id} ref={s.id === active.id ? activeChipRef : undefined} className="shrink-0">
                <Chip active={s.id === active.id} onClick={() => goSection(s.id)} icon={<s.icon size={12} />}>
                  {s.label}
                </Chip>
              </span>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
            <SectionHeader def={active} />
            {content}
          </div>
        </div>
      ) : (
        <>
          <nav className="flex w-[220px] shrink-0 flex-col overflow-y-auto border-r border-line bg-panel2 p-3.5">
            <div className="px-2 pt-1 pb-2 font-display text-xl text-[#ECEAE4]">Settings</div>
            {GROUPS.map((g) => (
              <div key={g} className="mt-3 first:mt-1">
                <div className="px-2 pb-1 text-[11px] font-medium text-[#9C988D]">{g}</div>
                {VISIBLE_SECTIONS.filter((s) => s.group === g).map((s) => (
                  <button
                    key={s.id}
                    onClick={() => goSection(s.id)}
                    className={cx(
                      'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors',
                      // Mezzanine selected row: amber border + dark amber fill + cream text.
                      // Inset ring instead of a real border so the row keeps its exact size.
                      s.id === active.id
                        ? 'bg-[#1F1A12] text-[#F6E8CC] shadow-[inset_0_0_0_1px_#D99B3E]'
                        : 'text-[#CFCBC0] hover:bg-[#16161B]',
                    )}
                  >
                    <s.icon size={15} className={s.id === active.id ? 'text-accent' : 'text-muted'} />
                    {s.label}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="flex items-start justify-between gap-3 px-6 pt-5 pb-4">
              <SectionHeader def={active} />
              <Button variant="ghost" size="sm" iconOnly muteIcon icon={<X size={15} />} onClick={close} aria-label="Close" className="-mt-1 -mr-2 shrink-0" />
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">{content}</div>
          </div>
        </>
      )}
    </Dialog>
  );
}

function SectionHeader({ def }: { def: SectionDef }) {
  return (
    <div className="min-w-0">
      <h2 className="font-display text-[22px] text-[#ECEAE4]">{def.title}</h2>
      {def.hint && <p className="mt-0.5 text-xs text-muted">{def.hint}</p>}
    </div>
  );
}

function SectionContent({ id, usage, proxyOk }: { id: string; usage?: string; proxyOk?: boolean }) {
  switch (id) {
    case 'providers':
      return <ProvidersSection />;
    case 'presets':
      return <AgentPresetsSection />;
    // Client builds: case 'sync': return <SyncSection />;
    case 'output':
      return <OutputSection />;
    case 'backup':
      return <BackupSection />;
    case 'data':
      return <DataSection usage={usage} />;
    case 'about':
      return <AboutSection usage={usage} proxyOk={proxyOk} />;
    default:
      return <ProvidersSection />;
  }
}

function DataSection({ usage }: { usage?: string }) {
  return (
    <div className="text-sm">
      <p className="mb-3 text-muted">{usage ?? 'Storage usage unavailable.'}</p>
      <button
        className="btn text-red-400"
        onClick={async () => {
          if (!(await askConfirm('Delete ALL projects, images, chats and providers from this browser? This cannot be undone.', 'Delete all'))) return;
          await db.delete();
          location.href = BASE;
        }}
      >
        <Trash2 size={15} /> Delete all local data
      </button>
    </div>
  );
}

function AboutSection({ usage, proxyOk }: { usage?: string; proxyOk?: boolean }) {
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  return (
    <div className="space-y-4 text-sm">
      <div className="rounded-xl border border-line bg-[#16161B] p-4 text-[#CFCBC0]">
        <div className="mb-1 flex items-center gap-1.5 font-medium text-[#ECEAE4]">
          <Check size={15} className="text-accent" /> Keys never leave your browser
        </div>
        API keys and all projects are stored in this browser's IndexedDB. Requests go directly from this page to each provider — or, for providers with
        “Route through proxy” on, via this app’s own server{proxyOk === false ? ' (not available on this host)' : ''}.
      </div>
      <p className="text-xs text-muted">{usage ?? 'Storage usage unavailable.'}</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[11px] text-[#706D64]">Alembic v{APP_VERSION}</span>
        <Button variant="secondary" size="sm" icon={<Sparkles size={13} />} onClick={() => setWhatsNewOpen(true)}>
          What&apos;s new
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <CommunityLinks />
        <BackLink compact />
      </div>
      <WhatsNewDialog open={whatsNewOpen} onClose={() => setWhatsNewOpen(false)} />
    </div>
  );
}
