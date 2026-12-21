import { lazy, Suspense, useEffect, useState } from "react";
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";

import { ProtectedRoute } from "@/components/auth/protected-route";
import { createWorkspaceRoute } from "@/app/workspace/workspace-routes";
import { BrandTopProgress } from "@/components/brand/brand-progress";
import { EchoBrandMark } from "@/components/brand/echo-brand-mark";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import {
  ElectronTitleBar,
  ElectronTitleBarProvider,
} from "@/components/electron-title-bar";
import { WebCompanionPet } from "@/components/companion/web-companion-pet";
import { useI18n } from "@/core/i18n/hooks";
import { sharesWorkspaceTitlebar } from "@/core/workspace/window-chrome";
import { RouteTitle } from "@/core/navigation/route-title";

function HubAssetRedirect({ tab }: { tab: "plugins" | "skills" }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set("surface", "chat");
  params.set("tab", tab);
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

const LoginPage = lazy(() => import("@/app/login/page"));
const RegisterPage = lazy(() => import("@/app/register/page"));
const ReceiveReportPage = lazy(() => import("@/components/reports/receive-report-page"));
const AboutPage = lazy(() => import("@/app/about/page"));
const TermsPage = lazy(() => import("@/app/terms/page"));
const PrivacyPage = lazy(() => import("@/app/privacy/page"));
const PublicThreadSharePage = lazy(() => import("@/app/share/[token]/page"));
const DesktopPage = lazy(() => import("@/app/desktop/page"));
const TopBrowserPage = lazy(() => import("@/app/browser/page"));
const DesktopWorkspaceShell = lazy(() =>
  import("@/components/workspace/desktop-workspace-shell").then((m) => ({
    default: m.DesktopWorkspaceShell,
  })),
);
const MediaAppPage = lazy(() => import("@/app/apps/media/page"));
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
  const navigate = useNavigate();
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
          <Routes>
            <Route path="/" element={<LoginPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/voice-pill" element={<SkydiveMiniWindowPage />} />
            {/* Capability-token snapshots are intentionally outside the auth
              guard and workspace shell. The public endpoint already returns
              a bounded, sanitised, read-only projection. */}
            <Route path="/share/:token" element={<PublicThreadSharePage />} />

            <Route element={<ProtectedRoute />}>
              <Route path="/receive-report" element={<ReceiveReportPage />} />
              <Route path="/settings" element={<SettingsRoute />} />
              <Route path="/assistant-mobile" element={<AssistantMobileCompanionPage />} />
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
                {createWorkspaceRoute({ host: "standalone" })}
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
        {!isVoicePillWindow && pathname !== "/receive-report" && (
          <WebCompanionPet brand="Echo AI" />
        )}
        {!isVoicePillWindow &&
          pathname !== "/receive-report" &&
          pathname !== "/" &&
          pathname !== "/login" &&
          pathname !== "/register" && (
            <Suspense fallback={null}>
              <QuickAskOverlay />
              <SkydiveMiniPill />
            </Suspense>
          )}
      </ElectronTitleBarProvider>
    </ErrorBoundary>
  );
}
