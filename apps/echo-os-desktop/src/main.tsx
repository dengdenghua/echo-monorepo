import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AppRouter } from "./router";
import { ThemeProvider } from "@/components/theme-provider";
import { BackendBootstrapOverlay } from "@/components/workspace/backend-bootstrap-overlay";
import { Toaster } from "@/components/ui/sonner";
import { I18nProvider } from "@/core/i18n/context";
import {
  getLocaleFromCookie,
  setLocaleInCookie,
} from "@/core/i18n/cookies";
import { detectLocale, normalizeLocale } from "@/core/i18n/locale";
import type { Translations } from "@/core/i18n/locales";
import { loadTranslations } from "@/core/i18n/translations";
import { AuthProvider } from "@/providers/AuthProvider";
import { AppearanceBootstrap } from "@/hooks/use-appearance";
import { installAuthFetchInterceptor } from "@/core/auth/fetch-interceptor";
import { installEchoShellBridge } from "@/core/runtime/echo-shell-bridge";
import { installPageAgentBridge } from "@/core/page-agent-bridge";
import { installHashRouterShellUrlNormalizer } from "@/core/router/hash-shell-url";
import { normalizeLoopbackOrigin } from "@/core/router/loopback-origin";
import { migrateLegacyEchoStorage } from "@/core/storage/echo-storage";
import {
  nasResourceId,
  registerApplianceDirectoryFallback,
} from "@/core/storage/api";
import { registerOsWorkspaceExtensions } from "@/appliance/register-workspace-extensions";

import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@/styles/echo-fonts.css";
import "@/styles/globals.css";
import "@/styles/liquid-glass.css";
import "@/styles/desktop-workspace.css";

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err ?? "");
}

function isAuthError(err: unknown): boolean {
  return /\b401\b|\b403\b|unauthorized|forbidden/i.test(errMessage(err));
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      // Never retry auth failures (401/403) — retrying only doubles the storm.
      retry: (failureCount, err) => !isAuthError(err) && failureCount < 1,
      refetchOnWindowFocus: false,
    },
  },
});

registerApplianceDirectoryFallback(async (path: string) => {
  const { listDir } = await import("@/appliance/files");
  const fallback = await listDir(path);
  return fallback.entries.map((entry) => ({
    name: entry.name,
    path: entry.path,
    type: entry.kind === "dir" ? "dir" : "file",
    size: entry.kind === "dir" ? null : entry.size,
    resource_id:
      nasResourceId({
        path: entry.path,
        resource_id: entry.resource_id,
      }) ??
      entry.resource_id ??
      null,
  }));
});

registerOsWorkspaceExtensions();

async function bootstrap() {
  if (normalizeLoopbackOrigin()) return;

  if (
    typeof window !== "undefined" &&
    (!window.location.hash ||
      window.location.hash === "#/" ||
      window.location.hash.startsWith("#/desktop"))
  ) {
    void import("@/app/desktop/page");
  }

  migrateLegacyEchoStorage();
  await installEchoShellBridge();
  // Attach bearer token & expire handler to /api requests before any fetch fires.
  installAuthFetchInterceptor();
  installHashRouterShellUrlNormalizer();
  installPageAgentBridge();

  const savedLocale = getLocaleFromCookie();
  const initialLocale = savedLocale
    ? normalizeLocale(savedLocale)
    : detectLocale();

  let resolvedLocale = initialLocale;
  let initialTranslations: Translations;
  try {
    initialTranslations = await loadTranslations(initialLocale);
  } catch {
    resolvedLocale = "en-US";
    initialTranslations = await loadTranslations(resolvedLocale);
  }
  setLocaleInCookie(resolvedLocale);
  document.documentElement.lang =
    resolvedLocale.split("-")[0] ?? resolvedLocale;
  document.documentElement.dataset.echoBrand = "ECHO OS";

  createRoot(document.getElementById("root")!).render(
    <HashRouter>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <I18nProvider
            initialLocale={resolvedLocale}
            initialTranslations={initialTranslations}
          >
            <AuthProvider>
              <AppearanceBootstrap />
              <AppRouter />
              <BackendBootstrapOverlay />
              {/* One toaster for the whole app shell: the desktop and in-process
                  workbench routes share it, and the menu bar stays visible. */}
              <Toaster position="bottom-right" offset={{ bottom: 64, right: 16 }} />
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </HashRouter>,
  );
}

void bootstrap();

function registerPwaServiceWorker() {
  if (!import.meta.env.PROD) return;
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  const win = window as Window & {
    electronAPI?: unknown;
    __ECHO_SHELL__?: unknown;
  };
  if (win.electronAPI || win.__ECHO_SHELL__) return;
  const { protocol, hostname, pathname } = window.location;
  const isSecureContext =
    protocol === "https:" ||
    hostname === "localhost" ||
    hostname === "127.0.0.1";
  if (!isSecureContext) return;

  const swUrl = pathname.startsWith("/ui") ? "/ui/sw.js" : "/sw.js";
  window.addEventListener(
    "load",
    () => {
      void navigator.serviceWorker.register(swUrl).catch(() => {
        // Non-fatal progressive PWA shell enhancement.
      });
    },
    { once: true },
  );
}

registerPwaServiceWorker();
