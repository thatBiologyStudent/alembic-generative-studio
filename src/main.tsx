import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import './index.css';
import { ProjectList } from './features/projects/ProjectList';
import { Workspace } from './features/workspace/Workspace';
import { SettingsDialog } from './features/settings/SettingsDialog';
import { OAuthCallback } from './features/settings/OAuthCallback';
import { Toasts } from './components/Toasts';
import { OutputFolderBanner } from './components/OutputFolderBanner';
import { PwaUpdatePrompt } from './components/Pwa';
import { SiteAnalytics } from './components/SiteAnalytics';
import { ensureDemoConnections } from './features/settings/bootstrap';
import { BASE } from './lib/base';
import { cleanupPendingSignIns } from './lib/oauth';
import { DramatisBridge } from './components/DramatisBridge';
import { initDramatisBridge } from './lib/dramatis';
import { ErrorBoundary } from './components/CrashScreen';
import { ConfirmHost } from './components/ConfirmDialog';
import { AppShell } from './features/shell/AppShell';
import { Welcome } from './features/shell/Welcome';
import { Inspector } from './features/shell/Inspector';
import { ToolsProvider } from './features/viewer/ToolsContext';
import { useUI } from './store/ui';
import { useIsMobile } from './lib/useMobile';
import { IS_ADDON } from './config';

// dev-only UI kit preview at /ui; in production this is null and the route (and its chunk) do not exist
const UiPreview = import.meta.env.DEV ? lazy(() => import('./ui/UiPreview')) : null;

/** `/`: phones keep the classic project list; desktop gets the shell with the welcome centre. */
function Home() {
  const mobile = useIsMobile();
  return mobile ? <ProjectList /> : <AppShell centre={<Welcome />} />;
}

/** `/p/:id`: phones keep today's workspace; desktop wraps its centre content (header + gallery/viewer)
 *  in the shell with the inspector. Both paths share the tool-state provider so the centre
 *  viewer's overlays and the tool panels (phone drawer / desktop inspector) stay in sync. */
function ProjectPage() {
  const mobile = useIsMobile();
  const { id = '' } = useParams();
  const viewing = useUI((s) => s.viewing[id]);
  return (
    <ToolsProvider imageId={viewing}>
      {mobile ? <Workspace /> : <AppShell centre={<Workspace />} inspector={<Inspector projectId={id} />} />}
    </ToolsProvider>
  );
}

/**
 * Routes. The first <Routes> renders the app at the background location when a settings
 * dialog was opened over the current view (links pass state={{ background: location }});
 * a direct visit to /settings has no background, so the catch-all renders Home underneath.
 * The second <Routes> matches the real location and puts the settings dialog on top.
 */
function AppRoutes() {
  const location = useLocation();
  const background = (location.state as { background?: typeof location } | null)?.background;
  const settingsOpen = location.pathname === '/settings' || location.pathname.startsWith('/settings/');
  return (
    <>
      <Routes location={background ?? location}>
        <Route path="/" element={<Home />} />
        <Route path="/p/:id" element={<ProjectPage />} />
        {/* OAuth needs the app's own origin and network: no route in the addon build */}
        {!IS_ADDON && <Route path="/oauth/callback" element={<OAuthCallback />} />}
        {UiPreview && (
          <Route
            path="/ui"
            element={
              <Suspense fallback={null}>
                <UiPreview />
              </Suspense>
            }
          />
        )}
        <Route path="*" element={<Home />} />
      </Routes>
      {settingsOpen && (
        <Routes>
          <Route path="/settings/:section?" element={<SettingsDialog />} />
        </Routes>
      )}
    </>
  );
}

async function bootstrap(): Promise<void> {
  let initialEntry = '/';
  if (IS_ADDON) {
    // Addon build: connect to the Mezzanine host, preload everything into the
    // in-memory Dexie, build the connections, resolve the launch route. The
    // dynamic import keeps the whole addon chain (SDK included) out of the web
    // build — vite.config.ts stubs the module there.
    try {
      const { prepareAddonStartup } = await import('./addon/startup');
      initialEntry = await prepareAddonStartup();
    } catch (err) {
      // Never leave a blank frame: the addon build has no watchdog, so render
      // a short error box (with a Close button → mz.done when the host
      // connected) over the static loading state instead.
      try {
        const { renderAddonStartupError } = await import('./addon/startup');
        renderAddonStartupError(err);
      } catch {
        const root = document.getElementById('root');
        if (root) root.textContent = `Alembic could not start: ${err instanceof Error ? err.message : String(err)}`;
      }
      return;
    }
  } else {
    void ensureDemoConnections();
    cleanupPendingSignIns();
    initDramatisBridge();
  }

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ErrorBoundary>
        {IS_ADDON ? (
          // Addon build: no BrowserRouter (the frame is served from a sub-path
          // with no history to share), and none of the web-only chrome:
          // no PWA prompt, analytics, output-folder banner or Dramatis popup bridge.
          <MemoryRouter initialEntries={[initialEntry]}>
            <AppRoutes />
            <Toasts />
            <ConfirmHost />
          </MemoryRouter>
        ) : (
          <BrowserRouter basename={BASE.replace(/\/+$/, '') || undefined}>
            <AppRoutes />
            <Toasts />
            <ConfirmHost />
            <OutputFolderBanner />
            <PwaUpdatePrompt />
            <SiteAnalytics />
            <DramatisBridge />
          </BrowserRouter>
        )}
      </ErrorBoundary>
    </React.StrictMode>,
  );
  // the app started: the startup watchdog in index.html can stand down.
  // Set after render (not before): the addon preload can take a while, and the
  // watchdog also requires the root to have children.
  (window as any).__alembicBooted = true;
}

void bootstrap();
