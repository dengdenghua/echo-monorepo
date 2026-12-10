import { lazy, Suspense, useEffect, useState } from "react";
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";

import { ProtectedRoute } from "@/components/auth/protected-route";
import { AssistantThreadAlias } from "@/components/workspace/assistant-thread-alias";
import { BrandTopProgress } from "@/components/brand/brand-progress";
import { EchoBrandMark } from "@/components/brand/echo-brand-mark";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import {
  ElectronTitleBar,
  ElectronTitleBarProvider,
} from "@/components/electron-title-bar";
import { useI18n } from "@/core/i18n/hooks";

const WebCompanionPet = lazy(() =>
  import("@/components/companion/web-companion-pet").then((m) => ({
    default: m.WebCompanionPet,
  })),
);
import { sharesWorkspaceTitlebar } from "@/core/workspace/window-chrome";
import { loadAgentsPage } from "@/core/navigation/workspace-route-preload";
import { RouteTitle } from "@/core/navigation/route-title";
import {
  WORKBENCH_BUILTIN_APPS,
  type WorkbenchBuiltinApp,
} from "@/core/workbench/apps";
import { RemoteWorkbenchSurface } from "@/core/workbench/remote-surface";

function remoteWorkbenchApp(id: string): WorkbenchBuiltinApp {
  const app = WORKBENCH_BUILTIN_APPS.find(
    (candidate) => candidate.id === id && candidate.delivery === "remote",
  );
  if (!app) throw new Error(`Unknown remote workbench app: ${id}`);
  return app;
}

const PROJECTS_APP = remoteWorkbenchApp("projects");
const DESIGN_APP = remoteWorkbenchApp("design");
const NARRATIVE_APP = remoteWorkbenchApp("narrative");
function StorageRedirect() {
  const search = window.location.hash.includes("?")
    ? window.location.hash.slice(window.location.hash.indexOf("?"))
    : "?surface=company";
  return <Navigate to={`/workspace/storage${search}`} replace />;
}

function HubAssetRedirect({ tab }: { tab: "plugins" | "skills" }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set("surface", "chat");
  params.set("tab", tab);
  return <Navigate to={`/workspace/agents?${params.toString()}`} replace />;
}

function HubAliasRedirect() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  if (!params.has("surface")) {
    params.set("surface", "chat");
  }
  return <Navigate to={`/workspace/agents?${params.toString()}`} replace />;
}

function SettingsRoute() {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const section = params.get("section");
    const embedded = params.get("embedded");
    const target = embedded
      ? `/workspace/realtime/new?embedded=${encodeURIComponent(embedded)}`
      : "/workspace/realtime/new";
    // Carry the intent to the mounted destination; an event from this route
    // can be lost when navigation unmounts its effect.
    void navigate(target, {
      replace: true,
      state: { settingsSection: section ?? "appearance" },
    });
  }, [location.search, navigate]);

  return <PageLoading />;
}

const LEGACY_REDIRECTS = {
  computer: "/workspace/settings?section=desktopAutomation",
  mobile: "/workspace/devices",
  store: "/workspace/agents?surface=chat",
  replay: "/workspace/observability",
  workflows: "/workspace/agents?surface=chat&tab=skills",
} as const;

const LoginPage = lazy(() => import("./app/login/page"));
const RegisterPage = lazy(() => import("./app/register/page"));
const AboutPage = lazy(() => import("./app/about/page"));
const TermsPage = lazy(() => import("./app/terms/page"));
const PrivacyPage = lazy(() => import("./app/privacy/page"));
const PublicThreadSharePage = lazy(() => import("./app/share/[token]/page"));
const DesktopPage = lazy(() => import("@/app/desktop/page"));
const TopBrowserPage = lazy(() => import("./app/browser/page"));
const DesktopWorkspaceShell = lazy(() =>
  import("./components/workspace/desktop-workspace-shell").then((m) => ({
    default: m.DesktopWorkspaceShell,
  })),
);
const MediaAppPage = lazy(() => import("./app/apps/media/page"));

const WorkspaceLayout = lazy(() => import("./app/workspace/layout"));
const ChatPage = lazy(
  () => import("./app/workspace/realtime/[thread_id]/page"),
);
const TeamJoinPage = lazy(() => import("./app/workspace/team/join/page"));
const OrganizationsPage = lazy(
  () => import("./app/workspace/organizations/page"),
);
const AgentsPage = lazy(loadAgentsPage);
const AgentsNewPage = lazy(() => import("./app/workspace/agents/new/page"));
// Workspace-scoped observability surface: focused tabs for swarm
// sub-agent tracing, blackboard snapshot, journal stream, 6-producer
// regeneration summary, hemolymph compose-budget meter, and per-task
// cost.
const ObservabilityPage = lazy(
  () => import("./app/workspace/observability/page"),
);
const IntelligencePage = lazy(() => import("./app/workspace/intelligence/page"));
// Previously orphaned: implemented under ``src/app/workspace/`` and
// linked from the sidebar (``workspace-sidebar.tsx``) but never
// wired into this router. Clicks fell through to the ``*`` catch-all
// and bounced the user to landing. Fixed by registering them here.
const KnowledgePage = lazy(() => import("./app/workspace/knowledge/page"));
const DevicesPage = lazy(() => import("./app/workspace/devices/page"));
const StoragePage = lazy(() => import("./app/workspace/storage/page"));
const MailPage = lazy(() => import("./app/workspace/mail/page"));
const CommunityPage = lazy(() => import("./app/workspace/community/page"));
const WorkspaceFilePage = lazy(() => import("./app/workspace/file/page"));
const WorkspaceWebAppPage = lazy(() => import("./app/workspace/web-app/page"));
const WorkbenchPage = lazy(() => import("./app/workspace/workbench/page"));
const SLOW_PAGE_LOADING_MS = 8_000;

export function PageLoading() {
  const { t } = useI18n();
  const [isSlow, setIsSlow] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setIsSlow(true),
      SLOW_PAGE_LOADING_MS,
    );
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="flex h-full min-h-[320px] w-full items-center justify-center p-4 sm:p-6"
    >
      <BrandTopProgress fixed />
      {!isSlow ? <span className="sr-only">{t.common.loading}</span> : null}
      {/* This fallback serves every lazy route, so it must not sketch any one
          page's layout: a card grid flashed before the login page and the
          chat alike. A centered brand mark is honest for all of them. */}
      <div
        className="flex flex-col items-center gap-4"
        data-testid="page-loading-skeleton"
      >
        <EchoBrandMark size="lg" breathe />
        {isSlow ? (
          <div className="flex animate-none flex-col items-center gap-2 pt-2 text-center">
            <div className="text-sm text-muted-foreground">
              {t.common.loadingWorkspace}
            </div>
            <button
              type="button"
              className="rounded-md border border-border-default px-3 py-1.5 text-xs text-foreground transition hover:bg-muted"
              onClick={() => window.location.reload()}
            >
              {t.conversation.retry}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function AppRouter() {
  const { pathname, search } = useLocation();
  return (
    <ErrorBoundary>
      <RouteTitle />
      <ElectronTitleBarProvider
        sharedToolbar={sharesWorkspaceTitlebar(pathname, search)}
      >
        <ElectronTitleBar />
        <Suspense fallback={<PageLoading />}>
          <Routes>
            <Route path="/" element={<LoginPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            {/* Capability-token snapshots are intentionally outside the auth
              guard and workspace shell. The public endpoint already returns
              a bounded, sanitised, read-only projection. */}
            <Route path="/share/:token" element={<PublicThreadSharePage />} />

            <Route element={<ProtectedRoute />}>
              <Route path="/settings" element={<SettingsRoute />} />
              <Route path="/desktop" element={<DesktopPage />} />
              <Route
                path="/apps/photos"
                element={<MediaAppPage kind="image" />}
              />
              <Route
                path="/apps/media"
                element={<MediaAppPage kind="video" />}
              />
              <Route
                path="/plugins"
                element={<HubAssetRedirect tab="plugins" />}
              />

              <Route element={<DesktopWorkspaceShell />}>
                <Route path="/browser" element={<TopBrowserPage />} />
                <Route path="/workspace" element={<WorkspaceLayout />}>
                  <Route
                    index
                    element={<Navigate to="realtime/new" replace />}
                  />
                  <Route
                    path="realtime"
                    element={<Navigate to="/workspace/realtime/new" replace />}
                  />
                  <Route
                    path="realtime/:threadId"
                    element={
                      <AssistantThreadAlias>
                        <ChatPage />
                      </AssistantThreadAlias>
                    }
                  />
                  <Route path="team/join" element={<TeamJoinPage />} />
                  <Route path="organizations" element={<OrganizationsPage />} />
                  <Route path="devices" element={<DevicesPage />} />
                  {/* Browser previews stay in the Agent workbench. The complete
                    desktop browser mode owns the top-level /browser route. */}
                  <Route
                    path="browser"
                    element={<Navigate to="/browser" replace />}
                  />
                  <Route
                    path="computer"
                    element={
                      <Navigate to={LEGACY_REDIRECTS.computer} replace />
                    }
                  />
                  <Route
                    path="desktop-organizer"
                    element={
                      <Navigate
                        to="/workspace/settings?section=desktopAutomation"
                        replace
                      />
                    }
                  />
                  <Route
                    path="mobile"
                    element={<Navigate to={LEGACY_REDIRECTS.mobile} replace />}
                  />
                  <Route path="settings" element={<SettingsRoute />} />
                  <Route
                    path="mcp"
                    element={
                      <Navigate
                        to="/workspace/settings?section=tools"
                        replace
                      />
                    }
                  />
                  <Route path="agents" element={<AgentsPage />} />
                  <Route path="hub" element={<HubAliasRedirect />} />
                  <Route path="agents/new" element={<AgentsNewPage />} />
                  <Route
                    path="skills"
                    element={<HubAssetRedirect tab="skills" />}
                  />
                  <Route
                    path="community"
                    element={<CommunityPage />}
                  />
                  <Route
                    path="plugins"
                    element={<HubAssetRedirect tab="plugins" />}
                  />
                  <Route
                    path="store"
                    element={<Navigate to={LEGACY_REDIRECTS.store} replace />}
                  />
                  <Route
                    path="channels"
                    element={
                      <Navigate
                        to="/workspace/realtime/echo-assistant?agent=echo&assistantPanel=channels"
                        replace
                      />
                    }
                  />
                  <Route
                    path="architecture"
                    element={<Navigate to="/workspace/realtime/new" replace />}
                  />
                  <Route path="observability" element={<ObservabilityPage />} />
                  <Route path="intelligence" element={<IntelligencePage />} />
                  <Route
                    path="swarm"
                    element={
                      <Navigate
                        to="/workspace/realtime/new?workbench=swarm"
                        replace
                      />
                    }
                  />
                  <Route
                    path="subagents"
                    element={
                      <Navigate
                        to="/workspace/realtime/new?workbench=swarm&subview=subagents"
                        replace
                      />
                    }
                  />
                  <Route path="knowledge" element={<KnowledgePage />} />
                  <Route path="storage" element={<StoragePage />} />
                  <Route path="nas" element={<StorageRedirect />} />
                  <Route path="database" element={<StorageRedirect />} />
                  <Route
                    path="projects"
                    element={<RemoteWorkbenchSurface app={PROJECTS_APP} />}
                  />
                  <Route
                    path="design"
                    element={<RemoteWorkbenchSurface app={DESIGN_APP} />}
                  />
                  <Route
                    path="narrative"
                    element={<RemoteWorkbenchSurface app={NARRATIVE_APP} />}
                  />
                  <Route path="workbench" element={<WorkbenchPage />} />
                  <Route
                    path="paper-trading"
                    element={<Navigate to="/workspace/workbench" replace />}
                  />
                  <Route path="mail" element={<MailPage />} />
                  <Route
                    path="securities"
                    element={<Navigate to="/workspace/workbench" replace />}
                  />
                  <Route path="file" element={<WorkspaceFilePage />} />
                  <Route path="web-app" element={<WorkspaceWebAppPage />} />
                  <Route
                    path="replay"
                    element={<Navigate to={LEGACY_REDIRECTS.replay} replace />}
                  />
                  <Route
                    path="workflows"
                    element={
                      <Navigate to={LEGACY_REDIRECTS.workflows} replace />
                    }
                  />
                  <Route
                    path="diagnostics"
                    element={
                      <Navigate
                        to="/workspace/observability?tab=system"
                        replace
                      />
                    }
                  />
                </Route>
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
        <Suspense fallback={null}>
          <WebCompanionPet />
        </Suspense>
      </ElectronTitleBarProvider>
    </ErrorBoundary>
  );
}
