import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { AppRouter } from "./router";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { I18nProvider } from "@/core/i18n/context";
import { getLocaleFromCookie } from "@/core/i18n/cookies";
import { detectLocale, normalizeLocale } from "@/core/i18n/locale";
import { loadTranslations } from "@/core/i18n/translations";
import { AuthProvider } from "@/providers/AuthProvider";
import { AppearanceBootstrap } from "@/hooks/use-appearance";
import { installPageAgentBridge } from "@/core/page-agent-bridge";
import { installHashRouterShellUrlNormalizer } from "@/core/router/hash-shell-url";
import { normalizeLoopbackOrigin } from "@/core/router/loopback-origin";
import { migrateLegacyEchoStorage } from "@/core/storage/echo-storage";
import {
  nasResourceId,
  registerApplianceDirectoryFallback,
} from "@/core/storage/api";

import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@/styles/globals.css";

const queryClient = new QueryClient();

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

async function bootstrap() {
  if (normalizeLoopbackOrigin()) return;

  migrateLegacyEchoStorage();
  installHashRouterShellUrlNormalizer();
  installPageAgentBridge();

  const savedLocale = getLocaleFromCookie();
  const initialLocale = savedLocale
    ? normalizeLocale(savedLocale)
    : detectLocale();
  const initialTranslations = await loadTranslations(initialLocale);

  createRoot(document.getElementById("root")!).render(
    <HashRouter>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <I18nProvider
            initialLocale={initialLocale}
            initialTranslations={initialTranslations}
          >
            <AuthProvider>
              <AppearanceBootstrap />
              <AppRouter />
              {/* One toaster for the whole app shell: the desktop and in-process
                  workbench routes share it, and the menu bar stays visible. */}
              <Toaster position="top-right" offset={{ top: 40, right: 16 }} />
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </HashRouter>,
  );
}

void bootstrap();
