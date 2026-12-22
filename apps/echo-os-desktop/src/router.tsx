import { RetainedShellRoutes } from "@/components/retained-shell-routes";
import { useAuth } from "@/providers/AuthProvider";
import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, Route, useLocation, useNavigate } from "react-router-dom";

import { ProtectedRoute } from "@/components/auth/protected-route";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { PanelLoading } from "@/components/ui/progress-line";
import {
  ElectronTitleBar,
  ElectronTitleBarProvider,
} from "@/components/electron-title-bar";
import { useI18n } from "@/core/i18n/hooks";
import { RouteTitle } from "@/core/navigation/route-title";
import { createWorkspaceRoute } from "@/app/workspace/workspace-routes";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { preferredShellRoute } from "@/core/router/shell-mode";
import { sharesWorkspaceTitlebar } from "@/core/workspace/window-chrome";
import { readCachedDefaultShellMode } from "@/core/appliance/profile";

const ReceiveReportPage = lazy(() => import("@/components/reports/receive-report-page"));
const AboutPage = lazy(() => import("@/app/about/page"));
const TermsPage = lazy(() => import("@/app/terms/page"));
const PrivacyPage = lazy(() => import("@/app/privacy/page"));
const PublicThreadSharePage = lazy(() => import("@/app/share/[token]/page"));
const DesktopPage = lazy(() => import("@/app/desktop/page"));
const TopBrowserPage = lazy(() => import("@/components/desktop-browser-entry"));
const DesktopWorkspaceEntry = lazy(() =>
  import("@/components/desktop-workspace-entry").then((m) => ({
    default: m.DesktopWorkspaceEntry,
  })),
);
const WebCompanionPet = lazy(() =>
  import("@/components/companion/web-companion-pet").then((m) => ({
    default: m.WebCompanionPet,
  })),
);
const DesktopWorkspaceShell = lazy(() =>
  import("@/components/workspace/desktop-workspace-shell").then((m) => ({
    default: m.DesktopWorkspaceShell,
  })),
);
const MediaAppPage = lazy(() => import("@/app/apps/media/page"));
const TVPage = lazy(() => import("@/app/tv/page"));
const TVCompanionPage = lazy(() => import("@/app/tv/tv-companion-page"));
const AssistantMobileCompanionPage = lazy(() =>
  import("@/components/workspace/assistant-mobile-companion").then((m) => ({
    default: m.AssistantMobileCompanion,
  })),
);
const QuickAskOverlay = lazy(() =>
  import("@/components/workspace/quick-ask-overlay").then((m) => ({
    default: m.QuickAskOverlay,
  })),
);
const SkydiveMiniPill = lazy(() =>
  import("@/components/workspace/realtime/skydive-mini-pill").then((m) => ({
    default: m.SkydiveMiniPill,
  })),
);
const SkydiveMiniWindowPage = lazy(() =>
  import("@/components/workspace/realtime/skydive-mini-window-page").then((m) => ({
    default: m.SkydiveMiniWindowPage,
  })),
);
const SLOW_PAGE_LOADING_MS = 8_000;

function LegacyAccountRouteRedirect() {
  const location = useLocation();
  return (
    <Navigate
      to={`/desktop${location.search}`}
      state={location.state}
      replace
    />
  );
}

function LegacyWorkspaceRouteRedirect({ to }: { to: string }) {
  const location = useLocation();
  return (
    <Navigate
      to={preserveWorkbenchPresentation(to, location.search)}
      state={location.state}
      replace
    />
  );
}

export function PageLoading() {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const [isSlow, setIsSlow] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setIsSlow(true),
      SLOW_PAGE_LOADING_MS,
    );
    return () => window.clearTimeout(timer);
  }, []);

  if (pathname === "/" || pathname.startsWith("/desktop")) {
    return (
      <div
        data-testid="page-loading"
        className="flex h-full min-h-[320px] w-full flex-col items-center justify-center gap-5 bg-[var(--startup-background,#090a0c)] text-[var(--startup-ink,#eef1f4)]"
        role="status"
        aria-label={t.common.loading}
      >
        <svg
          className="size-14"
          viewBox="0 0 64 64"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M44 14 H18 A6 6 0 0 0 12 20 V44 A6 6 0 0 0 18 50 H44"
            stroke="currentColor"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="44"
            y="24"
            width="10"
            height="16"
            rx="5"
            fill="var(--startup-core,#6fe3f0)"
            className="animate-pulse"
          />
        </svg>
        <span className="font-mono text-micro font-medium tracking-[0.24em] text-[var(--startup-muted,#9aa3ae)]">
          ECHO OS
        </span>
        {isSlow ? (
          <button
            type="button"
            className="rounded-md border border-border-default px-3 py-1.5 text-caption text-foreground transition hover:bg-muted"
            onClick={() => window.location.reload()}
          >
            {t.conversation.retry}
          </button>
        ) : null}
      </div>
    );
  }

  if (pathname.startsWith("/tv")) {
    return (
      <div
        data-testid="page-loading"
        className="flex h-full min-h-[320px] w-full flex-col items-center justify-center gap-4 bg-[#0b0e14] text-[#f4f6fb]"
        role="status"
        aria-label="正在进入客厅娱乐模式"
      >
        <div className="size-10 rounded-full border-2 border-[#6fe3f0]/25 border-t-[#6fe3f0] animate-spin motion-reduce:animate-none" />
        <span className="font-mono text-micro font-medium tracking-[0.2em] text-[#9aa3ae]">
          ECHO OS · 娱乐模式
        </span>
        <span className="text-sm text-[#cbd5e1]">正在进入客厅娱乐模式…</span>
      </div>
    );
  }

  return (
    <PanelLoading
      label={t.common.loading}
      caption={isSlow ? t.common.loadingWorkspace : undefined}
      className="h-full min-h-[320px]"
      data-testid="page-loading"
    >
      {isSlow ? (
        <div className="flex justify-center pt-3">
          <button
            type="button"
            className="rounded-md border border-border-default px-3 py-1.5 text-caption text-foreground transition hover:bg-muted"
            onClick={() => window.location.reload()}
          >
            {t.conversation.retry}
          </button>
        </div>
      ) : null}
    </PanelLoading>
  );
}

export function AppRouter() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { user, isAuthenticated } = useAuth();
  const sessionIdentity = user?.actor_id || user?.user_id || "signed-out";
  const isVoicePillWindow = pathname === "/voice-pill";

  useEffect(() => {
    if (isVoicePillWindow) return;
    const off = window.echo?.on?.("shell:focus-main-window", (payload) => {
      const route =
        payload && typeof payload === "object"
          ? (payload as { route?: string }).route
          : undefined;
      if (typeof route === "string" && route.startsWith("/")) {
        void navigate(route);
      }
    });
    return () => {
      off?.();
    };
  }, [isVoicePillWindow, navigate]);

  return (
    <ErrorBoundary>
      <RouteTitle />
      <ElectronTitleBarProvider
        sharedToolbar={sharesWorkspaceTitlebar(pathname, search)}
      >
        {!isVoicePillWindow && <ElectronTitleBar />}
        <Suspense fallback={<PageLoading />}>
          <RetainedShellRoutes key={sessionIdentity}>
            <Route
              path="/"
              element={
                <Navigate
                  to={preferredShellRoute(readCachedDefaultShellMode())}
                  replace
                />
              }
            />
            <Route path="/login" element={<LegacyAccountRouteRedirect />} />
            <Route path="/register" element={<LegacyAccountRouteRedirect />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/voice-pill" element={<SkydiveMiniWindowPage />} />
            {/* Capability-token snapshots are intentionally outside the auth
              guard and workspace shell. The public endpoint already returns
              a bounded, sanitised, read-only projection. */}
            <Route path="/share/:token" element={<PublicThreadSharePage />} />
            {/* The desktop owns the only login boundary. Workbench routes
              inherit its HttpOnly session and never render a second login. */}
            <Route path="/desktop" element={<DesktopPage />} />

            <Route element={<ProtectedRoute />}>
              <Route path="/receive-report" element={<ReceiveReportPage />} />
              <Route path="/tv" element={<TVPage />} />
              <Route path="/tv-companion" element={<TVCompanionPage />} />
              <Route
                path="/assistant-mobile"
                element={<AssistantMobileCompanionPage />}
              />
              <Route
                path="/settings"
                element={
                  <LegacyWorkspaceRouteRedirect to="/workspace/settings" />
                }
              />
              <Route path="/browser" element={<TopBrowserPage />} />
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
                element={
                  <LegacyWorkspaceRouteRedirect to="/workspace/agents?surface=chat&tab=plugins" />
                }
              />

              <Route element={<DesktopWorkspaceEntry />}>
                <Route element={<DesktopWorkspaceShell />}>
                  {createWorkspaceRoute()}
                </Route>
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </RetainedShellRoutes>
          {!isVoicePillWindow &&
          !pathname.startsWith("/desktop") &&
          pathname !== "/" ? (
            <Suspense fallback={null}>
              <WebCompanionPet brand="Echo OS" />
            </Suspense>
          ) : null}
          {!isVoicePillWindow &&
            isAuthenticated &&
            pathname !== "/receive-report" &&
            pathname !== "/login" &&
            pathname !== "/register" && (
              <Suspense fallback={null}>
                <QuickAskOverlay />
                <SkydiveMiniPill />
              </Suspense>
            )}
        </Suspense>
      </ElectronTitleBarProvider>
    </ErrorBoundary>
  );
}
