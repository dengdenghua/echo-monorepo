import { lazy, type ReactElement, useEffect } from "react";
import { Navigate, Route, useLocation, useNavigate } from "react-router-dom";

import { AssistantThreadAlias } from "@/components/workspace/assistant-thread-alias";
import { emitOpenSettings } from "@/core/events";
import {
  loadAgentsPage,
  loadProjectsPage,
} from "@/core/navigation/workspace-route-preload";
import {
  WORKBENCH_BUILTIN_APPS,
  type WorkbenchBuiltinApp,
} from "@/core/workbench/apps";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { RemoteWorkbenchSurface } from "@/core/workbench/remote-surface";

const WorkspaceLayout = lazy(() => import("@/app/workspace/layout"));

function remoteWorkbenchApp(id: string): WorkbenchBuiltinApp {
  const app = WORKBENCH_BUILTIN_APPS.find(
    (candidate) => candidate.id === id && candidate.delivery === "remote",
  );
  if (!app) throw new Error(`Unknown remote workbench app: ${id}`);
  return app;
}

const PROJECTS_APP = remoteWorkbenchApp("projects");
const INTELLIGENCE_APP = remoteWorkbenchApp("intelligence");
const DESIGN_APP = remoteWorkbenchApp("design");
const NARRATIVE_APP = remoteWorkbenchApp("narrative");
const PAPER_TRADING_APP = remoteWorkbenchApp("paper-trading");

function StorageRedirect() {
  const { search } = useLocation();
  return (
    <Navigate
      to={`/workspace/storage${search || "?surface=company"}`}
      replace
    />
  );
}

function HubAssetRedirect({ tab }: { tab: "plugins" | "skills" }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set("surface", "chat");
  params.set("tab", tab);
  return (
    <Navigate
      to={preserveWorkbenchPresentation(
        `/workspace/agents?${params.toString()}`,
        location.search,
      )}
      replace
    />
  );
}

function RouteTransition() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="grid size-full min-h-48 place-items-center bg-background text-sm text-muted-foreground"
    >
      正在打开工作区…
    </div>
  );
}

function WorkspaceRedirect({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={preserveWorkbenchPresentation(to, search)} replace />;
}

function SettingsRoute({ host = "os" }: { host?: "os" | "standalone" }) {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const section = params.get("section");
    const embedded = params.get("embedded");
    const target = embedded
      ? `/workspace/realtime/new?embedded=${encodeURIComponent(embedded)}`
      : "/workspace/realtime/new";
    if (host === "standalone") {
      void navigate(target, {
        replace: true,
        state: { settingsSection: section ?? "appearance" },
      });
      return;
    }
    navigate(preserveWorkbenchPresentation(target, location.search), {
      replace: true,
    });
    const handle = window.setTimeout(() => {
      emitOpenSettings(section ?? undefined);
    }, 0);
    return () => window.clearTimeout(handle);
  }, [host, location.search, navigate]);

  return <RouteTransition />;
}

function EmbeddedBrowserRoute({ onOpen }: { onOpen: () => void }) {
  useEffect(() => {
    onOpen();
  }, [onOpen]);
  return <RouteTransition />;
}

const LEGACY_REDIRECTS = {
  mobile: "/workspace/devices",
  store: "/workspace/agents?surface=chat",
  replay: "/workspace/observability",
  workflows: "/workspace/agents?surface=chat&tab=skills",
} as const;

const ChatPage = lazy(() => import("@/app/workspace/realtime/[thread_id]/page"));
const TeamJoinPage = lazy(() => import("./team/join/page"));
const OrganizationsPage = lazy(() => import("./organizations/page"));
const DevicesPage = lazy(() => import("./devices/page"));
const MailPage = lazy(() => import("./mail/page"));
const WorkspaceFilePage = lazy(() => import("./file/page"));
const WorkbenchPage = lazy(() => import("./workbench/page"));
const CommunityPage = lazy(() => import("./community/page"));
const EvolutionPage = lazy(() => import("./evolution/page"));
const ComputerPage = lazy(() => import("./computer/page"));
const DesktopOrganizerPage = lazy(() => import("./desktop-organizer/page"));
const AgentsPage = lazy(loadAgentsPage);
const AgentsNewPage = lazy(() => import("./agents/new/page"));
const ChannelsPage = lazy(() => import("./channels/page"));
const ArchitecturePage = lazy(() => import("./architecture/page"));
const ObservabilityPage = lazy(() => import("./observability/page"));
const KnowledgePage = lazy(() => import("./knowledge/page"));
const StoragePage = lazy(() => import("@/app/workspace/storage/page"));
const ProjectsPage = lazy(loadProjectsPage);
const WorkspaceWebAppPage = lazy(() => import("./web-app/page"));
const ReflexMonitorPage = lazy(() => import("./reflex/page"));
const ReflexEditorPage = lazy(() => import("./reflex/edit/page"));

export type WorkspaceRouteOptions = {
  host?: "os" | "standalone";
  embeddedInWindow?: boolean;
  onOpenBrowser?: () => void;
};

/**
 * One workspace content tree for standalone web/Electron, desktop windows,
 * and explicit iframe/native app hosts. Ordinary top-level links in OS mode
 * must pass DesktopWorkspaceEntry first; they do not create an independent
 * full-screen workspace.
 */
export function createWorkspaceRoute({
  host = "os",
  embeddedInWindow = false,
  onOpenBrowser,
}: WorkspaceRouteOptions = {}): ReactElement {
  const standalone = host === "standalone";
  return (
    <Route
      path="/workspace"
      element={<WorkspaceLayout embeddedInWindow={embeddedInWindow} />}
    >
      <Route
        index
        element={<WorkspaceRedirect to="/workspace/realtime/new" />}
      />
      <Route
        path="realtime"
        element={<WorkspaceRedirect to="/workspace/realtime/new" />}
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
      <Route path="mail" element={<MailPage />} />
      <Route
        path="browser"
        element={
          embeddedInWindow && onOpenBrowser ? (
            <EmbeddedBrowserRoute onOpen={onOpenBrowser} />
          ) : (
            <Navigate to="/browser" replace />
          )
        }
      />
      <Route
        path="computer"
        element={
          standalone ? (
            <WorkspaceRedirect to="/workspace/settings?section=desktopAutomation" />
          ) : (
            <ComputerPage />
          )
        }
      />
      <Route
        path="desktop-organizer"
        element={
          standalone ? (
            <WorkspaceRedirect to="/workspace/settings?section=desktopAutomation" />
          ) : (
            <DesktopOrganizerPage />
          )
        }
      />
      <Route
        path="mobile"
        element={<WorkspaceRedirect to={LEGACY_REDIRECTS.mobile} />}
      />
      <Route path="settings" element={<SettingsRoute host={host} />} />
      <Route
        path="mcp"
        element={<WorkspaceRedirect to="/workspace/settings?section=tools" />}
      />
      <Route path="agents" element={<AgentsPage />} />
      <Route path="agents/new" element={<AgentsNewPage />} />
      <Route path="skills" element={<HubAssetRedirect tab="skills" />} />
      <Route path="community" element={<CommunityPage />} />
      <Route path="plugins" element={<HubAssetRedirect tab="plugins" />} />
      <Route
        path="store"
        element={<WorkspaceRedirect to={LEGACY_REDIRECTS.store} />}
      />
      <Route
        path="channels"
        element={
          standalone ? (
            <WorkspaceRedirect to="/workspace/realtime/echo-assistant?agent=echo&assistantPanel=channels" />
          ) : (
            <ChannelsPage />
          )
        }
      />
      <Route
        path="architecture"
        element={
          standalone ? (
            <WorkspaceRedirect to="/workspace/realtime/new" />
          ) : (
            <ArchitecturePage />
          )
        }
      />
      <Route path="observability" element={<ObservabilityPage />} />
      <Route
        path="intelligence"
        element={<RemoteWorkbenchSurface app={INTELLIGENCE_APP} />}
      />
      <Route path="knowledge" element={<KnowledgePage />} />
      <Route path="storage" element={<StoragePage />} />
      <Route path="nas" element={<StorageRedirect />} />
      <Route path="database" element={<StorageRedirect />} />
      <Route path="evolution" element={<EvolutionPage />} />
      <Route
        path="projects"
        element={
          standalone ? (
            <RemoteWorkbenchSurface app={PROJECTS_APP} />
          ) : (
            <ProjectsPage />
          )
        }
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
        element={
          standalone ? (
            <WorkspaceRedirect to="/workspace/agents" />
          ) : (
            <RemoteWorkbenchSurface app={PAPER_TRADING_APP} />
          )
        }
      />
      <Route path="file" element={<WorkspaceFilePage />} />
      <Route path="web-app" element={<WorkspaceWebAppPage />} />
      <Route
        path="replay"
        element={<WorkspaceRedirect to={LEGACY_REDIRECTS.replay} />}
      />
      <Route
        path="workflows"
        element={<WorkspaceRedirect to={LEGACY_REDIRECTS.workflows} />}
      />
      <Route
        path="reflex"
        element={
          standalone ? (
            <WorkspaceRedirect to="/workspace/evolution?surface=chat&section=governance&detail=reflex" />
          ) : (
            <ReflexMonitorPage />
          )
        }
      />
      <Route path="reflex/edit" element={<ReflexEditorPage />} />
      <Route
        path="diagnostics"
        element={
          standalone ? (
            <WorkspaceRedirect to="/workspace/observability?tab=system" />
          ) : (
            <ObservabilityPage initialTab="diagnostics" />
          )
        }
      />
    </Route>
  );
}
